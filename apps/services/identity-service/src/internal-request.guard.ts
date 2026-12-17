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
    const expected = process.env.IDENTITY_SERVICE_TOKEN;
    const provided = context
      .switchToHttp()
      .getRequest<Request>()
      .header("x-minka-internal-token");
    if (!expected || !provided)
      throw new UnauthorizedException("Servicio interno no autorizado.");
    const a = Buffer.from(expected);
    const b = Buffer.from(provided);
    if (a.length !== b.length || !timingSafeEqual(a, b))
      throw new UnauthorizedException("Servicio interno no autorizado.");
    return true;
  }
}
