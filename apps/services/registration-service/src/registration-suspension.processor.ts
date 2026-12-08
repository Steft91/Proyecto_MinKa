import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from "@nestjs/common";
import { RegistrationService } from "./registration.service.js";

@Injectable()
export class RegistrationSuspensionProcessor
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(RegistrationSuspensionProcessor.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly registrations: RegistrationService) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => void this.process(), 30_000);
    void this.process();
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async process(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const released = await this.registrations.processSuspensions(
        new Date(Date.now() + 24 * 60 * 60 * 1000),
      );
      if (released > 0)
        this.logger.log(
          `Se liberaron ${released} cupos por suspensión confirmada.`,
        );
    } catch {
      this.logger.error(
        "No se pudo procesar la liberación periódica de cupos.",
      );
    } finally {
      this.running = false;
    }
  }
}
