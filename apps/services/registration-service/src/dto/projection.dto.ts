import { BadRequestException } from "@nestjs/common";
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsDateString,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsUUID,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
  isUUID,
} from "class-validator";

import { Type } from "class-transformer";

class ActivityCancellationProjectionDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  motivo!: string;

  @IsDateString({ strict: true })
  ocurrida_en!: string;
}

export class ActivityCapacityQueryDto {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(100)
  @IsUUID("4", { each: true })
  actividades!: string[];
}

export class ActivityCapacityProjectionDto {
  @IsString()
  @MaxLength(180)
  titulo!: string;

  @IsDateString()
  inicio!: string;

  @IsInt()
  @Min(1)
  @Max(2147483647)
  cupo_maximo!: number;

  @IsBoolean()
  publicada!: boolean;

  @IsInt()
  @Min(1)
  version!: number;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => ActivityCancellationProjectionDto)
  cancelacion?: ActivityCancellationProjectionDto;
}

export class UserEligibilityProjectionDto {
  @IsOptional()
  @IsDateString({ strict: true })
  estado_desde?: string;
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
