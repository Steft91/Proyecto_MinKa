import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import type { MovimientoReputacionPersonal } from '@minka/contracts';
type ReputationMovementRow = {
  id_movimiento: string;
  evento_id: string;
  tipo: MovimientoReputacionPersonal['tipo'];
  puntos_delta: number;
  estrellas_delta: number | string;
  puntos_despues: number;
  estrellas_despues: number | string;
  motivo: string | null;
  creado_en: string;
};

type Movement = {
  id_usuario: string;
  evento_clave: string;
  tipo: 'participacion' | 'asistencia_sin_actividad' | 'inasistencia';
  puntos_delta: number;
  estrellas_delta_tenths: number;
};

@Injectable()
export class ReputationClient {
  async history(userId: string): Promise<ReputationMovementRow[]> {
    const base = process.env.REPUTATION_SERVICE_URL?.trim().replace(/\/+$/, '');
    const token = process.env.REPUTATION_SERVICE_TOKEN?.trim();
    if (!base || !token) throw new ServiceUnavailableException('Reputación no está configurado.');
    const response = await fetch(`${base}/reputation/${encodeURIComponent(userId)}`, {
      headers: { authorization: `Bearer ${token}` },
      redirect: 'error',
      signal: AbortSignal.timeout(4000),
    }).catch(() => null);
    if (response?.status === 404) {
      await response.body?.cancel().catch(() => undefined);
      return [];
    }
    if (!response?.ok) {
      await response?.body?.cancel().catch(() => undefined);
      throw new ServiceUnavailableException('No se pudo consultar tu historial de reputación.');
    }
    const payload = await response.json().catch(() => null) as { movimientos?: unknown } | null;
    if (!Array.isArray(payload?.movimientos)) {
      throw new ServiceUnavailableException('Reputación devolvió un historial inválido.');
    }
    return payload.movimientos.filter((item): item is ReputationMovementRow => {
      if (!item || typeof item !== 'object') return false;
      const row = item as Record<string, unknown>;
      return typeof row.id_movimiento === 'string' && typeof row.evento_id === 'string' &&
        typeof row.tipo === 'string' && ['participacion', 'asistencia_sin_actividad', 'cancelacion_tardia', 'inasistencia', 'correccion'].includes(row.tipo) &&
        Number.isInteger(row.puntos_delta) && Number.isFinite(Number(row.estrellas_delta)) &&
        Number.isInteger(row.puntos_despues) && Number.isFinite(Number(row.estrellas_despues)) &&
        typeof row.creado_en === 'string' && (row.motivo === null || typeof row.motivo === 'string');
    }).map((row) => ({
      ...row,
      estrellas_delta: Number(row.estrellas_delta),
      estrellas_despues: Number(row.estrellas_despues),
    }));
  }

  async apply(input: Movement): Promise<void> {
    const base = process.env.REPUTATION_SERVICE_URL?.trim().replace(/\/+$/, '');
    const token = process.env.REPUTATION_SERVICE_TOKEN?.trim();
    if (!base || !token) throw new ServiceUnavailableException('Reputación no está configurado.');
    const response = await fetch(`${base}/reputation/movements`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify(input),
      redirect: 'error',
      signal: AbortSignal.timeout(4000),
    }).catch(() => null);
    if (!response?.ok) {
      await response?.body?.cancel().catch(() => undefined);
      throw new ServiceUnavailableException('No se pudo liquidar la asistencia en Reputación; puedes reintentar el cierre.');
    }
    await response.body?.cancel().catch(() => undefined);

    const balanceResponse = await fetch(`${base}/reputation/${encodeURIComponent(input.id_usuario)}`, {
      headers: { authorization: `Bearer ${token}` },
      redirect: 'error',
      signal: AbortSignal.timeout(4000),
    }).catch(() => null);
    const balance = balanceResponse?.ok
      ? await balanceResponse.json().catch(() => null) as { puntos?: unknown; estrellas?: unknown; version?: unknown } | null
      : null;
    await balanceResponse?.body?.cancel().catch(() => undefined);
    const stars = Number(balance?.estrellas);
    if (!balance || !Number.isInteger(balance.puntos) || !Number.isFinite(stars) || !Number.isInteger(balance.version)) {
      throw new ServiceUnavailableException('Reputación aplicó el movimiento, pero no se pudo consultar el saldo actualizado. Puedes reintentar la proyección.');
    }

    const identityBase = process.env.IDENTITY_SERVICE_URL?.trim().replace(/\/+$/, '');
    const identityToken = process.env.IDENTITY_SERVICE_TOKEN?.trim();
    if (!identityBase || !identityToken) throw new ServiceUnavailableException('Identidad no está configurado para actualizar la proyección del saldo.');
    const projection = await fetch(`${identityBase}/internal/users/${encodeURIComponent(input.id_usuario)}/reputation`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
        'x-minka-internal-token': identityToken,
        'x-minka-reputation-token': token,
      },
      body: JSON.stringify({ puntos: balance.puntos, estrellas: stars, version: balance.version }),
      redirect: 'error',
      signal: AbortSignal.timeout(4000),
    }).catch(() => null);
    if (!projection?.ok) {
      await projection?.body?.cancel().catch(() => undefined);
      throw new ServiceUnavailableException('Reputación registró el movimiento, pero Identidad no actualizó el saldo proyectado. Puedes reintentar sin duplicar puntos.');
    }
    await projection.body?.cancel().catch(() => undefined);
  }
}
