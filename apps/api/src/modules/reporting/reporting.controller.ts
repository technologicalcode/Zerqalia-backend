import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ReportFormat } from '@prisma/client';
import { Response } from 'express';
import { PERMISSIONS } from '@zerqalia/shared';
import { AuthContext, RequirePermissions } from '../../common/auth/decorators';
import { RequestAuth } from '../../common/auth/current-user';
import { CreateReportDto } from '../conversations/conversations.dto';
import { ReportingService } from './reporting.service';

@ApiTags('reports')
@ApiBearerAuth()
@Controller()
export class ReportingController {
  constructor(private readonly reports: ReportingService) {}

  @Post('reports')
  create(@AuthContext() auth: RequestAuth, @Body() dto: CreateReportDto) {
    return this.reports.create(auth, dto.executionId, dto.format as ReportFormat);
  }

  @Get('organizations/:organizationId/reports')
  @RequirePermissions(PERMISSIONS.REPORTS_READ)
  list(
    @AuthContext() auth: RequestAuth,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
  ) {
    return this.reports.list(auth, organizationId);
  }

  @Get('reports/:reportId')
  get(@AuthContext() auth: RequestAuth, @Param('reportId', ParseUUIDPipe) reportId: string) {
    return this.reports.get(auth, reportId);
  }

  @Get('reports/:reportId/download')
  async download(
    @AuthContext() auth: RequestAuth,
    @Param('reportId', ParseUUIDPipe) reportId: string,
    @Res() res: Response,
  ) {
    const file = await this.reports.download(auth, reportId);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    file.stream.pipe(res);
  }
}
