import { describe, expect, it, vi } from 'vitest';
import type { SesionActual } from '@minka/contracts';
import { AuditService } from './audit.service.js';

const admin: SesionActual = {
  id_usuario: 'admin-1', correo: 'admin@example.invalid', correo_verificado: true,
  perfil_completo: true, mayor_edad: true, estado: 'activo', roles: ['administrador'], puntos: 0, estrellas: 5,
};

describe('AuditService', () => {
  it('registra el evento con transacción implícita e idempotencia por clave', async () => {
    // ARRANGE
    const upsert = vi.fn().mockResolvedValue({ id_auditoria: 'audit-1' });
    const client = { registroAuditoria: { upsert } };
    const service = new AuditService({ client } as never, { assertAdmin: vi.fn() } as never);
    const event = {
      entidad_afectada: 'actividad', identificador_afectado: 'activity-1', accion: 'cancelada',
      motivo: 'clima', evento_clave: 'activity-1:cancelled',
    };

    // ACT
    const result = await service.record(event);

    // ASSERT
    expect(result).toEqual({ id_auditoria: 'audit-1' });
    expect(upsert).toHaveBeenCalledWith({
      where: { evento_clave: event.evento_clave }, update: {}, create: event,
    });
  });

  it('usa la transacción recibida cuando se llama desde un flujo compuesto', async () => {
    // ARRANGE
    const upsert = vi.fn().mockResolvedValue({ id_auditoria: 'audit-tx' });
    const tx = { registroAuditoria: { upsert } };
    const service = new AuditService({ client: {} } as never, { assertAdmin: vi.fn() } as never);

    // ACT
    await service.record({
      entidad_afectada: 'propuesta', identificador_afectado: 'proposal-1', accion: 'aprobada',
      evento_clave: 'proposal-1:approved', metadatos_json: { fuente: 'prueba' },
    }, tx as never);

    // ASSERT
    expect(upsert).toHaveBeenCalledOnce();
    expect(upsert.mock.calls[0]?.[0].create).toMatchObject({ metadatos_json: { fuente: 'prueba' } });
  });

  it('autoriza como administrador y busca los eventos ordenados por entidad', async () => {
    // ARRANGE
    const findMany = vi.fn().mockResolvedValue([{ accion: 'creada' }, { accion: 'aprobada' }]);
    const assertAdmin = vi.fn();
    const service = new AuditService({ client: { registroAuditoria: { findMany } } } as never, { assertAdmin } as never);

    // ACT
    const result = await service.findByEntity(admin, 'propuesta', 'proposal-1');

    // ASSERT
    expect(result).toHaveLength(2);
    expect(assertAdmin).toHaveBeenCalledWith(admin);
    expect(findMany).toHaveBeenCalledWith({
      where: { entidad_afectada: 'propuesta', identificador_afectado: 'proposal-1' },
      orderBy: [{ ocurrido_en: 'asc' }, { id_auditoria: 'asc' }],
    });
  });

  it('propaga la denegación de acceso y no consulta la auditoría', async () => {
    // ARRANGE
    const findMany = vi.fn();
    const assertAdmin = vi.fn(() => { throw new Error('solo administración'); });
    const service = new AuditService({ client: { registroAuditoria: { findMany } } } as never, { assertAdmin } as never);

    // ACT + ASSERT
    expect(() => service.findByEntity(undefined, 'actividad', 'activity-1')).toThrow('solo administración');
    expect(findMany).not.toHaveBeenCalled();
  });
});
