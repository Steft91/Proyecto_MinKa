import { BadRequestException } from "@nestjs/common";
import {
  IsBoolean,
  IsDateString,
  IsInt,
  IsString,
  Max,
  MaxLength,
  Min,
  isUUID,
} from "class-validator";

export class ActivityCapacityProjectionDto {
  @IsString()
  @MaxLength(180)
  titulo!: string;

  @IsDateString()
  inicio!: string;

  @IsInt()
  @Min(1)
  @Max(10000)
  cupo_maximo!: number;

  @IsBoolean()
  publicada!: boolean;

  @IsInt()
  @Min(1)
  version!: number;
}

export class UserEligibilityProjectionDto {
  @IsBoolean()
  cuenta_activa!: boolean;

  @IsBoolean()
  perfil_completo!: boolean;

  @IsBoolean()
  mayor_edad!: boolean;

  @IsInt()
  @Min(1)
  version!: number;
}

export function assertUuid(value: string, name: string): void {
  if (!isUUID(value, "4")) {
    throw new BadRequestException(`${name} debe ser un UUID v4.`);
  }
}
