import { timingSafeEqual } from "node:crypto";
import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import type { Request } from "express";

@Injectable()
export class InternalRequestGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const expected = process.env.REGISTRATION_SERVICE_TOKEN;
    const request = context.switchToHttp().getRequest<Request>();
    const provided = request.header("x-minka-internal-token");
    if (!expected || !provided) {
      throw new UnauthorizedException(
        "La solicitud debe provenir de un servicio autorizado.",
      );
    }
    const expectedBuffer = Buffer.from(expected);
    const providedBuffer = Buffer.from(provided);
    if (
      expectedBuffer.length !== providedBuffer.length ||
      !timingSafeEqual(expectedBuffer, providedBuffer)
    ) {
      throw new UnauthorizedException(
        "La solicitud debe provenir de un servicio autorizado.",
      );
    }
    return true;
  }
}
