import { Injectable } from '@nestjs/common';
import { AuthRoute, Integration } from '@prisma/client';
import { PERMISSIONS } from '@zerqalia/shared';
import { RequestAuth } from '../../common/auth/current-user';
import { requireOrg } from '../../common/auth/org-scope.util';
import { EncryptionService } from '../../common/crypto/encryption.service';
import { AppError } from '../../common/errors/app-error';
import { PrismaService } from '../../common/prisma/prisma.service';

type AuthRouteRow = AuthRoute & {
  integration: Pick<Integration, 'id' | 'name' | 'baseUrl' | 'status' | 'kind'>;
  _count: { operations: number };
};

@Injectable()
export class SourcesAuthenticationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly encryption: EncryptionService,
  ) {}

  async list(auth: RequestAuth, organizationId: string, baseRouteId?: string) {
    const membership = requireOrg(auth, organizationId);
    if (!membership.permissions.includes(PERMISSIONS.INTEGRATIONS_READ)) {
      throw AppError.forbidden();
    }

    const routes = await this.prisma.authRoute.findMany({
      where: {
        organizationId,
        ...(baseRouteId ? { integrationId: baseRouteId } : {}),
      },
      include: {
        integration: {
          select: { id: true, name: true, baseUrl: true, status: true, kind: true },
        },
        _count: { select: { operations: true } },
      },
      orderBy: [{ integration: { name: 'asc' } }, { name: 'asc' }],
    });

    return routes.map((row) => this.toPublic(row));
  }

  private toPublic(row: AuthRouteRow) {
    const credentialKeys = this.credentialKeyNames(row.credentialsCiphertext);
    const { credentialsCiphertext: _omit, integration, _count, ...rest } = row;

    return {
      ...rest,
      /** Alias alineado con el UI de Fuentes (ruta base = Integration). */
      baseRouteId: row.integrationId,
      authenticationId: row.id,
      credentialKeys,
      hasCredentials: credentialKeys.length > 0,
      credentials: { configured: credentialKeys.length > 0 },
      usedByOperations: _count.operations,
      baseRoute: {
        id: integration.id,
        name: integration.name,
        baseUrl: integration.baseUrl,
        status: integration.status,
        kind: integration.kind,
      },
      integration: {
        id: integration.id,
        name: integration.name,
        status: integration.status,
      },
    };
  }

  private credentialKeyNames(ciphertext: string | null): string[] {
    if (!ciphertext) return [];
    try {
      const plain = this.encryption.decrypt(ciphertext);
      const parsed = JSON.parse(plain) as Record<string, unknown>;
      return Object.keys(parsed);
    } catch {
      return [];
    }
  }
}
