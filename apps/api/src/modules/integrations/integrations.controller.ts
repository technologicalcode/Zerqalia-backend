import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { memoryStorage } from 'multer';
import { PERMISSIONS } from '@zerqalia/shared';
import { AuthContext, RequirePermissions } from '../../common/auth/decorators';
import { RequestAuth } from '../../common/auth/current-user';
import {
  CreateIntegrationDto,
  ImportOpenApiDto,
  TestConnectionDto,
  UpdateIntegrationDto,
} from './integrations.dto';
import { IntegrationsService } from './integrations.service';
import { OpenApiService } from '../openapi/openapi.service';
import { ConfirmPdfImportDto } from '../pdf-import/pdf-import.dto';
import { PdfImportMode, PdfImportService } from '../pdf-import/pdf-import.service';

@ApiTags('integrations')
@ApiBearerAuth()
@Controller()
export class IntegrationsController {
  constructor(
    private readonly integrations: IntegrationsService,
    private readonly openapi: OpenApiService,
    private readonly pdfImport: PdfImportService,
  ) {}

  @Get('organizations/:organizationId/integrations')
  @RequirePermissions(PERMISSIONS.INTEGRATIONS_READ)
  list(
    @AuthContext() auth: RequestAuth,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
  ) {
    return this.integrations.list(auth, organizationId);
  }

  @Post('organizations/:organizationId/integrations')
  @RequirePermissions(PERMISSIONS.INTEGRATIONS_WRITE)
  create(
    @AuthContext() auth: RequestAuth,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Body() dto: CreateIntegrationDto,
  ) {
    return this.integrations.create(auth, organizationId, dto);
  }

  @Post('organizations/:organizationId/integrations/demo/bootstrap')
  @RequirePermissions(PERMISSIONS.INTEGRATIONS_WRITE)
  bootstrapDemo(
    @AuthContext() auth: RequestAuth,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
  ) {
    return this.integrations.bootstrapDemo(auth, organizationId);
  }

  @Get('integrations/:integrationId')
  get(@AuthContext() auth: RequestAuth, @Param('integrationId', ParseUUIDPipe) integrationId: string) {
    return this.integrations.getById(auth, integrationId);
  }

  @Patch('integrations/:integrationId')
  update(
    @AuthContext() auth: RequestAuth,
    @Param('integrationId', ParseUUIDPipe) integrationId: string,
    @Body() dto: UpdateIntegrationDto,
  ) {
    return this.integrations.update(auth, integrationId, dto);
  }

  @Delete('integrations/:integrationId')
  remove(
    @AuthContext() auth: RequestAuth,
    @Param('integrationId', ParseUUIDPipe) integrationId: string,
  ) {
    return this.integrations.remove(auth, integrationId);
  }

  @Post('integrations/:integrationId/test')
  test(
    @AuthContext() auth: RequestAuth,
    @Param('integrationId', ParseUUIDPipe) integrationId: string,
    @Body() dto?: TestConnectionDto,
  ) {
    return this.integrations.testConnection(auth, integrationId, dto ?? {});
  }

  @Post('integrations/:integrationId/openapi/import')
  importOpenApi(
    @AuthContext() auth: RequestAuth,
    @Param('integrationId', ParseUUIDPipe) integrationId: string,
    @Body() dto: ImportOpenApiDto,
  ) {
    return this.openapi.import(auth, integrationId, dto);
  }

  @Post('organizations/:organizationId/integrations/pdf/preview')
  @RequirePermissions(PERMISSIONS.INTEGRATIONS_WRITE)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: { type: 'string', format: 'binary' },
        mode: { type: 'string', enum: ['bulk', 'single'] },
      },
      required: ['file'],
    },
  })
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 5 * 1024 * 1024, files: 1 },
    }),
  )
  previewOrgPdf(
    @AuthContext() auth: RequestAuth,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @UploadedFile() file: Express.Multer.File,
    @Query('mode') mode?: string,
  ) {
    return this.pdfImport.previewForOrganization(
      auth,
      organizationId,
      file,
      normalizePdfMode(mode),
    );
  }

  @Post('organizations/:organizationId/integrations/pdf/confirm')
  @RequirePermissions(PERMISSIONS.INTEGRATIONS_WRITE)
  confirmOrgPdf(
    @AuthContext() auth: RequestAuth,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Body() dto: ConfirmPdfImportDto,
  ) {
    return this.pdfImport.confirmForOrganization(
      auth,
      organizationId,
      dto.preview,
      normalizePdfMode(dto.mode),
    );
  }

  @Post('integrations/:integrationId/pdf/preview')
  @RequirePermissions(PERMISSIONS.INTEGRATIONS_WRITE)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: { type: 'string', format: 'binary' },
        mode: { type: 'string', enum: ['bulk', 'single'] },
      },
      required: ['file'],
    },
  })
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 5 * 1024 * 1024, files: 1 },
    }),
  )
  previewPdf(
    @AuthContext() auth: RequestAuth,
    @Param('integrationId', ParseUUIDPipe) integrationId: string,
    @UploadedFile() file: Express.Multer.File,
    @Query('mode') mode?: string,
  ) {
    return this.pdfImport.previewForIntegration(
      auth,
      integrationId,
      file,
      normalizePdfMode(mode),
    );
  }

  @Post('integrations/:integrationId/pdf/confirm')
  @RequirePermissions(PERMISSIONS.INTEGRATIONS_WRITE)
  confirmPdf(
    @AuthContext() auth: RequestAuth,
    @Param('integrationId', ParseUUIDPipe) integrationId: string,
    @Body() dto: ConfirmPdfImportDto,
  ) {
    return this.pdfImport.confirm(auth, integrationId, dto.preview, normalizePdfMode(dto.mode));
  }
}

function normalizePdfMode(mode?: string): PdfImportMode {
  return mode === 'single' ? 'single' : 'bulk';
}
