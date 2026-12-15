import { TestBed } from '@angular/core/testing';
import { App } from './app';
import { provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { AuthSessionService } from './features/identity/auth-session.service';
import type { SesionActual } from '@minka/contracts';

describe('App', () => {
  beforeEach(async () => {
    sessionStorage.removeItem('minka.google.id_token');
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [provideRouter([]), provideHttpClient()],
    }).compileComponents();
  });

  it('muestra Administración según los permisos de la sesión', async () => {
    const fixture = TestBed.createComponent(App);
    const auth = TestBed.inject(AuthSessionService);
    const session: SesionActual = {
      id_usuario: 'user', correo: 'test@example.invalid', correo_verificado: true,
      perfil_completo: true, mayor_edad: true, estado: 'activo', roles: [], puntos: 0, estrellas: 5,
    };
    const nav = () => (fixture.nativeElement as HTMLElement).querySelector('nav')?.textContent;
    auth.updateSession(session);
    fixture.detectChanges();
    expect(nav()).not.toContain('Administración');
    auth.updateSession({ ...session, roles: ['administrador'] });
    fixture.detectChanges();
    expect(nav()).toContain('Administración');
    auth.updateSession({ ...session, roles: ['administrador'], estado: 'suspendido' });
    fixture.detectChanges();
    expect(nav()).not.toContain('Administración');
  });

  it('should create the app', () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance;
    expect(app).toBeTruthy();
  });

  it('muestra navegación al catálogo y acceso al contenido', async () => {
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('nav a')?.textContent).toContain('Catálogo de actividades');
    expect(compiled.querySelector('main')?.id).toBe('contenido');
  });
});
