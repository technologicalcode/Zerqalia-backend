import { Module } from '@nestjs/common';
import { SourcesAuthenticationsService } from './sources-authentications.service';
import { SourcesController } from './sources.controller';

@Module({
  controllers: [SourcesController],
  providers: [SourcesAuthenticationsService],
  exports: [SourcesAuthenticationsService],
})
export class SourcesModule {}
