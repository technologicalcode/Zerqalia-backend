import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS } from '@zerqalia/shared';
import { AuthContext, RequirePermissions } from '../../common/auth/decorators';
import { RequestAuth } from '../../common/auth/current-user';
import { CreateAuthRouteDto, UpdateAuthRouteDto } from './auth-routes.dto';
import { AuthRoutesService } from './auth-routes.service';

@ApiTags('auth-routes')
@ApiBearerAuth()
@Controller()
export class AuthRoutesController {
  constructor(private readonly authRoutes: AuthRoutesService) {}

  @Get('organizations/:organizationId/auth-routes')
  @RequirePermissions(PERMISSIONS.INTEGRATIONS_READ)
  list(
    @AuthContext() auth: RequestAuth,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Query('integrationId') integrationId?: string,
  ) {
    return this.authRoutes.list(auth, organizationId, integrationId);
  }

  @Post('integrations/:integrationId/auth-routes')
  create(
    @AuthContext() auth: RequestAuth,
    @Param('integrationId', ParseUUIDPipe) integrationId: string,
    @Body() dto: CreateAuthRouteDto,
  ) {
    return this.authRoutes.create(auth, integrationId, dto);
  }

  @Patch('auth-routes/:authRouteId')
  update(
    @AuthContext() auth: RequestAuth,
    @Param('authRouteId', ParseUUIDPipe) authRouteId: string,
    @Body() dto: UpdateAuthRouteDto,
  ) {
    return this.authRoutes.update(auth, authRouteId, dto);
  }

  @Post('auth-routes/:authRouteId/test')
  test(@AuthContext() auth: RequestAuth, @Param('authRouteId', ParseUUIDPipe) authRouteId: string) {
    return this.authRoutes.test(auth, authRouteId);
  }

  @Delete('auth-routes/:authRouteId')
  remove(@AuthContext() auth: RequestAuth, @Param('authRouteId', ParseUUIDPipe) authRouteId: string) {
    return this.authRoutes.remove(auth, authRouteId);
  }
}
