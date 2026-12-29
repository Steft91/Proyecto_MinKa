import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { SesionActual } from '@minka/contracts';
import { describe, expect, it, vi } from 'vitest';
import { ResourceOwnershipService } from './resource-ownership.service.js';

const session: SesionActual = {
  id_usuario: 'owner-1', correo: 'owner@example.test', correo_verificado: true, perfil_completo: true,
  mayor_edad: true, estado: 'activo', roles: ['ciudadano'], puntos: 0, estrellas: 5,
};

function setup(options: { proposal?: unknown; activity?: unknown } = {}) {
  const findProposal = vi.fn().mockResolvedValue(options.proposal === undefined ? { id_proponente: session.id_usuario } : options.proposal);
  const findActivity = vi.fn().mockResolvedValue(options.activity === undefined ? { id_organizador_actual: session.id_usuario } : options.activity);
  const assertActive = vi.fn();
  const service = new ResourceOwnershipService(
    { client: { propuesta: { findUnique: findProposal }, actividad: { findUnique: findActivity } } } as never,
    { assertActive } as never,
  );
  return { service, findProposal, findActivity, assertActive };
}

describe('ResourceOwnershipService', () => {
  it('autoriza a la persona dueña de la propuesta y al organizador actual', async () => {
    // ARRANGE
    const { service, findProposal, findActivity, assertActive } = setup();

    // ACT
    await service.assertProposalOwner(session, 'proposal-1');
    await service.assertActivityOwner(session, 'activity-1');

    // ASSERT
    expect(assertActive).toHaveBeenCalledTimes(2);
    expect(findProposal).toHaveBeenCalledWith({ where: { id_propuesta: 'proposal-1' }, select: { id_proponente: true } });
    expect(findActivity).toHaveBeenCalledWith({ where: { id_actividad: 'activity-1' }, select: { id_organizador_actual: true } });
  });

  it('rechaza propuestas inexistentes o pertenecientes a otra persona', async () => {
    // ARRANGE
    const missing = setup({ proposal: null });
    const otherOwner = setup({ proposal: { id_proponente: 'other-user' } });

    // ACT + ASSERT
    await expect(missing.service.assertProposalOwner(session, 'missing')).rejects.toBeInstanceOf(NotFoundException);
    await expect(otherOwner.service.assertProposalOwner(session, 'other-proposal')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rechaza actividades inexistentes o administradas por otra persona', async () => {
    // ARRANGE
    const missing = setup({ activity: null });
    const otherOwner = setup({ activity: { id_organizador_actual: 'other-user' } });

    // ACT + ASSERT
    await expect(missing.service.assertActivityOwner(session, 'missing')).rejects.toBeInstanceOf(NotFoundException);
    await expect(otherOwner.service.assertActivityOwner(session, 'other-activity')).rejects.toBeInstanceOf(ForbiddenException);
  });
});
