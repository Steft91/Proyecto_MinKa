import { HttpClient } from '@angular/common/http';
import { AfterViewInit, Component, DestroyRef, ElementRef, inject, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { AuthSessionService } from './auth-session.service';

interface GoogleSignIn {
  initialize(options: {
    client_id: string;
    callback: (response: { credential: string }) => void;
  }): void;
  renderButton(element: HTMLElement, options: { theme: 'outline'; size: 'large'; width: string; locale: string }): void;
  disableAutoSelect(): void;
}

let sdkPromise: Promise<GoogleSignIn> | undefined;
let credentialHandler: ((response: { credential: string }) => void) | undefined;

function googleSdk(): Promise<GoogleSignIn> {
  sdkPromise ??= new Promise<GoogleSignIn>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    const failed = () => {
      script.remove();
      reject(new Error('Google Identity Services no está disponible.'));
    };
    script.onload = () => {
      const sdk = (window as Window & { google?: { accounts: { id: GoogleSignIn } } })
        .google?.accounts.id;
      if (sdk) resolve(sdk);
      else failed();
    };
    script.onerror = failed;
    document.head.append(script);
  }).catch((error: unknown) => {
    sdkPromise = undefined;
    throw error;
  });
  return sdkPromise;
}

let initializedClient: string | undefined;

@Component({
  selector: 'app-sign-in',
  imports: [RouterLink],
  template: `
    <section class="proposal-page account-page" aria-labelledby="account-title">
      <header class="proposal-heading">
        <h1 id="account-title">Mi cuenta</h1>
        @if (!auth.session()) {
          <p>Inicia sesión para participar en las actividades de Minka y consultar tus propuestas.</p>
        }
      </header>
      <div class="detail-facts">
        @if (restrictedAccess && auth.session() && !auth.canAdminister()) {
          <p class="notice notice-error" role="alert">Esta sección requiere una cuenta administradora.</p>
        }
        @if (auth.session(); as session) {
          <h2>Sesión iniciada</h2>
          <p class="account-email">{{ session.correo }}</p>
          <p>Reputación: {{ session.estrellas }} de 5 estrellas · {{ session.puntos }} puntos.</p>
          <button class="button-text" type="button" (click)="refreshBalance()" [disabled]="refreshing()">
            Actualizar saldo
          </button>
          @if (balanceError()) { <p role="status">{{ balanceError() }}</p> }
          <div class="form-actions account-actions">
            @if (!session.perfil_completo) {
              <a class="detail-link" routerLink="/perfil/completar">Completar perfil</a>
            } @else {
              <a class="detail-link" routerLink="/mis-propuestas">Mis propuestas</a>
            }
            <button class="button-primary" type="button" (click)="logout()">Cerrar sesión</button>
          </div>
        }
        <div [hidden]="!!auth.session()">
          <h2>Inicia sesión con Google</h2>
          @if (auth.expired()) {
            <p class="notice" role="status">Tu sesión ya no es válida. Inicia sesión de nuevo.</p>
          }
          <div class="google-slot" [attr.aria-busy]="loadingButton()">
            <div #googleButton class="google-button"></div>
            @if (loadingButton()) {
              <span class="google-placeholder" aria-hidden="true"></span>
            }
          </div>
          <p class="form-help google-status" role="status">{{ message() }}</p>
        </div>
      </div>
    </section>
  `,
  styles: `
    .account-page { max-width: 620px; }
    .detail-facts h2 { margin-bottom: 12px; }
    .account-email { overflow-wrap: anywhere; }
    .account-actions { flex-wrap: wrap; }
    .google-slot { display: grid; align-items: center; width: min(100%, 220px); min-height: 44px; }
    .google-slot > * { grid-area: 1 / 1; }
    .google-placeholder { height: 40px; border-radius: 5px; background: #eef3e9; }
    .google-status { min-height: 1.65em; margin: 8px 0 0; }
  `,
})
export class SignInComponent implements AfterViewInit {
  protected readonly auth = inject(AuthSessionService);
  protected readonly message = signal('Cargando inicio de sesión…');
  protected readonly loadingButton = signal(true);
  protected readonly refreshing = signal(false);
  protected readonly balanceError = signal('');
  protected readonly restrictedAccess = inject(ActivatedRoute).snapshot.queryParamMap.get('acceso') === 'administracion';
  private readonly button = viewChild.required<ElementRef<HTMLElement>>('googleButton');
  private readonly router = inject(Router);
  private readonly http = inject(HttpClient);
  private readonly destroy = inject(DestroyRef);

  private readonly receiveCredential = ({ credential }: { credential: string }) => {
    this.message.set('Ingresando…');
    this.auth.loginWithGoogle(credential).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: (session) => {
        this.message.set('');
        void this.router.navigate([session.perfil_completo ? '/mis-propuestas' : '/perfil/completar']);
      },
      error: () => this.message.set('No se pudo iniciar sesión con Google. Intenta de nuevo.'),
    });
  };

  async ngAfterViewInit(): Promise<void> {
    this.destroy.onDestroy(() => {
      if (credentialHandler === this.receiveCredential) credentialHandler = undefined;
    });
    if (await firstValueFrom(this.auth.restoreSession(true)) || this.destroy.destroyed) return;
    await this.renderButton();
  }

  protected logout(): void {
    this.balanceError.set('');
    this.auth.logout();
    void sdkPromise?.then((sdk) => sdk.disableAutoSelect()).catch(() => undefined);
    void this.renderButton();
  }

  protected async refreshBalance(): Promise<void> {
    this.balanceError.set('');
    this.refreshing.set(true);
    const session = await firstValueFrom(this.auth.restoreSession(true));
    if (this.destroy.destroyed) return;
    this.refreshing.set(false);
    if (!session) this.balanceError.set('No pudimos actualizar tu saldo.');
  }

  private async renderButton(): Promise<void> {
    this.loadingButton.set(true);
    this.message.set('Cargando inicio de sesión…');
    try {
      const { clientId } = await firstValueFrom(
        this.http.get<{ clientId: string | null }>('/api/v1/auth/google/config'),
      );
      if (this.destroy.destroyed) return;
      if (!clientId) {
        this.message.set('El inicio de sesión con Google aún no está configurado.');
        return;
      }
      const sdk = await googleSdk();
      if (this.destroy.destroyed) return;
      credentialHandler = this.receiveCredential;
      if (initializedClient !== clientId) {
        sdk.initialize({
          client_id: clientId,
          callback: (response) => credentialHandler?.(response),
        });
        initializedClient = clientId;
      }
      this.button().nativeElement.replaceChildren();
      const element = this.button().nativeElement;
      sdk.renderButton(element, {
        theme: 'outline',
        size: 'large',
        width: String(Math.min(220, element.clientWidth || 220)),
        locale: 'es',
      });
      this.message.set('');
    } catch {
      if (!this.destroy.destroyed) this.message.set('No se pudo cargar el inicio de sesión con Google.');
    } finally {
      if (!this.destroy.destroyed) this.loadingButton.set(false);
    }
  }
}
