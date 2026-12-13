import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AuthBodyFormat } from '@prisma/client';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class CreateAuthRouteDto {
  @ApiProperty({ example: 'Login de la API' })
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @ApiPropertyOptional({ enum: ['POST', 'GET'], default: 'POST' })
  @IsOptional()
  @IsIn(['POST', 'GET'])
  httpMethod?: 'POST' | 'GET';

  @ApiProperty({ example: '/auth/login', description: 'Ruta relativa a la URL base de la fuente.' })
  @IsString()
  @MinLength(1)
  @MaxLength(300)
  path!: string;

  @ApiPropertyOptional({ enum: AuthBodyFormat, default: 'JSON' })
  @IsOptional()
  @IsEnum(AuthBodyFormat)
  bodyFormat?: AuthBodyFormat;

  @ApiPropertyOptional({ description: 'Campos fijos y no secretos del cuerpo, p. ej. { "grant_type": "password" }.' })
  @IsOptional()
  @IsObject()
  staticFields?: Record<string, unknown>;

  @ApiPropertyOptional({
    description: 'Credenciales del login, p. ej. { "username": "...", "password": "..." }. Se guardan cifradas y nunca se devuelven.',
  })
  @IsOptional()
  @IsObject()
  credentials?: Record<string, unknown>;

  @ApiProperty({ example: 'data.access_token', description: 'Dónde viene el token dentro de la respuesta.' })
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  tokenPath!: string;

  @ApiPropertyOptional({ example: 'data.expires_in', description: 'Dónde vienen los segundos de vigencia (opcional).' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  expiresInPath?: string;

  @ApiPropertyOptional({ description: 'Vigencia por defecto del token si la respuesta no la indica.', default: 300 })
  @IsOptional()
  @IsInt()
  @Min(30)
  @Max(86_400)
  ttlSeconds?: number;

  @ApiPropertyOptional({ default: 'Authorization' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  tokenHeader?: string;

  @ApiPropertyOptional({ default: 'Bearer ', description: 'Texto antepuesto al token en la cabecera.' })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  tokenPrefix?: string;
}

export class UpdateAuthRouteDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @ApiPropertyOptional({ enum: ['POST', 'GET'] })
  @IsOptional()
  @IsIn(['POST', 'GET'])
  httpMethod?: 'POST' | 'GET';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  path?: string;

  @ApiPropertyOptional({ enum: AuthBodyFormat })
  @IsOptional()
  @IsEnum(AuthBodyFormat)
  bodyFormat?: AuthBodyFormat;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  staticFields?: Record<string, unknown>;

  @ApiPropertyOptional({ description: 'Se combinan con las guardadas: solo cambian las claves enviadas.' })
  @IsOptional()
  @IsObject()
  credentials?: Record<string, unknown>;

  @ApiPropertyOptional({ type: [String], description: 'Nombres de credenciales a eliminar.' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  removeCredentials?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  tokenPath?: string;

  @ApiPropertyOptional({ description: 'Cadena vacía para quitarla.' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  expiresInPath?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(30)
  @Max(86_400)
  ttlSeconds?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(60)
  tokenHeader?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(30)
  tokenPrefix?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}
