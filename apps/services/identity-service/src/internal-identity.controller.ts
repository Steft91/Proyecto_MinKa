import {
  Body,
  ConflictException,
  Controller,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common";
import {
  AccountStateDto,
  CompleteProfileDto,
  InternalLoginDto,
} from "./dto.js";
import { IdentityService } from "./identity.service.js";
import { InternalRequestGuard } from "./internal-request.guard.js";
import { timingSafeEqual } from "node:crypto";
@Controller("internal/users")
@UseGuards(InternalRequestGuard)
export class InternalIdentityController {
  constructor(private readonly identity: IdentityService) {}
  @Get(":id/eligibility") eligibility(
    @Param("id", new ParseUUIDPipe({ version: "4" })) id: string,
  ) {
    return this.identity.eligibility(id);
  }

  @Put(":id/state")
  setState(
    @Param("id", new ParseUUIDPipe({ version: "4" })) id: string,
    @Body() input: AccountStateDto,
    @Headers("x-minka-state-token") provided?: string,
  ) {
    const expected = process.env.IDENTITY_STATE_TOKEN?.trim();
    const actual = Buffer.from(provided ?? "");
    const secret = Buffer.from(expected ?? "");
    if (
      !expected ||
      actual.length !== secret.length ||
      !timingSafeEqual(actual, secret)
    ) {
      throw new UnauthorizedException(
        "La operación requiere autorización de gestión de cuentas.",
      );
    }
    return this.identity.setState(id, input.estado);
  }

  @Post("google/login") async login(@Body() input: InternalLoginDto) {
    await this.identity.login(input, input.cuenta_preexistente);
    return this.identity.accountByGoogleSubject(input.sub);
  }

  @Get("google/:subject") account(
    @Param("subject") subject: string,
    @Query("includeInactive") includeInactive?: string,
  ) {
    return this.identity.accountByGoogleSubject(
      subject,
      includeInactive === "true",
    );
  }

  @Patch("google/:subject/profile/:id") async complete(
    @Param("subject") subject: string,
    @Param("id", new ParseUUIDPipe({ version: "4" })) id: string,
    @Body() input: CompleteProfileDto,
  ) {
    const account = await this.identity.byGoogleSubject(subject);
    if (account.id_usuario !== id) {
      throw new ConflictException(
        "El UUID no coincide con la cuenta de Identidad.",
      );
    }
    await this.identity.complete(account.id_usuario, input);
    return this.identity.accountByGoogleSubject(subject);
  }
}
