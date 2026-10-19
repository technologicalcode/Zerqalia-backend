import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS } from '@zerqalia/shared';
import { AuthContext, RequirePermissions } from '../../common/auth/decorators';
import { RequestAuth } from '../../common/auth/current-user';
import { UsageService } from './usage.service';

@ApiTags('usage')
@ApiBearerAuth()
@Controller()
export class UsageController {
  constructor(private readonly usage: UsageService) {}

  @Get('organizations/:organizationId/usage')
  @RequirePermissions(PERMISSIONS.USAGE_READ)
  snapshot(
    @AuthContext() auth: RequestAuth,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
  ) {
    return this.usage.snapshot(auth, organizationId);
  }

  @Get('organizations/:organizationId/usage/history')
  @RequirePermissions(PERMISSIONS.USAGE_READ)
  history(
    @AuthContext() auth: RequestAuth,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
  ) {
    return this.usage.history(auth, organizationId);
  }

  @Get('organizations/:organizationId/plan')
  @RequirePermissions(PERMISSIONS.PLAN_READ)
  plan(
    @AuthContext() auth: RequestAuth,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
  ) {
    return this.usage.getPlan(auth, organizationId);
  }
}
