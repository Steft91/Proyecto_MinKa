import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Post,
  Req,
  UseGuards,
} from "@nestjs/common";
import type { Request } from "express";
import { GoogleAuthDto } from "./dto.js";
import { GoogleTokenVerifier } from "./google-token-verifier.js";
import { GoogleSessionGuard } from "./google-session.guard.js";
import { IdentityService } from "./identity.service.js";
@Controller("auth")
export class AuthController {
  constructor(
    private readonly verifier: GoogleTokenVerifier,
    private readonly identity: IdentityService,
  ) {}
  @Get("google/config") config() {
    return { clientId: process.env.GOOGLE_CLIENT_ID?.trim() || null };
  }
  @Post("google") async login(@Body() dto: GoogleAuthDto) {
    if (process.env.IDENTITY_GATEWAY_ONLY === "true") {
      throw new ForbiddenException("Inicia sesión mediante la API principal.");
    }
    return this.identity.login(await this.verifier.verify(dto.idToken));
  }
  @Get("me") @UseGuards(GoogleSessionGuard) me(
    @Req() request: Request & { session?: unknown },
  ) {
    return request.session;
  }
}
