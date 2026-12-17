import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service.js';
import { IdentityClient } from './identity-client.js';

@Injectable()
export class AccountStateSyncService implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;
  private cursor?: string;
  private failing = false;
  private readonly logger = new Logger(AccountStateSyncService.name);

  constructor(private readonly prisma: PrismaService, private readonly identity: IdentityClient) {}

  onModuleInit(): void {
    if (!this.identity.enabled() || process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => {
      this.running ??= this.syncBatch().catch(() => {
        if (!this.failing) this.logger.warn('No se pudo reconciliar el estado de las cuentas; se reintentará.');
        this.failing = true;
      }).finally(() => { this.running = undefined; });
    }, 3000);
    this.timer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    clearInterval(this.timer);
    await this.running;
  }

  async syncBatch(): Promise<void> {
    const users = await this.prisma.client.usuario.findMany({
      where: this.cursor ? { id_usuario: { gt: this.cursor } } : {},
      orderBy: { id_usuario: 'asc' }, take: 10,
      select: { id_usuario: true, estado: true, actualizado_en: true, version_reputacion: true },
    });
    const results = await Promise.allSettled(users.map(async (user) => {
      const snapshot = await this.identity.accountSnapshot(user.id_usuario);
      if (!snapshot) return;
      const saldo = snapshot.reputacion;
      const updateBalance = saldo && saldo.version > user.version_reputacion;
      if (snapshot.estado !== user.estado || updateBalance) {
        await this.prisma.client.usuario.updateMany({
          where: { id_usuario: user.id_usuario, actualizado_en: user.actualizado_en },
          data: {
            estado: snapshot.estado,
            ...(updateBalance ? { puntos: saldo.puntos, estrellas: saldo.estrellas, version_reputacion: saldo.version } : {}),
          },
        });
      }
    }));
    if (results.some((result) => result.status === 'rejected')) throw new Error('Reconciliación pendiente');
    this.cursor = users.length === 10 ? users.at(-1)?.id_usuario : undefined;
    this.failing = false;
  }
}
