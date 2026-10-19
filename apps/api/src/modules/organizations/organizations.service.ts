import { Injectable } from '@nestjs/common';
import {
  IntegrationStatus,
  InvitationStatus,
  MemberStatus,
  OnboardingStatus,
  OrganizationRole,
  OrganizationStatus,
} from '@prisma/client';
import { createHash, randomBytes } from 'crypto';
import { PERMISSIONS } from '@zerqalia/shared';
import { AppConfigService } from '../../common/config/app-config.service';
import { AppError } from '../../common/errors/app-error';
import { RequestAuth } from '../../common/auth/current-user';
import { requireOrg } from '../../common/auth/org-scope.util';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { isValidTimezone } from '../auth/register.util';
import { InviteMemberDto, UpdateMemberDto, UpdateOnboardingDto, UpdateOrganizationDto } from './organizations.dto';

@Injectable()
export class OrganizationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly config: AppConfigService,
  ) {}

  async list(auth: RequestAuth) {
    const ids = auth.memberships.map((m) => m.organizationId);
    const orgs = await this.prisma.organization.findMany({
      where: { id: { in: ids } },
      orderBy: { name: 'asc' },
    });
    return orgs.map((org) => {
      const membership = auth.memberships.find((m) => m.organizationId === org.id)!;
      return { ...org, role: membership.role };
    });
  }

  async get(auth: RequestAuth, organizationId: string) {
    requireOrg(auth, organizationId);
    const org = await this.prisma.organization.findUnique({ where: { id: organizationId } });
    if (!org) throw AppError.notFound();
    return org;
  }

  async update(auth: RequestAuth, organizationId: string, dto: UpdateOrganizationDto) {
    const membership = requireOrg(auth, organizationId);
    if (!membership.permissions.includes(PERMISSIONS.ORG_UPDATE)) throw AppError.forbidden();
    if (dto.timezone && !isValidTimezone(dto.timezone)) {
      throw AppError.validation('La zona horaria no es válida');
    }
    const org = await this.prisma.organization.update({
      where: { id: organizationId },
      data: {
        name: dto.name?.trim(),
        legalName: dto.legalName?.trim(),
        taxId: dto.taxId?.trim().toUpperCase(),
        countryCode: dto.countryCode?.trim().toUpperCase(),
        timezone: dto.timezone?.trim(),
        industry: dto.industry?.trim(),
      },
    });
    await this.audit.record({
      organizationId,
      userId: auth.user.id,
      action: 'organization.update',
      resourceType: 'organization',
      resourceId: organizationId,
    });
    return org;
  }

  async getOnboarding(auth: RequestAuth, organizationId: string) {
    requireOrg(auth, organizationId);
    return this.buildOnboarding(organizationId);
  }

  async updateOnboarding(auth: RequestAuth, organizationId: string, dto: UpdateOnboardingDto) {
    const membership = requireOrg(auth, organizationId);
    if (!membership.permissions.includes(PERMISSIONS.ORG_UPDATE)) throw AppError.forbidden();
    if (dto.action !== 'skip_integration') {
      throw AppError.forbidden('No puedes asignar un estado de onboarding privilegiado');
    }

    const current = await this.prisma.organization.findUnique({ where: { id: organizationId } });
    if (!current) throw AppError.notFound();
    if (current.onboardingStatus !== OnboardingStatus.COMPLETED) {
      await this.prisma.organization.update({
        where: { id: organizationId },
        data: {
          onboardingStatus: OnboardingStatus.COMPLETED,
          status: OrganizationStatus.ACTIVE,
        },
      });
      await this.audit.record({
        organizationId,
        userId: auth.user.id,
        action: 'onboarding.skip_integration',
        resourceType: 'organization',
        resourceId: organizationId,
      });
    }
    return this.buildOnboarding(organizationId);
  }

  async completeOnboardingIfPending(organizationId: string, userId?: string): Promise<void> {
    const org = await this.prisma.organization.findUnique({ where: { id: organizationId } });
    if (!org || org.onboardingStatus === OnboardingStatus.COMPLETED) return;
    await this.prisma.organization.update({
      where: { id: organizationId },
      data: {
        onboardingStatus: OnboardingStatus.COMPLETED,
        status: OrganizationStatus.ACTIVE,
      },
    });
    await this.audit.record({
      organizationId,
      userId: userId ?? null,
      action: 'onboarding.complete',
      resourceType: 'organization',
      resourceId: organizationId,
      metadata: { reason: 'integration_tested' },
    });
  }

  private async buildOnboarding(organizationId: string) {
    const org = await this.prisma.organization.findUnique({ where: { id: organizationId } });
    if (!org) throw AppError.notFound();
    const owners = await this.prisma.organizationMember.count({
      where: { organizationId, role: OrganizationRole.OWNER, status: MemberStatus.ACTIVE },
    });
    const connected = await this.prisma.integration.count({
      where: { organizationId, status: IntegrationStatus.ACTIVE },
    });
    const companyCreated = Boolean(org.name);
    const adminCreated = owners > 0;
    const integrationConnected = connected > 0;
    const completed = org.onboardingStatus === OnboardingStatus.COMPLETED;
    return {
      organizationId: org.id,
      organizationStatus: org.status,
      onboardingStatus: org.onboardingStatus,
      steps: {
        company: companyCreated,
        admin: adminCreated,
        integration: integrationConnected,
        completed,
      },
      canSkipIntegration: !completed,
      requiredComplete: companyCreated && adminCreated,
    };
  }

  async listMembers(auth: RequestAuth, organizationId: string) {
    requireOrg(auth, organizationId);
    return this.prisma.organizationMember.findMany({
      where: { organizationId, status: MemberStatus.ACTIVE },
      include: { user: { select: { id: true, email: true, name: true } } },
      orderBy: { createdAt: 'asc' },
    });
  }

  async invite(auth: RequestAuth, organizationId: string, dto: InviteMemberDto) {
    const membership = requireOrg(auth, organizationId);
    if (!membership.permissions.includes(PERMISSIONS.MEMBERS_INVITE)) throw AppError.forbidden();
    if (dto.role === OrganizationRole.OWNER && membership.role !== OrganizationRole.OWNER) {
      throw AppError.forbidden('Solo un propietario puede asignar el rol OWNER');
    }

    const email = dto.email.toLowerCase().trim();
    const existingUser = await this.prisma.user.findUnique({ where: { email } });
    if (existingUser) {
      const already = await this.prisma.organizationMember.findUnique({
        where: { organizationId_userId: { organizationId, userId: existingUser.id } },
      });
      if (already?.status === MemberStatus.ACTIVE) {
        throw AppError.conflict('El usuario ya es miembro');
      }
    }

    const token = randomBytes(24).toString('hex');
    const invitation = await this.prisma.invitation.create({
      data: {
        organizationId,
        email,
        role: dto.role,
        tokenHash: createHash('sha256').update(token).digest('hex'),
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        invitedById: auth.user.id,
      },
    });
    await this.audit.record({
      organizationId,
      userId: auth.user.id,
      action: 'members.invite',
      resourceType: 'invitation',
      resourceId: invitation.id,
      metadata: { email, role: dto.role },
    });

    return {
      id: invitation.id,
      email,
      role: dto.role,
      expiresAt: invitation.expiresAt,
      inviteToken: this.config.env.EXPOSE_INVITE_TOKENS ? token : undefined,
    };
  }

  async updateMember(
    auth: RequestAuth,
    organizationId: string,
    memberId: string,
    dto: UpdateMemberDto,
  ) {
    const actor = requireOrg(auth, organizationId);
    if (!actor.permissions.includes(PERMISSIONS.MEMBERS_UPDATE)) throw AppError.forbidden();

    const member = await this.prisma.organizationMember.findFirst({
      where: { id: memberId, organizationId },
    });
    if (!member) throw AppError.notFound();

    if (dto.role && dto.role !== member.role) {
      if (dto.role === OrganizationRole.OWNER && actor.role !== OrganizationRole.OWNER) {
        throw AppError.forbidden('Solo un propietario puede otorgar OWNER');
      }
      if (member.role === OrganizationRole.OWNER) {
        const owners = await this.prisma.organizationMember.count({
          where: { organizationId, role: OrganizationRole.OWNER, status: MemberStatus.ACTIVE },
        });
        if (owners <= 1) {
          throw new AppError('LAST_OWNER', 'La organización debe conservar al menos un propietario', 409);
        }
      }
      await this.prisma.organizationMember.update({
        where: { id: member.id },
        data: { role: dto.role },
      });
      await this.audit.record({
        organizationId,
        userId: auth.user.id,
        action: 'members.role_change',
        resourceType: 'organization_member',
        resourceId: member.id,
        metadata: { from: member.role, to: dto.role },
      });
    }

    return this.prisma.organizationMember.findUnique({
      where: { id: member.id },
      include: { user: { select: { id: true, email: true, name: true } } },
    });
  }
}
