import { ServiceUnavailableException, UnauthorizedException, type ExecutionContext } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EvaluationCallbackGuard, EvaluationResultsController } from './evaluation-results.controller.js';

afterEach(() => vi.unstubAllEnvs());

function context(authorization = '') {
  return { switchToHttp: () => ({ getRequest: () => ({ headers: { authorization } }) }) } as ExecutionContext;
}

describe('EvaluationCallbackGuard', () => {
  it('requiere callback token configurado y rechaza credencial incorrecta', () => {
    // ARRANGE
    vi.stubEnv('MINKA_EVALUATION_CALLBACK_TOKEN', '');
    const guard = new EvaluationCallbackGuard();

    // ACT + ASSERT
    expect(() => guard.canActivate(context())).toThrow(ServiceUnavailableException);
    vi.stubEnv('MINKA_EVALUATION_CALLBACK_TOKEN', 'secret');
    expect(() => guard.canActivate(context('Bearer wrong'))).toThrow(UnauthorizedException);
    expect(() => guard.canActivate(context('Bearer secret '))).toThrow(UnauthorizedException);
  });

  it('acepta únicamente el Bearer token exacto', () => {
    // ARRANGE
    vi.stubEnv('MINKA_EVALUATION_CALLBACK_TOKEN', 'secret');
    const guard = new EvaluationCallbackGuard();

    // ACT + ASSERT
    expect(guard.canActivate(context('Bearer secret'))).toBe(true);
  });
});

describe('EvaluationResultsController', () => {
  it('entrega body y clave de idempotencia al servicio', async () => {
    // ARRANGE
    const body = { resultado: 'favorable' };
    const apply = vi.fn().mockResolvedValue({ id_evaluacion: 'evaluation-1' });
    const controller = new EvaluationResultsController({ apply } as never);

    // ACT
    const result = await controller.apply(body as never, 'event-1');

    // ASSERT
    expect(result).toEqual({ id_evaluacion: 'evaluation-1' });
    expect(apply).toHaveBeenCalledWith(body, 'event-1');
  });
});
