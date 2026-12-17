import { ArrayUnique, IsArray, IsIn, IsNotEmpty, IsNumber, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import type { HitoQrAsistencia } from '@minka/contracts';

export class ReportAttendanceExceptionDto {
  @IsUUID('4') id_usuario!: string;
  @IsIn(['entrada', 'salida']) hito!: HitoQrAsistencia;
  @IsString() @IsNotEmpty() @MaxLength(500) motivo!: string;
  @IsString() @IsNotEmpty() @MaxLength(120) testigo!: string;
  @IsString() @IsNotEmpty() @MaxLength(1200) evidencia!: string;
}

export class ResolveAttendanceExceptionDto {
  @IsIn(['aprobada', 'rechazada']) decision!: 'aprobada' | 'rechazada';
  @IsString() @IsNotEmpty() @MaxLength(500) motivo!: string;
}

export class IssueQrAttendanceDto {
  @IsIn(['entrada', 'salida']) hito!: HitoQrAsistencia;
}

export class ScanQrAttendanceDto {
  @IsString() @Matches(/^[A-Za-z0-9_-]{43}$/) token!: string;
  @IsNumber({ maxDecimalPlaces: 7 }) @Min(-90) @Max(90) latitud!: number;
  @IsNumber({ maxDecimalPlaces: 7 }) @Min(-180) @Max(180) longitud!: number;
  @IsNumber() @Min(0.1) @Max(5000) precision_m!: number;
}

export class FinalizationResultDto {
  @IsUUID('4') id_usuario!: string;
  @IsIn(['participacion_completa', 'asistencia_sin_actividad', 'inasistencia_confirmada'])
  resultado!: 'participacion_completa' | 'asistencia_sin_actividad' | 'inasistencia_confirmada';
}

export class FinalizeAttendanceDto {
  @IsString() @IsNotEmpty() @MaxLength(120) testigo!: string;
  @IsString() @IsNotEmpty() @MaxLength(1200) evidencia_grupal!: string;
  @IsArray() @ArrayUnique((result: FinalizationResultDto) => result.id_usuario)
  @ValidateNested({ each: true }) @Type(() => FinalizationResultDto)
  resultados!: FinalizationResultDto[];
}
