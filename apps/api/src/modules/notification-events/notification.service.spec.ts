import { NotFoundException, UnauthorizedException } from '@nestjs/common';
import type { SesionActual } from '@minka/contracts';
import { describe, expect, it, vi } from 'vitest';
import { NotificationService } from './notification.service.js';

const session: SesionActual = {
  id_usuario: 'user-1', correo: 'user@example.test', correo_verificado: true, perfil_completo: true,
  mayor_edad: true, estado: 'activo', roles: ['ciudadano'], puntos: 0, estrellas: 5,
};

function setup() {
  const findMany = vi.fn().mockResolvedValue([]);
  const updateMany = vi.fn().mockResolvedValue({ count: 1 });
  const count = vi.fn().mockResolvedValue(1);
  const service = new NotificationService({ client: { eventoNotificacion: { findMany, updateMany, count } } } as never);
  return { service, findMany, updateMany, count };
}

describe('NotificationService', () => {
  it('lista solo las notificaciones del usuario y transforma campos visibles', async () => {
    // ARRANGE
    const { service, findMany } = setup();
    const createdAt = new Date('2026-12-17T12:00:00.000Z');
    findMany.mockResolvedValue([{
      id_evento: 'notification-1', evento_clave: 'proposal:1:approved', id_destinatario: 'user-1',
      payload_json: { titulo: 'Propuesta aprobada', extra: 'dato' }, leida_en: null, creada_en: createdAt,
    }]);

    // ACT
    const result = await service.getMine(session);

    // ASSERT
    expect(findMany).toHaveBeenCalledWith({ where: { id_destinatario: 'user-1' }, orderBy: { creada_en: 'desc' } });
    expect(result).toEqual([{
      titulo: 'Propuesta aprobada', extra: 'dato', id: 'notification-1', eventKey: 'proposal:1:approved',
      leida: false, creadaEn: createdAt.toISOString(),
    }]);
  });

  it('rechaza consultar sin sesión autenticada', async () => {
    // ARRANGE
    const { service, findMany } = setup();

    // ACT + ASSERT
    await expect(service.getMine(undefined)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('marca como leída una notificación propia y no vuelve a consultar si actualizó una fila', async () => {
    // ARRANGE
    const { service, updateMany, count } = setup();

    // ACT
    const result = await service.markRead(session, 'notification-1');

    // ASSERT
    expect(result).toEqual({ id: 'notification-1', leida: true });
    expect(updateMany).toHaveBeenCalledWith({
      where: { id_evento: 'notification-1', id_destinatario: 'user-1', leida_en: null },
      data: { leida_en: expect.any(Date) },
    });
    expect(count).not.toHaveBeenCalled();
  });

  it('permite confirmar una notificación ya leída que sí pertenece al usuario', async () => {
    // ARRANGE
    const { service, updateMany, count } = setup();
    updateMany.mockResolvedValue({ count: 0 });

    // ACT
    const result = await service.markRead(session, 'already-read');

    // ASSERT
    expect(result.leida).toBe(true);
    expect(count).toHaveBeenCalledWith({ where: { id_evento: 'already-read', id_destinatario: 'user-1' } });
  });

  it('no revela notificaciones inexistentes o ajenas', async () => {
    // ARRANGE
    const { service, updateMany, count } = setup();
    updateMany.mockResolvedValue({ count: 0 });
    count.mockResolvedValue(0);

    // ACT + ASSERT
    await expect(service.markRead(session, 'other-user-notification')).rejects.toBeInstanceOf(NotFoundException);
    expect(count).toHaveBeenCalledWith({ where: { id_evento: 'other-user-notification', id_destinatario: 'user-1' } });
  });
});
