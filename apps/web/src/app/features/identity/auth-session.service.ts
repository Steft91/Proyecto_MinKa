import { HttpClient } from '@angular/common/http';
import { computed, Injectable, signal } from '@angular/core';
import type { SesionActual } from '@minka/contracts';
import { catchError, finalize, map, Observable, of, shareReplay, tap } from 'rxjs';

const tokenKey = 'minka.google.id_token';

@Injectable({ providedIn: 'root' })
export class AuthSessionService {
  private readonly current = signal<SesionActual | null>(null);
  readonly session = this.current.asReadonly();
  readonly expired = signal(false);
  readonly canAdminister = computed(() => {
    const session = this.session();
    return !!session && session.roles.includes('administrador') && session.estado === 'activo' &&
      session.correo_verificado && session.perfil_completo && session.mayor_edad &&
      session.estrellas > 0 && session.estrellas <= 5;
  });
  private confirmedToken: string | null = null;
  private restoring?: { token: string; request: Observable<SesionActual | null> };

  constructor(private readonly http: HttpClient) {}

  loginWithGoogle(idToken: string): Observable<SesionActual> {
    return this.http
      .post<SesionActual>('/api/v1/auth/google', { idToken })
      .pipe(
        tap((session) => {
          sessionStorage.setItem(tokenKey, idToken);
          this.updateSession(session);
        }),
      );
  }

  restoreSession(refresh = false): Observable<SesionActual | null> {
    const token = this.token();
    if (!token) return of(null);
    if (!refresh && token === this.confirmedToken && this.session()) return of(this.session());
    if (this.restoring?.token === token) return this.restoring.request;

    const request = this.http.get<SesionActual>('/api/v1/auth/me').pipe(
      map((session) => {
        if (token !== this.token()) return null;
        this.updateSession(session);
        return session;
      }),
      catchError(() => of(null)),
      finalize(() => {
        if (this.restoring?.request === request) this.restoring = undefined;
      }),
      shareReplay({ bufferSize: 1, refCount: false }),
    );
    this.restoring = { token, request };
    return request;
  }

  updateSession(session: SesionActual): void {
    this.confirmedToken = this.token();
    this.current.set(session);
    this.expired.set(false);
  }

  expire(token: string): boolean {
    if (token !== this.token()) return false;
    const hadSession = !!this.session();
    this.logout();
    this.expired.set(true);
    return hadSession;
  }

  token(): string | null {
    return sessionStorage.getItem(tokenKey);
  }

  logout(): void {
    sessionStorage.removeItem(tokenKey);
    this.confirmedToken = null;
    this.current.set(null);
    this.expired.set(false);
  }
}
