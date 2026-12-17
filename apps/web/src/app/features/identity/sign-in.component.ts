import { HttpClient } from '@angular/common/http';
import { DatePipe, DecimalPipe } from '@angular/common';
import { AfterViewInit, Component, DestroyRef, ElementRef, inject, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import type { MovimientoReputacionPersonal } from '@minka/contracts';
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
  imports: [RouterLink, DatePipe, DecimalPipe],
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
          <section class="reputation-guide" aria-labelledby="reputation-guide-title">
            <h2 id="reputation-guide-title">¿Cómo se calcula mi reputación?</h2>
            <p>Los puntos y las estrellas se actualizan cuando se confirma el resultado de una actividad o una cancelación.</p>
            <div class="reputation-table-wrap">
              <table>
                <thead>
                  <tr><th scope="col">Situación</th><th scope="col">Puntos</th><th scope="col">Estrellas</th></tr>
                </thead>
                <tbody>
                  <tr><th scope="row">Participas y completas la actividad</th><td>+10</td><td>+0,5</td></tr>
                  <tr><th scope="row">Asistes, pero no realizas la actividad</th><td>−2</td><td>Sin cambio</td></tr>
                  <tr><th scope="row">Se confirma que no asististe</th><td>−5</td><td>−1</td></tr>
                  <tr><th scope="row">Cancelas con 24 horas o más de anticipación</th><td>Sin cambio</td><td>Sin cambio</td></tr>
                  <tr><th scope="row">Cancelas con menos de 24 horas de anticipación</th><td>Sin cambio</td><td>−0,5</td></tr>
                </tbody>
              </table>
            </div>
            <p class="form-help">La cancelación voluntaria no está disponible después de que inicia la actividad. Las estrellas van de 0 a 5 y los puntos no bajan de 0. Una asistencia o ausencia reportada debe ser revisada por administración antes de reflejarse en el saldo.</p>
          </section>
          <section class="reputation-history" aria-labelledby="reputation-history-title">
            <h2 id="reputation-history-title">Historial de puntos y estrellas</h2>
            <p>Consulta los últimos 50 cambios de tu reputación y el saldo que quedó después de cada uno.</p>
            @if (historyLoading()) { <p role="status">Cargando historial…</p> }
            @if (historyError()) { <p class="notice notice-error" role="alert">{{ historyError() }}</p> }
            @if (!historyLoading() && !historyError() && !history().length) {
              <p>Aún no tienes cambios de reputación registrados.</p>
            }
            @if (history().length) {
              <div class="reputation-table-wrap">
                <table>
                  <thead><tr><th scope="col">Fecha</th><th scope="col">Actividad</th><th scope="col">Motivo</th><th scope="col">Cambio</th><th scope="col">Saldo después</th></tr></thead>
                  <tbody>
                    @for (movement of history(); track movement.id_movimiento) {
                      <tr>
                        <td>{{ movement.creado_en | date: 'd MMM y, HH:mm' : '-0500' }}</td>
                        <td>{{ movement.actividad }}</td>
                        <td>{{ movement.explicacion }}</td>
                        <td>
                          <span>{{ movement.puntos_delta > 0 ? '+' : '' }}{{ movement.puntos_delta }} puntos</span><br />
                          <span>{{ movement.estrellas_delta > 0 ? '+' : '' }}{{ movement.estrellas_delta | number: '1.0-1' }} estrellas</span>
                        </td>
                        <td>{{ movement.puntos_despues }} puntos<br />{{ movement.estrellas_despues | number: '1.0-1' }} estrellas</td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            }
          </section>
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
    .account-page { max-width: 860px; }
    .detail-facts h2 { margin-bottom: 12px; }
    .account-email { overflow-wrap: anywhere; }
    .account-actions { flex-wrap: wrap; }
    .reputation-guide { margin: 24px 0; }
    .reputation-table-wrap { overflow-x: auto; border: 1px solid #d2ddd5; border-radius: 10px; }
    .reputation-guide table { width: 100%; border-collapse: collapse; min-width: 560px; }
    .reputation-guide th, .reputation-guide td { padding: 12px; border-bottom: 1px solid #d2ddd5; text-align: left; }
    .reputation-guide thead th { background: #eaf1eb; }
    .reputation-guide tbody th { font-weight: 500; }
    .reputation-guide tbody tr:last-child th, .reputation-guide tbody tr:last-child td { border-bottom: 0; }
    .reputation-history { margin: 28px 0; }
    .reputation-history table { min-width: 760px; }
    .reputation-history th, .reputation-history td { vertical-align: top; }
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
  protected readonly history = signal<MovimientoReputacionPersonal[]>([]);
  protected readonly historyLoading = signal(false);
  protected readonly historyError = signal('');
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
    const session = await firstValueFrom(this.auth.restoreSession(true));
    if (this.destroy.destroyed) return;
    if (session) {
      this.loadReputationHistory();
      return;
    }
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
    else this.loadReputationHistory();
  }

  private loadReputationHistory(): void {
    this.historyLoading.set(true);
    this.historyError.set('');
    this.http.get<MovimientoReputacionPersonal[]>('/api/v1/reputation/me')
      .pipe(takeUntilDestroyed(this.destroy))
      .subscribe({
        next: (rows) => { this.history.set(rows); this.historyLoading.set(false); },
        error: () => {
          this.historyError.set('No se pudo cargar el historial de reputación. Intenta actualizar tu saldo.');
          this.historyLoading.set(false);
        },
      });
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
