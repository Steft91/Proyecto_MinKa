import { describe, expect, it, vi } from 'vitest';
import { ActivityAttendanceController, AdminAttendanceController } from './attendance.controller.js';

describe('Attendance controllers', () => {
  it('delega operaciones de organizador con sesión, actividad y body', async () => {
    // ARRANGE
    const session = { id_usuario: 'organizer-1' };
    const methods = {
      panel: vi.fn(), open: vi.fn(), issueQr: vi.fn(), scanQr: vi.fn(), reportException: vi.fn(), close: vi.fn(), finalizeEarly: vi.fn(),
    };
    const controller = new ActivityAttendanceController(methods as never);
    const request = { sesion: session } as never;
    const id = 'activity-1';
    const qr = { hito: 'entrada' };
    const scan = { token: 'qr-token' };
    const evidence = { hito: 'entrada', evidencia: 'testigo' };
    const finalReport = { resultados: [] };

    // ACT
    await controller.panel(request, id);
    await controller.open(request, id);
    await controller.issueQr(request, id, qr as never);
    await controller.scanQr(request, id, scan as never);
    await controller.report(request, id, evidence as never);
    await controller.close(request, id);
    await controller.finalize(request, id, finalReport as never);

    // ASSERT
    expect(methods.panel).toHaveBeenCalledWith(session, id);
    expect(methods.open).toHaveBeenCalledWith(session, id);
    expect(methods.issueQr).toHaveBeenCalledWith(session, id, qr);
    expect(methods.scanQr).toHaveBeenCalledWith(session, id, scan);
    expect(methods.reportException).toHaveBeenCalledWith(session, id, evidence);
    expect(methods.close).toHaveBeenCalledWith(session, id);
    expect(methods.finalizeEarly).toHaveBeenCalledWith(session, id, finalReport);
  });

  it('delega consulta y decisión de evidencias al controlador administrativo', async () => {
    // ARRANGE
    const session = { id_usuario: 'admin-1' };
    const methods = {
      pendingExceptions: vi.fn(), exceptionHistory: vi.fn(), retryFinalizationSettlement: vi.fn(), resolveException: vi.fn(),
    };
    const controller = new AdminAttendanceController(methods as never);
    const request = { sesion: session } as never;
    const decision = { decision: 'aprobada', motivo: 'Validado' };

    // ACT
    await controller.pending(request);
    await controller.history(request);
    await controller.retrySettlement(request, 'exception-1');
    await controller.decide(request, 'exception-1', decision as never);

    // ASSERT
    expect(methods.pendingExceptions).toHaveBeenCalledWith(session);
    expect(methods.exceptionHistory).toHaveBeenCalledWith(session);
    expect(methods.retryFinalizationSettlement).toHaveBeenCalledWith(session, 'exception-1');
    expect(methods.resolveException).toHaveBeenCalledWith(session, 'exception-1', decision);
  });
});
