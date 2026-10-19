import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AuthMethod, EnvironmentName, IntegrationKind } from '@prisma/client';
import {
  IsArray,
  IsEnum,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class CreateIntegrationDto {
  @ApiProperty()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiPropertyOptional({ enum: IntegrationKind })
  @IsOptional()
  @IsEnum(IntegrationKind)
  kind?: IntegrationKind;

  @ApiProperty()
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  baseUrl!: string;

  @ApiProperty({ enum: AuthMethod })
  @IsEnum(AuthMethod)
  authMethod!: AuthMethod;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  authHeaderName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  apiKey?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  bearerToken?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  username?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  password?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  allowedHeaders?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(500)
  @Max(60_000)
  timeoutMs?: number;

  @ApiPropertyOptional({ enum: EnvironmentName })
  @IsOptional()
  @IsEnum(EnvironmentName)
  environment?: EnvironmentName;
}

export class UpdateIntegrationDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  baseUrl?: string;

  @ApiPropertyOptional({ enum: AuthMethod })
  @IsOptional()
  @IsEnum(AuthMethod)
  authMethod?: AuthMethod;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  authHeaderName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  apiKey?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  bearerToken?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  username?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  password?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(500)
  @Max(60_000)
  timeoutMs?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  status?: 'ACTIVE' | 'DISABLED' | 'DRAFT';
}

export class ImportOpenApiDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2_000_000)
  spec?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  specJson?: Record<string, unknown>;
}

export class TestConnectionDto {
  @ApiPropertyOptional({
    description: 'Ruta GET relativa a la baseUrl para el probe (ej. /health o /ventas). Por defecto: primera operación GET o /.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  path?: string;
}
