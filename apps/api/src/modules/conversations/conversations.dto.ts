import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class CreateConversationDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(160)
  title?: string;
}

export class SendMessageDto {
  @ApiProperty()
  @IsString()
  @MinLength(3)
  @MaxLength(4000)
  content!: string;
}

export class CreateReportDto {
  @ApiProperty()
  @IsString()
  executionId!: string;

  @ApiProperty({ enum: ['XLSX', 'PDF'] })
  @IsString()
  format!: 'XLSX' | 'PDF';
}
