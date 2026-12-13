import { Module } from '@nestjs/common';
import { OrganizationsModule } from '../organizations/organizations.module';
import { AuthRoutesController } from './auth-routes.controller';
import { AuthRoutesService } from './auth-routes.service';
import { TokenService } from './token.service';

@Module({
  imports: [OrganizationsModule],
  controllers: [AuthRoutesController],
  providers: [AuthRoutesService, TokenService],
  exports: [AuthRoutesService, TokenService],
})
export class AuthRoutesModule {}
