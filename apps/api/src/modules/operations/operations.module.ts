import { Module } from '@nestjs/common';
import { AuthRoutesModule } from '../auth-routes/auth-routes.module';
import { OperationsController } from './operations.controller';
import { OperationsService } from './operations.service';

@Module({
  imports: [AuthRoutesModule],
  controllers: [OperationsController],
  providers: [OperationsService],
  exports: [OperationsService],
})
export class OperationsModule {}
