import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from "@nestjs/common";
import { PrismaService } from "./database/prisma.service.js";
import type { EntregaElegibilidad } from "./generated/prisma/client.js";

@Injectable()
export class EligibilityDeliveryService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(EligibilityDeliveryService.name);
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    const base = process.env.REGISTRATION_SERVICE_URL?.trim().replace(
      /\/+$/,
      "",
    );
    const token = process.env.REGISTRATION_SERVICE_TOKEN?.trim();
    if (!base || !token) return;
    this.timer = setInterval(() => {
      this.running ??= this.deliverBatch(base, token)
        .catch(() =>
          this.logger.warn("No se pudo procesar la cola de elegibilidad."),
        )
        .finally(() => {
          this.running = undefined;
        });
    }, 1000);
    this.timer.unref();
  }

  async onModuleDestroy() {
    clearInterval(this.timer);
    await this.running;
  }

  private async deliverBatch(base: string, token: string) {
    for (let i = 0; this.timer && i < 20; i++) {
      if (!(await this.deliverOne(base, token))) return;
    }
  }

  private deliverOne(base: string, token: string) {
    return this.prisma.client.$transaction(async (tx) => {
      const [item] = await tx.$queryRaw<EntregaElegibilidad[]>`
        SELECT pending.* FROM entrega_elegibilidad pending
        WHERE pending.entregada_en IS NULL AND pending.reintentar_en <= NOW()
          AND NOT EXISTS (
            SELECT 1 FROM entrega_elegibilidad older
            WHERE older.id_usuario = pending.id_usuario AND older.version < pending.version
              AND older.entregada_en IS NULL
          )
        ORDER BY pending.reintentar_en, pending.id_usuario
        LIMIT 1 FOR UPDATE OF pending SKIP LOCKED`;
      if (!item) return false;
      const {
        id_usuario,
        version,
        cuenta_activa,
        perfil_completo,
        mayor_edad,
        estado_desde,
      } = item;
      const response = await fetch(
        `${base}/internal/accounts/${id_usuario}/eligibility`,
        {
          method: "PUT",
          headers: {
            "content-type": "application/json",
            "x-minka-internal-token": token,
          },
          body: JSON.stringify({
            version,
            cuenta_activa,
            perfil_completo,
            mayor_edad,
            estado_desde,
          }),
          redirect: "error",
          signal: AbortSignal.timeout(2500),
        },
      ).catch(() => null);
      await response?.body?.cancel().catch(() => undefined);
      await tx.entregaElegibilidad.update({
        where: { id_usuario_version: { id_usuario, version } },
        data: response?.ok
          ? { entregada_en: new Date() }
          : { reintentar_en: new Date(Date.now() + 3000) },
      });
      return true;
    });
  }
}
