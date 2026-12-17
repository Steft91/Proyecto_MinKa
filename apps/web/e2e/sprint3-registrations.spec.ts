import { expect, test } from '@playwright/test';
import type { RegistrationSummary } from '@minka/contracts';

const user = {
  id_usuario: 'fixture', correo: 'fixture@example.invalid', correo_verificado: true,
  perfil_completo: true, mayor_edad: true, estado: 'activo', roles: [], puntos: 0, estrellas: 5,
};

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('minka.google.id_token', 'sprint3-fixture'));
});

test('Mi cuenta muestra el saldo de reputación actualizado al consultarlo', async ({ page }) => {
  let stars = 5;
  await page.route('**/api/v1/auth/me', (route) => route.fulfill({ json: { ...user, estrellas: stars } }));
  await page.goto('/iniciar-sesion');
  await expect(page.getByText('Reputación: 5 de 5 estrellas · 0 puntos.')).toBeVisible();
  stars = 4.5;
  await page.getByRole('button', { name: 'Actualizar saldo' }).click();
  await expect(page.getByText('Reputación: 4.5 de 5 estrellas · 0 puntos.')).toBeVisible();
});

test('HU09 reserva y cancela desde Angular con estado y cupos visibles', async ({ page }) => {
  const id = '6857662e-772e-4e04-a17d-495bf9bc747c';
  const activity = {
    id_actividad: id, categoria_codigo: 'reciclaje', titulo: 'Actividad de prueba',
    descripcion: 'Encuentro', finalidad_comunitaria: 'Reciclaje',
    inicio_previsto: new Date(Date.now() + 5 * 86400000).toISOString(),
    fin_previsto: new Date(Date.now() + 5 * 86400000 + 3600000).toISOString(),
    direccion_lugar: 'La Mena 2', cupo_maximo: 1,
  };
  let registration: RegistrationSummary | undefined;
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.slice('/api/v1'.length);
    if (path === '/auth/me') return route.fulfill({ json: user });
    if (path === '/categories') return route.fulfill({ json: [] });
    if (path === `/activities/${id}`) {
      return route.fulfill({ json: { ...activity, cupos_disponibles: registration?.estado === 'activa' ? 0 : 1 } });
    }
    if (path.endsWith('/management')) return route.fulfill({ status: 403, json: {} });
    expect(request.headers().authorization).toBe('Bearer sprint3-fixture');
    if (path === '/registrations/me') return route.fulfill({ json: registration ? [registration] : [] });
    if (path === `/activities/${id}/registrations`) {
      registration = {
        id_inscripcion: 'booking', id_usuario: user.id_usuario, id_actividad: id,
        estado: 'activa', inscrita_en: new Date().toISOString(), cancelada_en: null, penalizacion_pendiente: false,
        actividad: { titulo: activity.titulo, inicio: activity.inicio_previsto, publicada: true },
      };
      return route.fulfill({ status: 201, json: registration });
    }
    if (request.method() === 'DELETE' && registration) {
      expect(request.postDataJSON()).toEqual({ motivo: 'Cambio de planes' });
      registration = { ...registration, estado: 'cancelada_ciudadano' };
      return route.fulfill({ json: registration });
    }
    return route.fulfill({ status: 404, json: {} });
  });
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto(`/actividades/${id}`);
  await page.getByRole('button', { name: 'Inscribirme' }).click();
  await expect(page.getByText('Inscripción activa', { exact: true })).toBeVisible();
  await expect(page.getByText('Cupos agotados')).toBeVisible();
  await page.getByRole('navigation').getByRole('link', { name: 'Mis inscripciones' }).click();
  await page.getByRole('button', { name: 'Cancelar inscripción' }).click();
  await page.getByLabel('Motivo (opcional)').fill('Cambio de planes');
  await page.getByRole('button', { name: 'Confirmar cancelación' }).click();
  await expect(page.getByText('Cancelada por ti')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('una inscripción pendiente por suspensión puede cancelarse antes del inicio y libera el cupo', async ({ page }) => {
  let registration: RegistrationSummary = {
    id_inscripcion: 'pending-booking', id_usuario: user.id_usuario, id_actividad: 'activity-pending',
    estado: 'pendiente_suspension', inscrita_en: new Date().toISOString(), cancelada_en: null, penalizacion_pendiente: false,
    actividad: { titulo: 'Actividad futura', inicio: new Date(Date.now() + 3600000).toISOString(), publicada: true },
  };
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.slice('/api/v1'.length);
    if (path === '/auth/me') return route.fulfill({ json: user });
    if (path === '/registrations/me') return route.fulfill({ json: [registration] });
    if (request.method() === 'DELETE') {
      registration = { ...registration, estado: 'cancelada_ciudadano' };
      return route.fulfill({ json: registration });
    }
    return route.fulfill({ status: 404, json: {} });
  });
  await page.goto('/mis-inscripciones');
  await expect(page.getByText('Tu cuenta está suspendida y el cupo sigue reservado. Puedes liberar esta inscripción antes del inicio sin penalización adicional.')).toBeVisible();
  await page.getByRole('button', { name: 'Cancelar inscripción' }).click();
  await expect(page.getByText('La cancelación liberará tu cupo sin penalización adicional.')).toBeVisible();
  await page.getByRole('button', { name: 'Confirmar cancelación' }).click();
  await expect(page.getByText('Cancelada por ti')).toBeVisible();
});

test('Mis inscripciones ocultan la cancelación voluntaria cuando la actividad ya inició', async ({ page }) => {
  const registration: RegistrationSummary = {
    id_inscripcion: 'started-booking', id_usuario: user.id_usuario, id_actividad: 'activity-started',
    estado: 'activa', inscrita_en: new Date().toISOString(), cancelada_en: null, penalizacion_pendiente: false,
    actividad: { titulo: 'Actividad iniciada', inicio: new Date(Date.now() - 3600000).toISOString(), publicada: true },
  };
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname.slice('/api/v1'.length);
    if (path === '/auth/me') return route.fulfill({ json: user });
    if (path === '/registrations/me') return route.fulfill({ json: [registration] });
    return route.fulfill({ status: 404, json: {} });
  });
  await page.goto('/mis-inscripciones');
  await expect(page.getByText('La actividad ya inició; la cancelación voluntaria está cerrada.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cancelar inscripción' })).toHaveCount(0);
});

test('el formulario permite seleccionar coordenadas en el mapa o mediante ubicación', async ({ page, context }) => {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: -0.256, longitude: -78.55 });
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/auth/me')) return route.fulfill({ json: user });
    if (path.endsWith('/eligibility')) return route.fulfill({ json: { puede_proponer: true } });
    if (path.endsWith('/neighborhood')) return route.fulfill({ json: {
      type: 'Polygon', coordinates: [[[-78.56, -0.26], [-78.54, -0.26], [-78.54, -0.25], [-78.56, -0.25], [-78.56, -0.26]]],
    } });
    return route.fulfill({ json: [] });
  });
  await page.goto('/propuestas/nueva');
  await page.locator('svg.neighborhood').click();
  await expect(page.getByLabel('Latitud', { exact: true })).not.toHaveValue('');
  await page.getByRole('button', { name: 'Usar mi ubicación' }).click();
  await expect(page.getByLabel('Latitud', { exact: true })).toHaveValue('-0.256');
  await expect(page.getByLabel('Longitud', { exact: true })).toHaveValue('-78.55');
});
