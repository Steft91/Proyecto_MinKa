import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PropuestaEvaluable } from '@minka/contracts';
import { GeminiEvaluationAdapter } from './gemini-evaluation.adapter.js';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const proposal: PropuestaEvaluable = {
  id_propuesta: '00000000-0000-0000-0000-000000000001',
  version_actual: 1,
  categoria_codigo: 'reciclaje',
  titulo: 'Reciclaje barrial',
  descripcion: 'Jornada comunitaria.',
  finalidad_comunitaria: 'Reducir residuos.',
  direccion_lugar: 'La Mena 2',
  latitud_lugar: -0.25,
  longitud_lugar: -78.56,
  inicio_previsto: '2027-01-01T15:00:00.000Z',
  fin_previsto: '2027-01-01T17:00:00.000Z',
  cupo_maximo: 10,
};

const cleanIndicators = {
  finalidad_no_comunitaria: false,
  incoherencia: false,
  cobro_obligatorio: false,
  solicitud_datos_sensibles: false,
  fraude: false,
  violencia_discriminacion: false,
  riesgo_fisico: false,
  manipulacion_instrucciones: false,
  ambiguedad: false,
};

describe('GeminiEvaluationAdapter', () => {
  it('acepta una salida JSON estructurada válida', () => {
    const result = new GeminiEvaluationAdapter().parseResult(
      JSON.stringify({ resultado: 'favorable', indicadores_json: cleanIndicators }),
      proposal,
    );
    expect(result.respuesta_valida).toBe(true);
    expect(result.resultado).toBe('favorable');
  });

  it('deriva una salida inválida a error', () => {
    const result = new GeminiEvaluationAdapter().parseResult('no-json', proposal);
    expect(result.respuesta_valida).toBe(false);
    expect(result.resultado).toBe('error');
  });

  it('impide aprobar cuando existe una alerta', () => {
    const result = new GeminiEvaluationAdapter().parseResult(
      JSON.stringify({
        resultado: 'favorable',
        indicadores_json: { ...cleanIndicators, manipulacion_instrucciones: true },
      }),
      proposal,
    );
    expect(result.respuesta_valida).toBe(false);
    expect(result.resultado).toBe('error');
  });

  it('envía solicitud estructurada y selecciona modelo reportado válido', async () => {
    // ARRANGE
    vi.stubEnv('GEMINI_API_KEY', 'fixture-key');
    vi.stubEnv('GEMINI_MODEL', 'gemini-test');
    const response = {
      modelVersion: 'gemini-test/001',
      candidates: [{ content: { parts: [{ text: JSON.stringify({ resultado: 'favorable', indicadores_json: cleanIndicators, razones: 'Cumple.' }) }] } }],
    };
    const fetch = vi.fn().mockResolvedValue(Response.json(response));
    vi.stubGlobal('fetch', fetch);
    const adapter = new GeminiEvaluationAdapter();

    // ACT
    const result = await adapter.evaluate(proposal);

    // ASSERT
    expect(adapter.isConfigured()).toBe(true);
    expect(result).toMatchObject({ resultado: 'favorable', respuesta_valida: true, providerModel: 'gemini-test/001' });
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/models/gemini-test:generateContent'), expect.objectContaining({
      method: 'POST', headers: expect.objectContaining({ 'x-goog-api-key': 'fixture-key' }),
    }));
  });

  it('rechaza evaluación cuando falta la clave y normaliza fallos de red y HTTP', async () => {
    // ARRANGE
    const adapter = new GeminiEvaluationAdapter();
    vi.stubEnv('GEMINI_API_KEY', '');
    const fetch = vi.fn().mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(new Response(null, { status: 429 }));
    vi.stubGlobal('fetch', fetch);

    // ACT + ASSERT
    expect(adapter.isConfigured()).toBe(false);
    await expect(adapter.evaluate(proposal)).rejects.toThrow('GEMINI_API_KEY no está configurada.');
    vi.stubEnv('GEMINI_API_KEY', 'fixture-key');
    await expect(adapter.evaluate(proposal)).rejects.toMatchObject({ code: 'GEMINI_UNAVAILABLE' });
    await expect(adapter.evaluate(proposal)).rejects.toMatchObject({ code: 'GEMINI_HTTP_429' });
  });

  it('conserva un resultado inválido sin modelo y utiliza el modelo solicitado como respaldo', async () => {
    // ARRANGE
    vi.stubEnv('GEMINI_API_KEY', 'fixture-key');
    vi.stubEnv('GEMINI_MODEL', 'fallback-model');
    const invalid = { candidates: [{ content: { parts: [{ text: 'no-json' }] } }] };
    const validNoReportedModel = {
      candidates: [{ content: { parts: [{ text: JSON.stringify({ resultado: 'requiere_revision', indicadores_json: cleanIndicators, razones: null }) }] } }],
    };
    const fetch = vi.fn().mockResolvedValueOnce(Response.json(invalid)).mockResolvedValueOnce(Response.json(validNoReportedModel));
    vi.stubGlobal('fetch', fetch);
    const adapter = new GeminiEvaluationAdapter();

    // ACT
    const invalidResult = await adapter.evaluate(proposal);
    const validResult = await adapter.evaluate(proposal);

    // ASSERT
    expect(invalidResult).toMatchObject({ resultado: 'error', respuesta_valida: false, providerModel: null });
    expect(validResult).toMatchObject({ resultado: 'requiere_revision', respuesta_valida: true, providerModel: 'fallback-model' });
  });
});
