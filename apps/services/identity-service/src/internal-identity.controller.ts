import {
  Body,
  BadRequestException,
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
  ReputationProjectionDto,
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

  @Get(":id/state-at")
  stateAt(@Param("id", new ParseUUIDPipe({ version: "4" })) id: string, @Query("at") timestamp: string) {
    const at = new Date(timestamp);
    if (!Number.isFinite(at.getTime()) || at > new Date()) throw new BadRequestException("Fecha de consulta inválida.");
    return this.identity.stateAt(id, at);
  }

  @Put(":id/reputation")
  projectReputation(
    @Param("id", new ParseUUIDPipe({ version: "4" })) id: string,
    @Body() input: ReputationProjectionDto,
    @Headers("x-minka-reputation-token") provided?: string,
  ) {
    const expected = Buffer.from(process.env.REPUTATION_SERVICE_TOKEN?.trim() ?? "");
    const actual = Buffer.from(provided ?? "");
    if (!expected.length || actual.length !== expected.length || !timingSafeEqual(expected, actual)) {
      throw new UnauthorizedException("Se requiere autorización de Reputación.");
    }
    return this.identity.projectReputation(id, input);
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
