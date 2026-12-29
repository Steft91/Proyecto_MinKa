import { NotFoundException, UnauthorizedException } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RegistrationEventController } from './registration-event.controller.js';

const notice = {
  evento_clave: 'registration:entry-1:created', tipo: 'RegistrationCreated.v1',
  usuario: '00000000-0000-4000-8000-000000000001',
  inscripcion: '00000000-0000-4000-8000-000000000002',
  actividad: '00000000-0000-4000-8000-000000000003',
  titulo_actividad: 'Jornada comunitaria', ocurrido_en: '2026-12-17T15:00:00.000Z',
  tardia: false, posterior_al_inicio: false,
} as const;

function setup(recipient: unknown = { id_usuario: notice.usuario }) {
  const findUnique = vi.fn().mockResolvedValue(recipient);
  const tx = { usuario: { findUnique } };
  const transaction = vi.fn((callback: (client: typeof tx) => unknown) => callback(tx));
  const enqueue = vi.fn().mockResolvedValue(undefined);
  const controller = new RegistrationEventController(
    { client: { $transaction: transaction } } as never,
    { enqueue } as never,
  );
  return { controller, findUnique, transaction, enqueue };
}

afterEach(() => vi.unstubAllEnvs());

describe('RegistrationEventController', () => {
  it('rechaza token ausente, configuración vacía o token distinto', async () => {
    // ARRANGE
    const { controller, transaction } = setup();
    vi.stubEnv('REGISTRATION_SERVICE_TOKEN', ' internal-token ');

    // ACT + ASSERT
    await expect(controller.receive(undefined, notice as never)).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(controller.receive('wrong-token', notice as never)).rejects.toBeInstanceOf(UnauthorizedException);
    vi.stubEnv('REGISTRATION_SERVICE_TOKEN', '   ');
    await expect(controller.receive('   ', notice as never)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(transaction).not.toHaveBeenCalled();
  });

  it('confirma la inscripción dentro de una transacción y encola el aviso al usuario vinculado', async () => {
    // ARRANGE
    const { controller, findUnique, transaction, enqueue } = setup();
    vi.stubEnv('REGISTRATION_SERVICE_TOKEN', 'internal-token');

    // ACT
    const result = await controller.receive('internal-token', notice as never);

    // ASSERT
    expect(result).toEqual({ recibida: true });
    expect(transaction).toHaveBeenCalledOnce();
    expect(findUnique).toHaveBeenCalledWith({ where: { id_usuario: notice.usuario }, select: { id_usuario: true } });
    expect(enqueue).toHaveBeenCalledWith(expect.objectContaining({
      evento_clave: notice.evento_clave, tipo_evento: 'inscripcion_confirmada',
      titulo: 'Inscripción confirmada', mensaje: 'Tu inscripción a Jornada comunitaria fue confirmada.',
    }), expect.any(Object));
  });

  it('rechaza destinatario no vinculado y no encola la notificación', async () => {
    // ARRANGE
    const { controller, enqueue } = setup(null);
    vi.stubEnv('REGISTRATION_SERVICE_TOKEN', 'internal-token');

    // ACT + ASSERT
    await expect(controller.receive('internal-token', notice as never)).rejects.toBeInstanceOf(NotFoundException);
    expect(enqueue).not.toHaveBeenCalled();
  });

  it.each([
    { posterior_al_inicio: true, tardia: true, fragment: 'tratamiento está pendiente de revisión' },
    { posterior_al_inicio: false, tardia: true, fragment: 'cancelación tardía' },
    { posterior_al_inicio: false, tardia: false, fragment: 'sin penalización' },
  ])('genera el mensaje de cancelación apropiado ($fragment)', async (flags) => {
    // ARRANGE
    const { controller, enqueue } = setup();
    vi.stubEnv('REGISTRATION_SERVICE_TOKEN', 'internal-token');
    const cancelled = { ...notice, tipo: 'RegistrationCancelled.v1', evento_clave: 'registration:entry-1:cancelled', ...flags };

    // ACT
    await controller.receive('internal-token', cancelled as never);

    // ASSERT
    expect(enqueue).toHaveBeenCalledWith(expect.objectContaining({
      tipo_evento: 'inscripcion_cancelada', titulo: 'Inscripción cancelada',
      mensaje: expect.stringContaining(flags.fragment),
    }), expect.any(Object));
  });
});
