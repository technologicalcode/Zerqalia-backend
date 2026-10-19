import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import {
  InvitationStatus,
  MemberStatus,
  OnboardingStatus,
  OrganizationRole,
  OrganizationStatus,
  Prisma,
} from '@prisma/client';
import * as argon2 from 'argon2';
import { createHash, randomBytes } from 'crypto';
import { ErrorCodes } from '@zerqalia/shared';
import { AppConfigService } from '../../common/config/app-config.service';
import { AppError } from '../../common/errors/app-error';
import { PrismaService } from '../../common/prisma/prisma.service';
import { EncryptionService } from '../../common/crypto/encryption.service';
import { MailService } from '../../common/mail/mail.service';
import { AuditService } from '../audit/audit.service';
import { PlansService } from '../plans/plans.service';
import {
  AcceptInvitationDto,
  LoginDto,
  RegisterDto,
  ResendVerificationDto,
  VerifyEmailDto,
} from './auth.dto';
import { normalizeRegisterInput } from './register.util';

function slugify(name: string): string {
  const base = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);
  return `${base || 'org'}-${randomBytes(3).toString('hex')}`;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: AppConfigService,
    private readonly encryption: EncryptionService,
    private readonly audit: AuditService,
    private readonly plans: PlansService,
    private readonly mail: MailService,
  ) {}

  async register(dto: RegisterDto, ip?: string, idempotencyHeader?: string) {
    const input = normalizeRegisterInput(dto, this.config.env.PASSWORD_MIN_LENGTH);
    const idempotencyKey = idempotencyHeader?.trim() || input.idempotencyKey;
    const keyHash = idempotencyKey ? this.hashOpaque(idempotencyKey) : null;

    if (keyHash) {
      const replay = await this.prisma.registrationIdempotency.findUnique({ where: { keyHash } });
      if (replay && replay.expiresAt > new Date()) {
        if (replay.email !== input.email) {
          throw AppError.conflict('La clave de idempotencia ya fue usada');
        }
        const user = await this.prisma.user.findUnique({ where: { id: replay.userId } });
        const organization = await this.prisma.organization.findUnique({
          where: { id: replay.organizationId },
        });
        if (user && organization) {
          const tokens = await this.issueTokens(user.id, ip);
          return this.registrationPayload(user, organization, tokens);
        }
      }
    }

    const existing = await this.prisma.user.findUnique({ where: { email: input.email } });
    if (existing) throw AppError.conflict('El correo ya está registrado');

    const passwordHash = await argon2.hash(input.password, { type: argon2.argon2id });
    const planId = await this.plans.starterPlanId();
    const period = this.plans.currentPeriod();
    const termsVersion = this.config.env.TERMS_VERSION;
    const now = new Date();

    try {
      const result = await this.prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            email: input.email,
            name: input.name,
            passwordHash,
            termsAcceptedAt: now,
            termsVersion,
          },
        });
        const organization = await tx.organization.create({
          data: {
            name: input.organizationName,
            slug: slugify(input.organizationName),
            legalName: input.legalName,
            taxId: input.taxId,
            countryCode: input.countryCode,
            timezone: input.timezone,
            industry: input.industry,
            status: OrganizationStatus.ONBOARDING,
            onboardingStatus: OnboardingStatus.INTEGRATION_PENDING,
          },
        });
        await tx.organizationMember.create({
          data: {
            organizationId: organization.id,
            userId: user.id,
            role: OrganizationRole.OWNER,
            status: MemberStatus.ACTIVE,
          },
        });
        await tx.organizationSubscription.create({
          data: {
            organizationId: organization.id,
            planId,
            periodStart: period.start,
            periodEnd: period.end,
          },
        });
        if (keyHash) {
          await tx.registrationIdempotency.create({
            data: {
              keyHash,
              email: input.email,
              userId: user.id,
              organizationId: organization.id,
              expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
            },
          });
        }
        await this.audit.record(
          {
            organizationId: organization.id,
            userId: user.id,
            action: 'auth.register',
            resourceType: 'organization',
            resourceId: organization.id,
            metadata: {
              countryCode: input.countryCode,
              timezone: input.timezone,
              termsVersion,
              termsImplied: input.termsImplied,
              plan: 'starter',
            },
            ip,
          },
          tx,
        );
        await this.audit.record(
          {
            organizationId: organization.id,
            userId: user.id,
            action: 'terms.accept',
            resourceType: 'user',
            resourceId: user.id,
            metadata: { termsVersion, implied: input.termsImplied },
            ip,
          },
          tx,
        );
        return { user, organization };
      });

      const verificationToken = await this.issueEmailVerification(result.user.id, result.user.email);
      const tokens = await this.issueTokens(result.user.id, ip);
      return this.registrationPayload(result.user, result.organization, tokens, verificationToken);
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw AppError.conflict('El correo ya está registrado');
      }
      throw err;
    }
  }

  async login(dto: LoginDto, ip?: string, userAgent?: string) {
    const email = dto.email.toLowerCase().trim();
    const user = await this.prisma.user.findUnique({ where: { email } });
    const invalid = () => AppError.unauthorized('Correo o contraseña incorrectos');
    if (!user) {
      await argon2.hash('dummy-password-to-equalize-time', { type: argon2.argon2id });
      throw invalid();
    }
    const ok = await argon2.verify(user.passwordHash, dto.password);
    if (!ok) throw invalid();

    if (this.config.env.EMAIL_VERIFICATION_REQUIRED && !user.emailVerifiedAt) {
      throw new AppError(ErrorCodes.EMAIL_NOT_VERIFIED, 'Debes verificar tu correo para continuar', 403);
    }

    await this.audit.record({
      userId: user.id,
      action: 'auth.login',
      resourceType: 'user',
      resourceId: user.id,
      ip,
    });
    const tokens = await this.issueTokens(user.id, ip, userAgent);
    return { user: this.publicUser(user), ...tokens };
  }

  async refresh(refreshToken: string, ip?: string) {
    const tokenHash = this.encryption.hashToken(refreshToken);
    const stored = await this.prisma.refreshToken.findUnique({ where: { tokenHash } });
    if (!stored) throw AppError.unauthorized('Refresh token inválido');

    if (stored.revokedAt) {
      await this.prisma.refreshToken.updateMany({
        where: { userId: stored.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      throw AppError.unauthorized('Refresh token reutilizado; sesiones revocadas');
    }
    if (stored.expiresAt < new Date()) {
      throw AppError.unauthorized('Refresh token expirado');
    }

    const tokens = await this.issueTokens(stored.userId, ip);
    await this.prisma.refreshToken.update({
      where: { id: stored.id },
      data: { revokedAt: new Date(), replacedById: undefined },
    });
    return tokens;
  }

  async logout(refreshToken: string): Promise<void> {
    const tokenHash = this.encryption.hashToken(refreshToken);
    const stored = await this.prisma.refreshToken.findUnique({ where: { tokenHash } });
    await this.prisma.refreshToken.updateMany({
      where: { tokenHash, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (stored) {
      await this.audit.record({
        userId: stored.userId,
        action: 'auth.logout',
        resourceType: 'user',
        resourceId: stored.userId,
      });
    }
  }

  async me(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        memberships: {
          where: { status: MemberStatus.ACTIVE },
          include: { organization: true },
        },
      },
    });
    if (!user) throw AppError.unauthorized();
    return {
      user: this.publicUser(user),
      organizations: user.memberships.map((m) => ({
        id: m.organization.id,
        name: m.organization.name,
        slug: m.organization.slug,
        role: m.role,
        membershipId: m.id,
        status: m.organization.status,
        onboardingStatus: m.organization.onboardingStatus,
        countryCode: m.organization.countryCode,
        timezone: m.organization.timezone,
      })),
    };
  }

  async verifyEmail(dto: VerifyEmailDto, ip?: string) {
    const tokenHash = this.hashOpaque(dto.token.trim());
    const stored = await this.prisma.emailVerificationToken.findUnique({ where: { tokenHash } });
    const invalid = () => AppError.validation('El enlace de verificación no es válido');
    if (!stored || stored.usedAt) throw invalid();
    if (stored.expiresAt < new Date()) throw AppError.validation('El enlace de verificación ha caducado');

    await this.prisma.$transaction(async (tx) => {
      await tx.emailVerificationToken.update({
        where: { id: stored.id },
        data: { usedAt: new Date() },
      });
      await tx.emailVerificationToken.updateMany({
        where: { userId: stored.userId, usedAt: null, id: { not: stored.id } },
        data: { usedAt: new Date() },
      });
      await tx.user.update({
        where: { id: stored.userId },
        data: { emailVerifiedAt: new Date() },
      });
      await this.audit.record(
        {
          userId: stored.userId,
          action: 'auth.verify_email',
          resourceType: 'user',
          resourceId: stored.userId,
          ip,
        },
        tx,
      );
    });
    return { ok: true, emailVerified: true };
  }

  async resendVerification(dto: ResendVerificationDto): Promise<{ ok: true; verificationToken?: string }> {
    const email = dto.email.toLowerCase().trim();
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user || user.emailVerifiedAt) {
      return { ok: true };
    }
    const verificationToken = await this.issueEmailVerification(user.id, user.email);
    return {
      ok: true,
      ...(this.config.env.EXPOSE_VERIFICATION_TOKENS ? { verificationToken } : {}),
    };
  }

  async acceptInvitation(dto: AcceptInvitationDto, ip?: string) {
    const tokenHash = createHash('sha256').update(dto.token).digest('hex');
    const invitation = await this.prisma.invitation.findUnique({ where: { tokenHash } });
    if (!invitation || invitation.status !== InvitationStatus.PENDING) {
      throw AppError.notFound('Invitación no válida');
    }
    if (invitation.expiresAt < new Date()) {
      await this.prisma.invitation.update({
        where: { id: invitation.id },
        data: { status: InvitationStatus.EXPIRED },
      });
      throw AppError.validation('La invitación ha caducado');
    }

    const email = (dto.email ?? invitation.email).toLowerCase().trim();
    if (email !== invitation.email.toLowerCase()) {
      throw AppError.validation('El correo no coincide con la invitación');
    }

    const passwordHash = await argon2.hash(dto.password, { type: argon2.argon2id });
    const user = await this.prisma.$transaction(async (tx) => {
      const created = await tx.user.upsert({
        where: { email },
        update: { name: dto.name.trim() },
        create: { email, name: dto.name.trim(), passwordHash, emailVerifiedAt: new Date() },
      });
      if (created.passwordHash !== passwordHash && !(await argon2.verify(created.passwordHash, dto.password))) {
        await tx.user.update({ where: { id: created.id }, data: { passwordHash } });
      }
      await tx.organizationMember.upsert({
        where: { organizationId_userId: { organizationId: invitation.organizationId, userId: created.id } },
        update: { role: invitation.role, status: MemberStatus.ACTIVE },
        create: {
          organizationId: invitation.organizationId,
          userId: created.id,
          role: invitation.role,
          status: MemberStatus.ACTIVE,
        },
      });
      await tx.invitation.update({
        where: { id: invitation.id },
        data: { status: InvitationStatus.ACCEPTED, acceptedAt: new Date() },
      });
      return created;
    });

    await this.audit.record({
      organizationId: invitation.organizationId,
      userId: user.id,
      action: 'auth.accept_invitation',
      resourceType: 'invitation',
      resourceId: invitation.id,
      ip,
    });
    const tokens = await this.issueTokens(user.id, ip);
    return { user: this.publicUser(user), ...tokens };
  }

  private async issueEmailVerification(userId: string, email: string): Promise<string | undefined> {
    const token = randomBytes(32).toString('hex');
    const tokenHash = this.hashOpaque(token);
    await this.prisma.emailVerificationToken.updateMany({
      where: { userId, usedAt: null },
      data: { usedAt: new Date() },
    });
    await this.prisma.emailVerificationToken.create({
      data: {
        userId,
        tokenHash,
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      },
    });
    await this.mail.send({
      to: email,
      subject: 'Verifica tu correo en ZERQALIA',
      text: 'Usa el enlace de verificación que te enviamos para confirmar tu cuenta.',
    });
    return this.config.env.EXPOSE_VERIFICATION_TOKENS ? token : undefined;
  }

  private hashOpaque(value: string): string {
    return createHash('sha256').update(value).digest('hex');
  }

  private registrationPayload(
    user: { id: string; email: string; name: string; emailVerifiedAt?: Date | null },
    organization: {
      id: string;
      name: string;
      slug: string;
      status: OrganizationStatus;
      onboardingStatus: OnboardingStatus;
      countryCode: string;
      timezone: string;
    },
    tokens: { accessToken: string; refreshToken: string; tokenType: 'Bearer'; expiresIn: string },
    verificationToken?: string,
  ) {
    return {
      user: this.publicUser(user),
      organization: {
        id: organization.id,
        name: organization.name,
        slug: organization.slug,
        status: organization.status,
        onboardingStatus: organization.onboardingStatus,
        countryCode: organization.countryCode,
        timezone: organization.timezone,
      },
      registrationStatus: 'created',
      emailVerified: Boolean(user.emailVerifiedAt),
      ...(verificationToken ? { verificationToken } : {}),
      ...tokens,
    };
  }

  private async issueTokens(userId: string, ip?: string, userAgent?: string) {
    const accessToken = await this.jwt.signAsync({ sub: userId });
    const refreshToken = randomBytes(32).toString('hex');
    const days = 7;
    const expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
    await this.prisma.refreshToken.create({
      data: {
        userId,
        tokenHash: this.encryption.hashToken(refreshToken),
        expiresAt,
        ip: ip ?? null,
        userAgent: userAgent ?? null,
      },
    });
    return {
      accessToken,
      refreshToken,
      tokenType: 'Bearer' as const,
      expiresIn: this.config.env.JWT_ACCESS_TTL,
    };
  }

  private publicUser(user: {
    id: string;
    email: string;
    name: string;
    emailVerifiedAt?: Date | null;
    termsAcceptedAt?: Date | null;
  }) {
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      emailVerified: Boolean(user.emailVerifiedAt),
      termsAccepted: Boolean(user.termsAcceptedAt),
    };
  }
}
