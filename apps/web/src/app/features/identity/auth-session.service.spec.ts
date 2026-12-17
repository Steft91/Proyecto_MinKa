import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ActivatedRouteSnapshot, Router, RouterStateSnapshot, UrlTree } from '@angular/router';
import type { SesionActual } from '@minka/contracts';
import { firstValueFrom, isObservable } from 'rxjs';
import { appConfig } from '../../app.config';
import { AuthSessionService } from './auth-session.service';
import { requireAdministrator, requireSession } from './session.guard';

const tokenKey = 'minka.google.id_token';
const session: SesionActual = {
  id_usuario: 'user', correo: 'test@example.invalid', correo_verificado: true,
  perfil_completo: true, mayor_edad: true, estado: 'activo', roles: [], puntos: 0, estrellas: 5,
};

describe('Sesión HTTP de MinKa', () => {
  let auth: AuthSessionService;
  let http: HttpClient;
  let backend: HttpTestingController;
  let router: Router;

  beforeEach(() => {
    sessionStorage.removeItem(tokenKey);
    TestBed.configureTestingModule({ providers: [...appConfig.providers, provideHttpClientTesting()] });
    auth = TestBed.inject(AuthSessionService);
    http = TestBed.inject(HttpClient);
    backend = TestBed.inject(HttpTestingController);
    router = TestBed.inject(Router);
  });

  afterEach(() => {
    backend.verify();
    sessionStorage.removeItem(tokenKey);
  });

  function decision(guard = requireSession) {
    const result = TestBed.runInInjectionContext(() =>
      guard({} as ActivatedRouteSnapshot, {} as RouterStateSnapshot),
    );
    return isObservable(result) ? firstValueFrom(result) : Promise.resolve(result);
  }

  it('recupera el token guardado y comparte una sola consulta durante navegación inicial', async () => {
    sessionStorage.setItem(tokenKey, 'token');
    const initial = firstValueFrom(auth.restoreSession());
    const route = decision();
    const request = backend.expectOne('/api/v1/auth/me');
    expect(request.request.headers.get('Authorization')).toBe('Bearer token');
    expect(auth.session()).toBeNull();
    request.flush(session);
    expect(await initial).toEqual(session);
    expect(await route).toBe(true);
    expect(await decision()).toBe(true);
    backend.expectNone('/api/v1/auth/me');
  });

  it('no consulta la sesión al entrar como visitante a una ruta privada', async () => {
    expect(router.serializeUrl(await decision() as UrlTree)).toBe('/iniciar-sesion');
    backend.expectNone('/api/v1/auth/me');
  });

  it('adjunta el token a las cinco peticiones afectadas y lo excluye de otras API y servicios externos', () => {
    sessionStorage.setItem(tokenKey, 'token');
    const own = [
      '/proposals/me', '/proposals/eligibility', '/notifications', '/reassignments/me', '/admin/proposals/review',
      '/activities/123/attendance', '/activities/123/attendance/open', '/activities/123/attendance/qr',
      '/activities/123/attendance/scan', '/activities/123/attendance/exceptions', '/activities/123/attendance/close',
      '/activities/123/attendance/finalize',
    ];
    for (const path of own) {
      const url = '/api/v1' + path;
      http.get(url).subscribe();
      const request = backend.expectOne(url);
      expect(request.request.headers.get('Authorization')).toBe('Bearer token');
      request.flush({});
    }
    for (const url of [
      '/api/v1/auth/google/config', '/api/v1/categories', '/api/v1/activities/123',
      '/api/v1/internal/users/123/eligibility', '/api/v1/proposals/../../external',
      'https://accounts.google.com/api/v1/notifications', '//example.invalid/api/v1/proposals/me',
    ]) {
      http.get(url).subscribe();
      const request = backend.expectOne(url);
      expect(request.request.headers.has('Authorization')).toBe(false);
      request.flush({});
    }
  });

  it('borra una sesión expirada y vuelve al acceso al recibir un 401', async () => {
    const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    sessionStorage.setItem(tokenKey, 'expired');
    auth.updateSession(session);
    const pending = firstValueFrom(http.get('/api/v1/notifications'));
    backend.expectOne('/api/v1/notifications').flush({}, { status: 401, statusText: 'Unauthorized' });
    await expect(pending).rejects.toBeInstanceOf(HttpErrorResponse);
    expect(auth.token()).toBeNull();
    expect(auth.session()).toBeNull();
    expect(auth.expired()).toBe(true);
    expect(navigate).toHaveBeenCalledWith(['/iniciar-sesion']);
  });

  it('preserva el token si falla temporalmente la recuperación y permite reintentar', async () => {
    sessionStorage.setItem(tokenKey, 'token');
    const first = decision();
    backend.expectOne('/api/v1/auth/me').flush({}, { status: 503, statusText: 'Unavailable' });
    expect(router.serializeUrl(await first as UrlTree)).toBe('/iniciar-sesion');
    expect(auth.token()).toBe('token');
    expect(auth.expired()).toBe(false);
    const retry = decision();
    backend.expectOne('/api/v1/auth/me').flush(session);
    expect(await retry).toBe(true);
  });

  it('reserva Administración para una cuenta con permisos confirmados', async () => {
    sessionStorage.setItem(tokenKey, 'token');
    auth.updateSession(session);
    expect(router.serializeUrl(await decision(requireAdministrator) as UrlTree))
      .toBe('/iniciar-sesion?acceso=administracion');
    auth.updateSession({ ...session, roles: ['administrador'] });
    expect(await decision(requireAdministrator)).toBe(true);
  });
});
