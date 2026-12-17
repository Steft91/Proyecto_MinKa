import { ConflictException, UnprocessableEntityException } from '@nestjs/common';
import type { PropuestaEvaluable, SesionActual } from '@minka/contracts';
import { describe, expect, it, vi } from 'vitest';
import { AdminReviewService } from './admin-review.service.js';

const ownerId = 'cc6f4fbf-eab2-4af4-b792-c56764bd3956';
const session: SesionActual = {
  id_usuario: 'd51280ed-9978-49c1-b57f-58487e78cd60',
  correo: 'admin@example.invalid',
  correo_verificado: true,
  perfil_completo: true,
  mayor_edad: true,
  estado: 'activo',
  roles: ['administrador'],
  puntos: 0,
  estrellas: 5,
};
const evaluable: PropuestaEvaluable = {
  id_propuesta: 'c5ce9413-10dd-4db2-a04f-401bcb87b95c',
  version_actual: 1,
  categoria_codigo: 'reciclaje',
  titulo: 'Reciclaje comunitario',
  descripcion: 'Jornada para recuperar espacios comunes.',
  finalidad_comunitaria: 'Mejorar el entorno del barrio.',
  direccion_lugar: 'La Mena 2',
  latitud_lugar: -0.25,
  longitud_lugar: -78.56,
  inicio_previsto: new Date(Date.now() + 7 * 86400000).toISOString(),
  fin_previsto: new Date(Date.now() + 7 * 86400000 + 7200000).toISOString(),
  cupo_maximo: 12,
};

function publicationSetup(overrides: Record<string, unknown> = {}) {
  const activity = { id_actividad: 'activity-1', estado: 'publicada' };
  const row = {
    id_propuesta: evaluable.id_propuesta,
    id_proponente: ownerId,
    estado: 'aprobada',
    version_actual: 1,
    categoria: { habilitada: true },
    actividad: null,
    ...overrides,
  };
  const mocks = {
    assertCanPropose: vi.fn(),
    toEvaluable: vi.fn().mockReturnValue(evaluable),
    getAccountSession: vi.fn().mockResolvedValue({ ...session, id_usuario: ownerId, roles: ['ciudadano'] }),
    validateObjectiveFields: vi.fn(),
    createActivity: vi.fn().mockResolvedValue(activity),
    recordAudit: vi.fn(),
    enqueueNotification: vi.fn(),
  };
  const tx = { actividad: { create: mocks.createActivity } };
  const service = new AdminReviewService(
    { client: {} } as never,
    { assertCanPropose: mocks.assertCanPropose } as never,
    {
      toEvaluable: mocks.toEvaluable,
      getAccountSession: mocks.getAccountSession,
      validateObjectiveFields: mocks.validateObjectiveFields,
    } as never,
    { record: mocks.recordAudit } as never,
    { enqueue: mocks.enqueueNotification } as never,
  );
  return { service, row, tx, mocks, activity };
}

describe('AdminReviewService: publicación de propuesta aprobada', () => {
  it('publica la actividad, guarda auditoría y notifica a quien propuso', async () => {
    // ARRANGE
    const { service, row, tx, mocks, activity } = publicationSetup();

    // ACT
    const result = await service.createPublishedActivityIfApproved(
      tx as never,
      row as never,
      'Aprobada en revisión.',
      session.id_usuario,
    );

    // ASSERT
    expect(result).toBe(activity);
    expect(mocks.createActivity).toHaveBeenCalledWith({
      data: expect.objectContaining({
        id_propuesta: evaluable.id_propuesta,
        id_organizador_actual: ownerId,
        version_publicada: 1,
        estado: 'publicada',
      }),
    });
    expect(mocks.recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({ accion: 'actividad_publicada', estado_nuevo: 'publicada' }),
      tx,
    );
    expect(mocks.enqueueNotification).toHaveBeenCalledWith(
      expect.objectContaining({ tipo_evento: 'propuesta_aprobada', id_destinatario: ownerId }),
      tx,
    );
  });

  it('no publica una propuesta que aún no fue aprobada', async () => {
    // ARRANGE
    const { service, row, tx, mocks } = publicationSetup({ estado: 'en_revision' });

    // ACT + ASSERT
    await expect(service.createPublishedActivityIfApproved(tx as never, row as never, 'Motivo'))
      .rejects.toMatchObject({
        response: expect.objectContaining({ codigo: 'PROPUESTA_NO_APROBADA' }),
      });
    expect(mocks.createActivity).not.toHaveBeenCalled();
  });

  it('no crea una segunda actividad para una propuesta ya publicada', async () => {
    // ARRANGE
    const { service, row, tx, mocks } = publicationSetup({
      actividad: { id_actividad: 'already-published' },
    });

    // ACT + ASSERT
    await expect(service.createPublishedActivityIfApproved(tx as never, row as never, 'Motivo'))
      .rejects.toBeInstanceOf(ConflictException);
    expect(mocks.createActivity).not.toHaveBeenCalled();
  });

  it('rechaza la publicación si la categoría dejó de estar habilitada', async () => {
    // ARRANGE
    const { service, row, tx, mocks } = publicationSetup({ categoria: { habilitada: false } });

    // ACT + ASSERT
    await expect(service.createPublishedActivityIfApproved(tx as never, row as never, 'Motivo'))
      .rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(mocks.createActivity).not.toHaveBeenCalled();
  });
});
