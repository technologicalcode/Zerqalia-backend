import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { DataSensitivity, HttpMethod, OperationLifecycle } from '@prisma/client';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class CreateOperationDto {
  @ApiProperty()
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiProperty({ enum: [HttpMethod.GET, HttpMethod.POST], description: 'PUT, PATCH y DELETE nunca se admiten (principio de solo lectura).' })
  @IsIn([HttpMethod.GET, HttpMethod.POST])
  httpMethod!: HttpMethod;

  @ApiProperty({ example: '/atenciones' })
  @IsString()
  @MinLength(1)
  @MaxLength(300)
  path!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  argumentSchema?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(500)
  @Max(60_000)
  timeoutMs?: number;

  @ApiPropertyOptional({ description: 'Ruta de autenticación a usar para obtener el token (opcional).' })
  @IsOptional()
  @IsUUID()
  authRouteId?: string;

  @ApiPropertyOptional({ description: 'Obligatorio en true si httpMethod es POST: confirma que el administrador declaró este endpoint como de solo consulta.' })
  @IsOptional()
  @IsBoolean()
  readOnlyDeclared?: boolean;
}

export class UpdateOperationDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ enum: OperationLifecycle })
  @IsOptional()
  @IsEnum(OperationLifecycle)
  lifecycle?: OperationLifecycle;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  argumentSchema?: Record<string, unknown>;

  @ApiPropertyOptional({ enum: DataSensitivity })
  @IsOptional()
  @IsEnum(DataSensitivity)
  sensitivity?: DataSensitivity;

  @ApiPropertyOptional({ description: 'Ruta de autenticación a usar para obtener el token (cadena vacía para quitarla).' })
  @IsOptional()
  @IsString()
  authRouteId?: string;

  @ApiPropertyOptional({ description: 'Confirma que este endpoint, aunque no sea GET, es de solo consulta.' })
  @IsOptional()
  @IsBoolean()
  readOnlyDeclared?: boolean;
}

export class CreateContextDto {
  @ApiProperty()
  @IsString()
  @MinLength(3)
  purpose!: string;

  @ApiProperty()
  @IsString()
  @MinLength(10)
  functionalDescription!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  sourceSystem?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  businessRules?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  fieldDefinitions?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  examples?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  restrictions?: string;

  @ApiPropertyOptional({ enum: DataSensitivity })
  @IsOptional()
  @IsEnum(DataSensitivity)
  sensitivity?: DataSensitivity;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  authorizedRoles?: string[];
}
