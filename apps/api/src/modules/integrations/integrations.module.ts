import { Module } from '@nestjs/common';
import { OpenApiService } from '../openapi/openapi.service';
import { PdfImportService } from '../pdf-import/pdf-import.service';
import { OrganizationsModule } from '../organizations/organizations.module';
import { IntegrationsController } from './integrations.controller';
import { IntegrationsService } from './integrations.service';

@Module({
  imports: [OrganizationsModule],
  controllers: [IntegrationsController],
  providers: [IntegrationsService, OpenApiService, PdfImportService],
  exports: [IntegrationsService],
})
export class IntegrationsModule {}
