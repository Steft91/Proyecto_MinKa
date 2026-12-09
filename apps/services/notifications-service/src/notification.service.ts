import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { NotFoundException } from "@nestjs/common";
import { Prisma } from "./generated/prisma/client.js";
import { PrismaService } from "./database/prisma.service.js";

type Input = { evento_clave: string; id_destinatario: string; destinatario_correo: string; titulo: string; mensaje: string; payload: Record<string, unknown> };
@Injectable()
export class NotificationService implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>;
  constructor(private readonly prisma: PrismaService) {}
  onModuleInit() { if (process.env.NODE_ENV !== "test") { this.timer = setInterval(() => { void this.dispatchOne().catch(() => undefined); }, 5000); this.timer.unref(); } }
  onModuleDestroy() { clearInterval(this.timer); }
  async enqueue(input: Input) {
    return this.prisma.client.$transaction(async (tx) => {
      const notification = await tx.notificacion.upsert({ where: { evento_clave: input.evento_clave }, update: {}, create: { evento_clave: input.evento_clave, id_destinatario: input.id_destinatario, payload: input.payload as Prisma.InputJsonValue } });
      const email = await tx.envioCorreo.upsert({ where: { evento_clave: input.evento_clave }, update: {}, create: { evento_clave: input.evento_clave, destinatario: input.destinatario_correo, asunto: input.titulo, cuerpo: input.mensaje } });
      return { notificacion: notification, correo: email };
    });
  }
  list(userId: string) { return this.prisma.client.notificacion.findMany({ where: { id_destinatario: userId }, orderBy: { creada_en: "desc" }, take: 100 }); }
  async markRead(userId: string, notificationId: string) {
    const updated = await this.prisma.client.notificacion.updateMany({ where: { id_notificacion: notificationId, id_destinatario: userId }, data: { leida_en: new Date() } });
    if (!updated.count) throw new NotFoundException("No existe el aviso para este usuario.");
    return { id_notificacion: notificationId, leida: true };
  }
  async dispatchOne(): Promise<boolean> {
    const accessToken = process.env.GMAIL_ACCESS_TOKEN;
    const sender = process.env.GMAIL_SENDER_EMAIL;
    if (!accessToken || !sender) return false;
    const claim = randomUUID();
    const email = await this.prisma.client.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ id_envio: string; evento_clave: string; destinatario: string; asunto: string; cuerpo: string; intentos: number }>>`SELECT id_envio, evento_clave, destinatario, asunto, cuerpo, intentos FROM envio_correo WHERE (estado='pendiente' AND proximo_intento<=NOW()) OR (estado='enviando' AND reclamo_hasta<NOW()) ORDER BY creada_en FOR UPDATE SKIP LOCKED LIMIT 1`;
      if (!rows[0]) return null;
      await tx.envioCorreo.update({ where: { id_envio: rows[0].id_envio }, data: { estado: "enviando", token_reclamo: claim, reclamo_hasta: new Date(Date.now() + 30000), intentos: { increment: 1 } } });
      return rows[0];
    });
    if (!email) return false;
    try {
      const raw = [`From: ${sender}`, `To: ${email.destinatario}`, `Subject: ${email.asunto}`, "Content-Type: text/plain; charset=\"UTF-8\"", "", email.cuerpo].join("\r\n");
      const encoded = Buffer.from(raw).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
      const response = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", { method: "POST", headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" }, body: JSON.stringify({ raw: encoded }), redirect: "error", signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error("Gmail rechazó el envío.");
      await this.prisma.client.envioCorreo.updateMany({ where: { id_envio: email.id_envio, token_reclamo: claim }, data: { estado: "entregada", entregada_en: new Date(), token_reclamo: null, reclamo_hasta: null, ultimo_error: null } });
    } catch {
      const delay = Math.min(3600000, 1000 * 2 ** Math.min(email.intentos + 1, 12));
      await this.prisma.client.envioCorreo.updateMany({ where: { id_envio: email.id_envio, token_reclamo: claim }, data: { estado: "pendiente", token_reclamo: null, reclamo_hasta: null, ultimo_error: "No se pudo entregar el correo por Gmail.", proximo_intento: new Date(Date.now() + delay) } });
    }
    return true;
  }
}
