import { Module } from '@nestjs/common';
import { AuthRoutesModule } from '../auth-routes/auth-routes.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { ExecutionService } from './execution.service';
import { ConversationsController } from '../conversations/conversations.controller';
import { ConversationsService } from '../conversations/conversations.service';
import { ReportingController } from '../reporting/reporting.controller';
import { ReportingService } from '../reporting/reporting.service';

@Module({
  imports: [IntegrationsModule, AuthRoutesModule],
  controllers: [ConversationsController, ReportingController],
  providers: [ExecutionService, ConversationsService, ReportingService],
  exports: [ExecutionService, ReportingService],
})
export class ExecutionModule {}
