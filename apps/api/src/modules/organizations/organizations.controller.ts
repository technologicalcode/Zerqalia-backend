import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS } from '@zerqalia/shared';
import { AuthContext, RequirePermissions } from '../../common/auth/decorators';
import { RequestAuth } from '../../common/auth/current-user';
import { InviteMemberDto, UpdateMemberDto, UpdateOnboardingDto, UpdateOrganizationDto } from './organizations.dto';
import { OrganizationsService } from './organizations.service';

@ApiTags('organizations')
@ApiBearerAuth()
@Controller()
export class OrganizationsController {
  constructor(private readonly orgs: OrganizationsService) {}

  @Get('organizations')
  list(@AuthContext() auth: RequestAuth) {
    return this.orgs.list(auth);
  }

  @Get('organizations/:organizationId')
  @RequirePermissions(PERMISSIONS.ORG_READ)
  get(@AuthContext() auth: RequestAuth, @Param('organizationId', ParseUUIDPipe) organizationId: string) {
    return this.orgs.get(auth, organizationId);
  }

  @Patch('organizations/:organizationId')
  @RequirePermissions(PERMISSIONS.ORG_UPDATE)
  update(
    @AuthContext() auth: RequestAuth,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Body() dto: UpdateOrganizationDto,
  ) {
    return this.orgs.update(auth, organizationId, dto);
  }

  @Get('organizations/:organizationId/onboarding')
  @RequirePermissions(PERMISSIONS.ORG_READ)
  getOnboarding(
    @AuthContext() auth: RequestAuth,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
  ) {
    return this.orgs.getOnboarding(auth, organizationId);
  }

  @Patch('organizations/:organizationId/onboarding')
  @RequirePermissions(PERMISSIONS.ORG_UPDATE)
  updateOnboarding(
    @AuthContext() auth: RequestAuth,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Body() dto: UpdateOnboardingDto,
  ) {
    return this.orgs.updateOnboarding(auth, organizationId, dto);
  }

  @Get('organizations/:organizationId/members')
  @RequirePermissions(PERMISSIONS.MEMBERS_READ)
  members(
    @AuthContext() auth: RequestAuth,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
  ) {
    return this.orgs.listMembers(auth, organizationId);
  }

  @Post('organizations/:organizationId/members')
  @RequirePermissions(PERMISSIONS.MEMBERS_INVITE)
  invite(
    @AuthContext() auth: RequestAuth,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Body() dto: InviteMemberDto,
  ) {
    return this.orgs.invite(auth, organizationId, dto);
  }

  @Patch('organizations/:organizationId/members/:memberId')
  @RequirePermissions(PERMISSIONS.MEMBERS_UPDATE)
  updateMember(
    @AuthContext() auth: RequestAuth,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Param('memberId', ParseUUIDPipe) memberId: string,
    @Body() dto: UpdateMemberDto,
  ) {
    return this.orgs.updateMember(auth, organizationId, memberId, dto);
  }
}
