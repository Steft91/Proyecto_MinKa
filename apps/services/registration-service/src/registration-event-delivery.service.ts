import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import type { EventoOutbox, Prisma } from "./generated/prisma/client.js";
import { PrismaService } from "./database/prisma.service.js";

type Payload = {
  userId: string;
  activityId: string;
  registrationId: string;
  lateCancellation?: boolean;
  activityStartsAt?: string;
  reason?: string | null;
};

@Injectable()
export class RegistrationEventDeliveryService implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;
  private readonly logger = new Logger(RegistrationEventDeliveryService.name);

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    if (process.env.NODE_ENV === "test" || !process.env.REGISTRATION_EVENTS_API_URL?.trim()) return;
    this.timer = setInterval(() => {
      this.running ??= this.batch()
        .catch(() => this.logger.warn("No se pudo procesar la cola de inscripciones."))
        .finally(() => { this.running = undefined; });
    }, 1500);
    this.timer.unref();
  }

  async onModuleDestroy() {
    clearInterval(this.timer);
    this.timer = undefined;
    await this.running;
  }

  private async batch() {
    for (let i = 0; this.timer && i < 10; i++) {
      if (!(await this.dispatchOne())) return;
    }
  }

  dispatchOne() {
    return this.prisma.client.$transaction(async (tx) => {
      const [event] = await tx.$queryRaw<EventoOutbox[]>`
        SELECT item.* FROM outbox_evento AS item
        WHERE item.publicado_en IS NULL AND item.reintentar_en <= NOW()
          AND item.tipo_evento IN ('RegistrationCreated.v1', 'RegistrationCancelled.v1')
          AND NOT EXISTS (
            SELECT 1 FROM outbox_evento AS older
            WHERE older.id_agregado = item.id_agregado AND older.publicado_en IS NULL
              AND older.tipo_evento IN ('RegistrationCreated.v1', 'RegistrationCancelled.v1')
              AND (older.ocurrido_en, older.secuencia) < (item.ocurrido_en, item.secuencia)
          )
        ORDER BY item.ocurrido_en, item.secuencia LIMIT 1 FOR UPDATE OF item SKIP LOCKED`;
      if (!event) return false;

      const payload = event.payload_json as Payload;
      const activity = await tx.proyeccionActividad.findUniqueOrThrow({ where: { id_actividad: payload.activityId } });
      const startsAt = payload.activityStartsAt ? new Date(payload.activityStartsAt) : activity.inicio;
      const cancelled = event.tipo_evento === "RegistrationCancelled.v1";
      const deferred = cancelled && event.ocurrido_en >= startsAt;
      let failure: string | undefined;
      try {
        await this.call("REGISTRATION_EVENTS_API_URL", "internal/registration-events", "POST",
          { "x-minka-internal-token": process.env.REGISTRATION_SERVICE_TOKEN },
          {
            evento_clave: event.evento_clave, tipo: event.tipo_evento, usuario: payload.userId,
            inscripcion: payload.registrationId, actividad: payload.activityId, titulo_actividad: activity.titulo,
            ocurrido_en: event.ocurrido_en.toISOString(), tardia: !!payload.lateCancellation, posterior_al_inicio: deferred,
          });
      } catch {
        failure = "AVISO_NO_CONFIRMADO";
      }
      if (cancelled && payload.lateCancellation && !deferred) {
        try {
          const confirmation = await tx.eventoOutbox.findUnique({
            where: { evento_clave: `registration:${payload.registrationId}:late-cancellation:confirmed` },
          });
          if (!confirmation) await this.applyPenalty(tx, event, payload);
        } catch {
          failure = "REPUTACION_O_IDENTIDAD_NO_DISPONIBLE";
        }
      }
      if (!failure) {
        await tx.eventoOutbox.update({
          where: { id_evento: event.id_evento },
          data: {
            publicado_en: new Date(), intentos: { increment: 1 },
            ultimo_error: deferred ? "CANCELACION_POST_INICIO_POR_ACORDAR" : null,
          },
        });
      } else {
        await tx.eventoOutbox.update({
          where: { id_evento: event.id_evento },
          data: {
            intentos: { increment: 1 }, ultimo_error: failure,
            reintentar_en: new Date(Date.now() + Math.min(3600000, 1000 * 2 ** Math.min(event.intentos + 1, 12))),
          },
        });
      }
      return true;
    }, { timeout: 12000 });
  }

  private async applyPenalty(tx: Prisma.TransactionClient, event: EventoOutbox, payload: Payload) {
    const key = `registration:${payload.registrationId}:late-cancellation`;
    const rep = { Authorization: this.bearer(process.env.REPUTATION_SERVICE_TOKEN) };
    const applied = await this.call("REPUTATION_SERVICE_URL", "reputation/movements", "POST", rep, {
      id_usuario: payload.userId, evento_clave: key, tipo: "cancelacion_tardia",
      puntos_delta: 0, estrellas_delta_tenths: -5,
    }) as { movimiento?: { id_movimiento?: string }; saldo?: unknown };
    if (!applied.movimiento?.id_movimiento) throw new Error("Reputación no confirmó el movimiento.");
    const balance = (applied.saldo ?? await this.call("REPUTATION_SERVICE_URL", `reputation/${payload.userId}`, "GET", rep)) as {
      version: number; puntos: number; estrellas: string | number;
    };
    await this.call("IDENTITY_SERVICE_URL", `internal/users/${payload.userId}/reputation`, "PUT", {
      "x-minka-internal-token": process.env.IDENTITY_SERVICE_TOKEN,
      "x-minka-reputation-token": process.env.REPUTATION_SERVICE_TOKEN,
    }, { version: balance.version, puntos: balance.puntos, estrellas: Number(balance.estrellas) });
    const confirmedAt = new Date();
    await tx.inscripcion.updateMany({
      where: { id_inscripcion: payload.registrationId, id_usuario: payload.userId, penalizacion_confirmada_en: null },
      data: { penalizacion_confirmada_en: confirmedAt, id_movimiento_penalizacion: applied.movimiento.id_movimiento, penalizacion_pendiente: false },
    });
    await tx.eventoOutbox.createMany({
      data: {
        evento_clave: `${key}:confirmed`, tipo_evento: "RegistrationPenaltyApplied.v1", id_agregado: payload.registrationId,
        payload_json: {
          registrationId: payload.registrationId, userId: payload.userId,
          cancellationEventId: event.id_evento, movementId: applied.movimiento.id_movimiento,
        },
      },
      skipDuplicates: true,
    });
  }

  private bearer(token?: string) { return token?.trim() ? `Bearer ${token.trim()}` : undefined; }

  private async call(variable: string, path: string, method: "GET" | "POST" | "PUT",
    credentials: Record<string, string | undefined>, body?: object): Promise<unknown> {
    const base = process.env[variable]?.trim().replace(/\/+$/, "");
    const headers = new Headers({ "content-type": "application/json" });
    if (!base) throw new Error("Destino interno no configurado.");
    for (const [key, value] of Object.entries(credentials)) {
      if (!value?.trim()) throw new Error("Credencial interna no configurada.");
      headers.set(key, value.trim());
    }
    const response = await fetch(`${base}/${path}`, {
      method, headers, body: body ? JSON.stringify(body) : undefined,
      redirect: "error", signal: AbortSignal.timeout(2000),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new Error("Destino interno rechazó la entrega.");
    }
    return response.json();
  }
}
