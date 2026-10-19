import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { DataSensitivity, HttpMethod, OperationLifecycle } from '@prisma/client';
import {
  IsBoolean,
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

  @ApiProperty({ enum: HttpMethod })
  @IsEnum(HttpMethod)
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
