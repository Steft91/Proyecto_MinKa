import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "./generated/prisma/client.js";
import { PrismaService } from "./database/prisma.service.js";
import { isUUID } from "class-validator";

type Movement = { id_usuario: string; evento_clave: string; tipo: "participacion" | "asistencia_sin_actividad" | "cancelacion_tardia" | "inasistencia" | "correccion"; puntos_delta: number; estrellas_delta_tenths: number; motivo?: string };

@Injectable()
export class ReputationService {
  constructor(private readonly prisma: PrismaService) {}
  async initialize(userId: string) {
    return this.prisma.client.saldoReputacion.upsert({ where: { id_usuario: userId }, update: {}, create: { id_usuario: userId } });
  }
  async get(userId: string) {
    const saldo = await this.prisma.client.saldoReputacion.findUnique({ where: { id_usuario: userId }, include: { movimientos: { orderBy: { creado_en: "desc" }, take: 50 } } });
    if (!saldo) throw new NotFoundException("No existe saldo de reputación.");
    return saldo;
  }
  async apply(input: Movement) {
    if (input.tipo === "participacion" && (input.puntos_delta !== 10 || input.estrellas_delta_tenths !== 5)) throw new ConflictException("La participación completada aplica +10 puntos y +0.5 estrellas.");
    if (input.tipo === "asistencia_sin_actividad" && (input.puntos_delta !== -2 || input.estrellas_delta_tenths !== 0)) throw new ConflictException("La asistencia sin actividad aplica -2 puntos y no modifica estrellas.");
    if (input.tipo === "cancelacion_tardia" && (input.puntos_delta !== 0 || input.estrellas_delta_tenths !== -5)) throw new ConflictException("La cancelación tardía aplica -0.5 estrellas.");
    if (input.tipo === "cancelacion_tardia") {
      const id = input.evento_clave.match(/^registration:([^:]+):late-cancellation$/)?.[1];
      if (!id || !isUUID(id, "4") || id !== id.toLowerCase()) throw new ConflictException("La baja tardía requiere una clave canónica por inscripción.");
    } else if (/^registration:.*:late-cancellation$/.test(input.evento_clave)) {
      throw new ConflictException("La clave está reservada para una cancelación tardía.");
    }
    if (input.tipo === "inasistencia" && (input.puntos_delta !== -5 || input.estrellas_delta_tenths !== -10)) throw new ConflictException("La inasistencia aplica -5 puntos y -1 estrella.");
    try {
      return await this.prisma.client.$transaction(async (tx) => {
        const prior = await tx.movimientoReputacion.findUnique({ where: { evento_id: input.evento_clave } });
        if (prior) return this.replayed(input, prior);
        await tx.$executeRaw`INSERT INTO saldo_reputacion (id_usuario, puntos, estrellas, version, actualizado_en) VALUES (${input.id_usuario}::uuid, 0, 5, 1, NOW()) ON CONFLICT (id_usuario) DO NOTHING`;
        const locked = await tx.$queryRaw<Array<{ puntos: number; estrellas: Prisma.Decimal }>>`SELECT puntos, estrellas FROM saldo_reputacion WHERE id_usuario = ${input.id_usuario}::uuid FOR UPDATE`;
        const current = locked[0];
        if (!current) throw new NotFoundException("No se pudo inicializar el saldo.");
        const points = Math.max(0, current.puntos + input.puntos_delta);
        const stars = Math.max(0, Math.min(5, Number(current.estrellas) + input.estrellas_delta_tenths / 10));
        const appliedPoints = points - current.puntos;
        const appliedStars = stars - Number(current.estrellas);
        const saldo = await tx.saldoReputacion.update({ where: { id_usuario: input.id_usuario }, data: { puntos: points, estrellas: new Prisma.Decimal(stars.toFixed(1)), version: { increment: 1 } } });
        const movimiento = await tx.movimientoReputacion.create({ data: { id_usuario: input.id_usuario, evento_id: input.evento_clave, tipo: input.tipo, puntos_delta: appliedPoints, estrellas_delta: new Prisma.Decimal(appliedStars.toFixed(1)), puntos_despues: points, estrellas_despues: new Prisma.Decimal(stars.toFixed(1)), motivo: input.motivo } });
        await tx.eventoOutbox.create({ data: { clave: `reputation.updated:${input.evento_clave}`, tipo: "ReputationUpdated.v1", id_agregado: input.id_usuario, payload: { id_usuario: input.id_usuario, puntos: points, estrellas: stars, evento_clave: input.evento_clave } } });
        return { duplicado: false, saldo, movimiento };
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        const prior = await this.prisma.client.movimientoReputacion.findUnique({ where: { evento_id: input.evento_clave } });
        if (prior) return this.replayed(input, prior);
      }
      throw error;
    }
  }

  private replayed(input: Movement, movimiento: { id_usuario: string; tipo: string; id_movimiento: string }) {
    if (movimiento.id_usuario !== input.id_usuario || movimiento.tipo !== input.tipo) {
      throw new ConflictException("La clave corresponde a otro movimiento.");
    }
    return { duplicado: true, movimiento };
  }
}
