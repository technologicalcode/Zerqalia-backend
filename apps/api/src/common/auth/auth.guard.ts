import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { MemberStatus } from '@prisma/client';
import { ROLE_PERMISSIONS, OrgRole } from '@zerqalia/shared';
import { PrismaService } from '../prisma/prisma.service';
import { AppError } from '../errors/app-error';
import { IS_PUBLIC_KEY } from './decorators';
import { AuthMembership, RequestAuth } from './current-user';

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const req = context.switchToHttp().getRequest();
    const header = req.headers.authorization as string | undefined;
    if (!header?.startsWith('Bearer ')) {
      throw AppError.unauthorized();
    }
    const token = header.slice(7);
    let payload: { sub: string };
    try {
      payload = await this.jwt.verifyAsync(token);
    } catch {
      throw AppError.unauthorized('Sesión inválida o expirada');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      include: {
        memberships: {
          where: { status: MemberStatus.ACTIVE },
          include: { organization: { select: { status: true } } },
        },
      },
    });
    if (!user) throw AppError.unauthorized();

    const memberships: AuthMembership[] = user.memberships.map((m) => ({
      id: m.id,
      organizationId: m.organizationId,
      role: m.role,
      permissions: [...ROLE_PERMISSIONS[m.role as OrgRole]],
      organizationStatus: m.organization.status,
    }));

    const params = req.params ?? {};
    const orgParam = params.organizationId as string | undefined;
    let membership: AuthMembership | undefined;
    if (orgParam) {
      membership = memberships.find((m) => m.organizationId === orgParam);
      if (!membership) throw AppError.notFound();
      if (membership.organizationStatus === 'SUSPENDED') {
        throw AppError.forbidden('La organización está suspendida');
      }
    }

    const auth: RequestAuth = {
      user: { id: user.id, email: user.email, name: user.name },
      memberships,
      membership,
    };
    req.auth = auth;
    return true;
  }
}
