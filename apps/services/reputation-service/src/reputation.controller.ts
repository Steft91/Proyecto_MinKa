import { Body, Controller, Get, Param, Post, UseGuards } from "@nestjs/common";
import { IsIn, IsInt, IsString, IsUUID, MaxLength } from "class-validator";
import { InternalRequestGuard } from "./internal-request.guard.js";
import { ReputationService } from "./reputation.service.js";

class ApplyMovementDto {
  @IsUUID() id_usuario!: string;
  @IsString() @MaxLength(180) evento_clave!: string;
  @IsIn(["participacion", "asistencia_sin_actividad", "cancelacion_tardia", "inasistencia", "correccion"]) tipo!: "participacion" | "asistencia_sin_actividad" | "cancelacion_tardia" | "inasistencia" | "correccion";
  @IsInt() puntos_delta!: number;
  @IsInt() estrellas_delta_tenths!: number;
}
class InitBalanceDto { @IsUUID() id_usuario!: string; }
class CorrectionDto extends ApplyMovementDto { @IsString() @MaxLength(500) motivo!: string; }

@Controller("reputation")
@UseGuards(InternalRequestGuard)
export class ReputationController {
  constructor(private readonly service: ReputationService) {}
  @Get(":userId") get(@Param("userId") userId: string) { return this.service.get(userId); }
  @Post("initialize") initialize(@Body() body: InitBalanceDto) { return this.service.initialize(body.id_usuario); }
  @Post("movements") apply(@Body() body: ApplyMovementDto) { return this.service.apply(body); }
  @Post("corrections") correct(@Body() body: CorrectionDto) { return this.service.apply({ ...body, tipo: "correccion" }); }
}
