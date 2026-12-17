import {
  ForbiddenException,
  ServiceUnavailableException,
} from "@nestjs/common";
import type { UserEligibilityProjectionDto } from "./dto/projection.dto.js";

export async function readOfficialStateAt(userId: string, at: Date): Promise<boolean | undefined> {
  const base = process.env.IDENTITY_SERVICE_URL?.trim().replace(/\/+$/, "");
  if (!base) return undefined;
  const token = process.env.IDENTITY_SERVICE_TOKEN?.trim();
  if (!token) throw new ServiceUnavailableException("Identidad no está configurado.");
  const response = await fetch(`${base}/internal/users/${userId}/state-at?at=${encodeURIComponent(at.toISOString())}`, {
    headers: { "x-minka-internal-token": token }, redirect: "error", signal: AbortSignal.timeout(2500),
  }).catch(() => null);
  const data = response?.ok ? await response.json().catch(() => null) as { cuenta_activa?: boolean } | null : null;
  if (typeof data?.cuenta_activa !== "boolean") throw new ServiceUnavailableException("Estado histórico no confirmado.");
  return data.cuenta_activa;
}

export async function readOfficialEligibility(
  userId: string,
): Promise<UserEligibilityProjectionDto | undefined> {
  const base = process.env.IDENTITY_SERVICE_URL?.trim().replace(/\/+$/, "");
  if (!base) return undefined;
  const token = process.env.IDENTITY_SERVICE_TOKEN?.trim();
  if (!token)
    throw new ServiceUnavailableException("Identidad no está configurado.");

  const response = await fetch(`${base}/internal/users/${userId}/eligibility`, {
    headers: { "x-minka-internal-token": token },
    redirect: "error",
    signal: AbortSignal.timeout(2500),
  }).catch(() => null);
  if (response?.status === 404)
    throw new ForbiddenException("Identidad no reconoce esta cuenta.");
  const data = response?.ok
    ? ((await response
        .json()
        .catch(() => null)) as Partial<UserEligibilityProjectionDto> | null)
    : null;
  if (
    !data ||
    typeof data.version !== "number" ||
    !Number.isSafeInteger(data.version) ||
    data.version < 1 ||
    typeof data.cuenta_activa !== "boolean" ||
    typeof data.perfil_completo !== "boolean" ||
    typeof data.mayor_edad !== "boolean"
  ) {
    throw new ServiceUnavailableException(
      "No se pudo verificar la elegibilidad en Identidad.",
    );
  }
  return {
    cuenta_activa: data.cuenta_activa,
    perfil_completo: data.perfil_completo,
    mayor_edad: data.mayor_edad,
    version: data.version,
  };
}
