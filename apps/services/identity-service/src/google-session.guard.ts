import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import type { Request } from "express";
import { GoogleTokenVerifier } from "./google-token-verifier.js";
import { IdentityService } from "./identity.service.js";

@Injectable()
export class GoogleSessionGuard implements CanActivate {
  constructor(
    private readonly verifier: GoogleTokenVerifier,
    private readonly identity: IdentityService,
  ) {}
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context
      .switchToHttp()
      .getRequest<Request & { session?: unknown }>();
    const [scheme, token] = request.header("authorization")?.split(" ") ?? [];
    if (scheme?.toLowerCase() !== "bearer" || !token)
      throw new UnauthorizedException("Inicia sesión para continuar.");
    const claims = await this.verifier.verify(token);
    request.session = await this.identity.byGoogleSubject(claims.sub);
    return true;
  }
}
