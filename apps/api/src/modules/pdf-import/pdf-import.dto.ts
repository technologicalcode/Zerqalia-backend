import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsObject, IsOptional } from 'class-validator';

export class ConfirmPdfImportDto {
  @ApiProperty({ description: 'Previsualización revisada por el administrador (version 1)' })
  @IsObject()
  preview!: Record<string, unknown>;

  @ApiPropertyOptional({ enum: ['bulk', 'single'], default: 'bulk' })
  @IsOptional()
  @IsIn(['bulk', 'single'])
  mode?: 'bulk' | 'single';
}
