import { Type } from "class-transformer";
import { IsInt, IsNumber, Max, Min } from "class-validator";
import {
  Equals,
  IsBoolean,
  IsDateString,
  IsDefined,
  IsEmail,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
} from "class-validator";
import type {
  CuentaPreexistente,
  EstadoUsuario,
  PerfilIdentidad,
} from "@minka/contracts";
export class GoogleAuthDto {
  @IsString() @IsNotEmpty() idToken!: string;
}
export class CompleteProfileDto {
  @IsString() @IsNotEmpty() @MaxLength(120) nombres!: string;
  @IsString() @IsNotEmpty() @MaxLength(120) apellidos!: string;
  @IsDateString() fecha_nacimiento!: string;
  @IsString() @IsNotEmpty() @MaxLength(120) sector_residencia!: string;
}

export class AccountStateDto {
  @IsIn(["activo", "suspendido"])
  estado!: EstadoUsuario;
}

export class ReputationProjectionDto {
  @IsInt() @Min(0) puntos!: number;
  @IsNumber({ maxDecimalPlaces: 1 }) @Min(0) @Max(5) estrellas!: number;
  @IsInt() @Min(1) version!: number;
}

class LegacyProfileDto implements PerfilIdentidad {
  @IsOptional() @IsString() @MaxLength(120) nombres!: string | null;
  @IsOptional() @IsString() @MaxLength(120) apellidos!: string | null;
  @IsOptional() @IsDateString() fecha_nacimiento!: string | null;
  @IsOptional() @IsString() @MaxLength(120) sector_residencia!: string | null;
}

class LegacyAccountDto implements CuentaPreexistente {
  @IsUUID("4") id_usuario!: string;
  @IsBoolean() perfil_completo!: boolean;
  @IsIn(["activo", "suspendido"]) estado!: EstadoUsuario;
  @IsDefined()
  @ValidateNested()
  @Type(() => LegacyProfileDto)
  perfil!: LegacyProfileDto;
}

export class InternalLoginDto {
  @IsString() @IsNotEmpty() @MaxLength(255) sub!: string;
  @IsEmail() @MaxLength(255) email!: string;
  @Equals(true) email_verified!: boolean;
  @IsOptional() @IsString() name?: string;
  @IsOptional() @IsString() given_name?: string;
  @IsOptional() @IsString() family_name?: string;
  @IsOptional()
  @ValidateNested()
  @Type(() => LegacyAccountDto)
  cuenta_preexistente?: LegacyAccountDto;
}
