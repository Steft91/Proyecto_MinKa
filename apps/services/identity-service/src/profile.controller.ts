import { Body, Controller, Get, Patch, Req, UseGuards } from "@nestjs/common";
import type { Request } from "express";
import { CompleteProfileDto } from "./dto.js";
import { GoogleSessionGuard } from "./google-session.guard.js";
import { IdentityService } from "./identity.service.js";
@Controller("profile")
@UseGuards(GoogleSessionGuard)
export class ProfileController {
  constructor(private readonly identity: IdentityService) {}
  @Get("me") me(
    @Req() request: Request & { session?: { id_usuario: string } },
  ) {
    return request.session;
  }
  @Patch("me") complete(
    @Req() request: Request & { session?: { id_usuario: string } },
    @Body() dto: CompleteProfileDto,
  ) {
    return this.identity.complete(request.session!.id_usuario, dto);
  }
}
