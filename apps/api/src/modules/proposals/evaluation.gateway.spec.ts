import { afterEach, describe, expect, it, vi } from 'vitest';
import { EvaluationGateway } from './evaluation.gateway.js';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const proposal = {
  id_propuesta: '2a5f1d31-a431-44ca-8f3c-e2d8f4178aa1', version_actual: 3,
  titulo: 'Jornada de reciclaje', descripcion: 'Recolectar plástico.',
};

function configure() {
  vi.stubEnv('MINKA_EVALUATION_URL', 'http://evaluation.local/api/evaluate');
  vi.stubEnv('MINKA_EVALUATION_TOKEN', 'gateway-fixture');
}

describe('EvaluationGateway', () => {
  it('detecta configuración incompleta y no realiza solicitudes', async () => {
    // ARRANGE
    vi.stubEnv('MINKA_EVALUATION_URL', '');
    vi.stubEnv('MINKA_EVALUATION_TOKEN', '');
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const gateway = new EvaluationGateway();

    // ACT + ASSERT
    expect(gateway.isConfigured()).toBe(false);
    await expect(gateway.submit(proposal as never, 'event-1')).rejects.toThrow('Evaluación sin configurar');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('envía payload con autenticación e idempotencia y valida acuse coincidente', async () => {
    // ARRANGE
    configure();
    const fetch = vi.fn().mockResolvedValue(Response.json({ aceptada: true, id_propuesta: proposal.id_propuesta, version_propuesta: 3 }));
    vi.stubGlobal('fetch', fetch);
    const gateway = new EvaluationGateway();

    // ACT
    await gateway.submit(proposal as never, 'event-1');

    // ASSERT
    expect(gateway.isConfigured()).toBe(true);
    expect(fetch).toHaveBeenCalledWith('http://evaluation.local/api/evaluate', expect.objectContaining({
      method: 'POST',
      headers: expect.objectContaining({ Authorization: 'Bearer gateway-fixture', 'Idempotency-Key': 'event-1' }),
      body: JSON.stringify(proposal),
      redirect: 'error',
    }));
  });

  it('rechaza respuesta HTTP no exitosa o acuse inválido', async () => {
    // ARRANGE
    configure();
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ aceptada: true, id_propuesta: 'otra', version_propuesta: 3 }))
      .mockResolvedValueOnce(Response.json({ aceptada: true, id_propuesta: proposal.id_propuesta, version_propuesta: 2 }));
    vi.stubGlobal('fetch', fetch);
    const gateway = new EvaluationGateway();

    // ACT + ASSERT
    await expect(gateway.submit(proposal as never, 'event-1')).rejects.toThrow('El servicio de evaluación rechazó la entrega');
    await expect(gateway.submit(proposal as never, 'event-1')).rejects.toThrow('Acuse de evaluación inválido');
    await expect(gateway.submit(proposal as never, 'event-1')).rejects.toThrow('Acuse de evaluación inválido');
  });

  it('propaga errores de red o JSON inválido para que el despacho pueda reintentar', async () => {
    // ARRANGE
    configure();
    const malformed = new Response('not-json', { status: 200, headers: { 'content-type': 'application/json' } });
    const fetch = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(malformed);
    vi.stubGlobal('fetch', fetch);
    const gateway = new EvaluationGateway();

    // ACT + ASSERT
    await expect(gateway.submit(proposal as never, 'event-1')).rejects.toThrow('offline');
    await expect(gateway.submit(proposal as never, 'event-1')).rejects.toThrow();
  });
});
