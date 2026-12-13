import { Injectable } from '@nestjs/common';
import {
  AuthMethod,
  HttpMethod,
  IntegrationKind,
  IntegrationStatus,
  UsageMetric,
} from '@prisma/client';
import { PERMISSIONS } from '@zerqalia/shared';
import { RequestAuth } from '../../common/auth/current-user';
import { requireOrg } from '../../common/auth/org-scope.util';
import { AppConfigService } from '../../common/config/app-config.service';
import { EncryptionService } from '../../common/crypto/encryption.service';
import { AppError } from '../../common/errors/app-error';
import { PrismaService } from '../../common/prisma/prisma.service';
import { assertUrlPolicy, parseIntegrationUrl } from '../../common/ssrf/ssrf';
import { AuditService } from '../audit/audit.service';
import { AppliedAuth, HttpRestAdapter } from '../execution/adapters/http.adapter';
import { TokenService } from '../auth-routes/token.service';
import { OrganizationsService } from '../organizations/organizations.service';
import { UsageService } from '../usage/usage.service';
import { countDemoIntegrations, ensureDemoClinic } from './demo-bootstrap.util';
import { CreateIntegrationDto, TestConnectionDto, UpdateIntegrationDto } from './integrations.dto';

export type SecretPayload = {
  apiKey?: string;
  bearerToken?: string;
  username?: string;
  password?: string;
};

@Injectable()
export class IntegrationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly encryption: EncryptionService,
    private readonly audit: AuditService,
    private readonly usage: UsageService,
    private readonly config: AppConfigService,
    private readonly orgs: OrganizationsService,
    private readonly tokens: TokenService,
  ) {}

  private policy() {
    return this.config.ssrfPolicy;
  }

  toPublic<T extends { id: string }>(integration: T & { secrets?: { id: string }[] }) {
    const { secrets: _secrets, ...rest } = integration as T & { secrets?: unknown };
    return { ...rest, hasSecret: Array.isArray(integration.secrets) ? integration.secrets.length > 0 : undefined };
  }

  async list(auth: RequestAuth, organizationId: string) {
    requireOrg(auth, organizationId);
    const items = await this.prisma.integration.findMany({
      where: { organizationId },
      include: { secrets: { select: { id: true } } },
      orderBy: { createdAt: 'desc' },
    });
    return items.map((i) => this.toPublic(i));
  }

  async getById(auth: RequestAuth, integrationId: string) {
    const integration = await this.prisma.integration.findUnique({
      where: { id: integrationId },
      include: { secrets: { select: { id: true } } },
    });
    if (!integration) throw AppError.notFound();
    requireOrg(auth, integration.organizationId);
    return this.toPublic(integration);
  }

  async create(auth: RequestAuth, organizationId: string, dto: CreateIntegrationDto) {
    const membership = requireOrg(auth, organizationId);
    if (!membership.permissions.includes(PERMISSIONS.INTEGRATIONS_WRITE)) throw AppError.forbidden();

    const kind = dto.kind ?? IntegrationKind.REST;
    this.assertBaseUrl(kind, dto.baseUrl);
    this.assertAuth(dto.authMethod, dto);

    const reservation = await this.usage.reserve({
      organizationId,
      metric: UsageMetric.INTEGRATIONS,
      amount: 1,
      description: 'Alta de integración',
    });

    const created = await this.prisma.$transaction(async (tx) => {
      const integration = await tx.integration.create({
        data: {
          organizationId,
          name: dto.name.trim(),
          description: dto.description ?? '',
          kind,
          baseUrl: dto.baseUrl.replace(/\/$/, ''),
          authMethod: dto.authMethod,
          authHeaderName: dto.authHeaderName ?? (dto.authMethod === AuthMethod.API_KEY ? 'X-API-Key' : null),
          allowedHeaders: dto.allowedHeaders ?? [],
          timeoutMs: dto.timeoutMs ?? 10_000,
          environment: dto.environment ?? 'PRODUCTION',
          status: IntegrationStatus.DRAFT,
        },
      });
      const secret = this.secretFromDto(dto);
      if (secret) {
        await tx.integrationSecret.create({
          data: {
            organizationId,
            integrationId: integration.id,
            ciphertext: this.encryption.encrypt(JSON.stringify(secret)),
          },
        });
      }
      return integration;
    });
    await this.usage.commit(reservation.id, 1);

    await this.audit.record({
      organizationId,
      userId: auth.user.id,
      action: 'integration.create',
      resourceType: 'integration',
      resourceId: created.id,
    });
    return this.toPublic({ ...created, secrets: [] });
  }

  async update(auth: RequestAuth, integrationId: string, dto: UpdateIntegrationDto) {
    const current = await this.prisma.integration.findUnique({ where: { id: integrationId } });
    if (!current) throw AppError.notFound();
    const membership = requireOrg(auth, current.organizationId);
    if (!membership.permissions.includes(PERMISSIONS.INTEGRATIONS_WRITE)) throw AppError.forbidden();

    if (dto.baseUrl) this.assertBaseUrl(current.kind, dto.baseUrl);
    const authMethod = dto.authMethod ?? current.authMethod;
    this.assertAuth(authMethod, dto);

    const updated = await this.prisma.integration.update({
      where: { id: integrationId },
      data: {
        name: dto.name?.trim(),
        description: dto.description,
        baseUrl: dto.baseUrl?.replace(/\/$/, ''),
        authMethod: dto.authMethod,
        authHeaderName: dto.authHeaderName,
        timeoutMs: dto.timeoutMs,
        status: dto.status as IntegrationStatus | undefined,
      },
    });

    const secret = this.secretFromDto(dto);
    if (secret) {
      await this.prisma.integrationSecret.deleteMany({ where: { integrationId } });
      await this.prisma.integrationSecret.create({
        data: {
          organizationId: current.organizationId,
          integrationId,
          ciphertext: this.encryption.encrypt(JSON.stringify(secret)),
        },
      });
      await this.audit.record({
        organizationId: current.organizationId,
        userId: auth.user.id,
        action: 'integration.credentials_rotated',
        resourceType: 'integration',
        resourceId: integrationId,
      });
    }

    return this.toPublic({ ...updated, secrets: [] });
  }

  async remove(auth: RequestAuth, integrationId: string) {
    const current = await this.prisma.integration.findUnique({ where: { id: integrationId } });
    if (!current) throw AppError.notFound();
    const membership = requireOrg(auth, current.organizationId);
    if (!membership.permissions.includes(PERMISSIONS.INTEGRATIONS_WRITE)) throw AppError.forbidden();
    await this.prisma.integration.update({
      where: { id: integrationId },
      data: { status: IntegrationStatus.DISABLED },
    });
    await this.audit.record({
      organizationId: current.organizationId,
      userId: auth.user.id,
      action: 'integration.disable',
      resourceType: 'integration',
      resourceId: integrationId,
    });
    return { ok: true };
  }

  async loadSecret(integrationId: string): Promise<SecretPayload | null> {
    const secret = await this.prisma.integrationSecret.findFirst({
      where: { integrationId },
      orderBy: { createdAt: 'desc' },
    });
    if (!secret) return null;
    return JSON.parse(this.encryption.decrypt(secret.ciphertext)) as SecretPayload;
  }

  async testConnection(auth: RequestAuth, integrationId: string, dto: TestConnectionDto = {}) {
    const integration = await this.prisma.integration.findUnique({ where: { id: integrationId } });
    if (!integration) throw AppError.notFound();
    requireOrg(auth, integration.organizationId);

    try {
      if (integration.kind === IntegrationKind.DEMO_REST) {
        await this.prisma.integration.update({
          where: { id: integrationId },
          data: { status: IntegrationStatus.ACTIVE, lastTestedAt: new Date(), lastTestError: null },
        });
        await this.orgs.completeOnboardingIfPending(integration.organizationId, auth.user.id);
        return {
          ok: true,
          adapter: 'DEMO_REST',
          message: 'Fuente de demostración disponible',
          path: null,
          statusCode: null,
          durationMs: null,
        };
      }

      const { path, authRouteId } = await this.resolveProbe(integration.organizationId, integrationId, dto.path);
      const secret = await this.loadSecret(integrationId);
      if (integration.authMethod !== AuthMethod.NONE && !secret) {
        throw AppError.validation('La integración requiere credenciales antes de probar la conexión');
      }
      // La prueba usa el mismo login registrado que usará el chat al consultar el endpoint.
      let probeAuth: AppliedAuth | undefined;
      if (authRouteId) {
        probeAuth = await this.tokens.authFor(integration.organizationId, authRouteId);
      }

      const http = new HttpRestAdapter(this.policy());
      const probe = await http.probe({
        integration,
        path,
        secret,
        auth: probeAuth,
        timeoutMs: integration.timeoutMs,
        maxResponseBytes: Math.min(integration.maxResponseBytes, 65_536),
      });

      await this.prisma.integration.update({
        where: { id: integrationId },
        data: { status: IntegrationStatus.ACTIVE, lastTestedAt: new Date(), lastTestError: null },
      });
      await this.orgs.completeOnboardingIfPending(integration.organizationId, auth.user.id);
      await this.audit.record({
        organizationId: integration.organizationId,
        userId: auth.user.id,
        action: 'integration.test',
        resourceType: 'integration',
        resourceId: integrationId,
        metadata: { path, authRouteId, statusCode: probe.statusCode, durationMs: probe.durationMs },
      });
      return {
        ok: true,
        adapter: 'REST',
        message: `Conexión OK (HTTP ${probe.statusCode}, ${probe.durationMs} ms) en ${path}${authRouteId ? ' con el login registrado' : ''}`,
        path,
        statusCode: probe.statusCode,
        durationMs: probe.durationMs,
      };
    } catch (err) {
      const raw = err instanceof AppError ? err.message : err instanceof Error ? err.message : 'Error de conexión';
      const message = this.encryption.redact(raw);
      await this.prisma.integration.update({
        where: { id: integrationId },
        data: { status: IntegrationStatus.ERROR, lastTestedAt: new Date(), lastTestError: message.slice(0, 500) },
      });
      throw new AppError('INTEGRATION_INACTIVE', message, 400);
    }
  }

  async bootstrapDemo(auth: RequestAuth, organizationId: string) {
    const membership = requireOrg(auth, organizationId);
    if (!membership.permissions.includes(PERMISSIONS.INTEGRATIONS_WRITE)) throw AppError.forbidden();

    const alreadyIntegrations = await countDemoIntegrations(this.prisma, organizationId);
    const integrationsToReserve = Math.max(0, 2 - alreadyIntegrations);
    const integrationReservation =
      integrationsToReserve > 0
        ? await this.usage.reserve({
            organizationId,
            metric: UsageMetric.INTEGRATIONS,
            amount: integrationsToReserve,
            description: 'Activación de fuentes de demostración',
          })
        : null;
    const operationReservation = await this.usage.reserve({
      organizationId,
      metric: UsageMetric.OPERATIONS,
      amount: 2,
      description: 'Operaciones de demostración',
    });

    try {
      const result = await this.prisma.$transaction(async (tx) =>
        ensureDemoClinic(tx, { organizationId, userId: auth.user.id }),
      );

      if (integrationReservation) {
        if (result.integrationsCreated > 0) {
          await this.usage.commit(integrationReservation.id, result.integrationsCreated);
        } else {
          await this.usage.release(integrationReservation.id);
        }
      }
      if (result.operationsCreated > 0) {
        await this.usage.commit(operationReservation.id, result.operationsCreated);
      } else {
        await this.usage.release(operationReservation.id);
      }

      await this.orgs.completeOnboardingIfPending(organizationId, auth.user.id);
      await this.audit.record({
        organizationId,
        userId: auth.user.id,
        action: 'integration.demo_bootstrap',
        resourceType: 'organization',
        resourceId: organizationId,
        metadata: {
          integrationIds: result.integrationIds,
          operationIds: result.operationIds,
          integrationsCreated: result.integrationsCreated,
          operationsCreated: result.operationsCreated,
        },
      });

      const integrations = await this.prisma.integration.findMany({
        where: { id: { in: result.integrationIds } },
        include: { secrets: { select: { id: true } } },
      });

      const created = result.integrationsCreated > 0 || result.operationsCreated > 0;
      return {
        ok: true,
        created,
        message: created
          ? 'Fuentes de demostración listas. Ya puedes preguntar en lenguaje natural.'
          : 'Las fuentes de demostración ya estaban disponibles.',
        integrations: integrations.map((i) => this.toPublic(i)),
        operationIds: result.operationIds,
      };
    } catch (err) {
      if (integrationReservation) await this.usage.release(integrationReservation.id);
      await this.usage.release(operationReservation.id);
      throw err;
    }
  }

  /**
   * Ruta a probar y login registrado que le corresponde. Si la ruta es de un endpoint
   * registrado se usa su autenticación (Operation.authRouteId); si no lo es y la fuente
   * tiene un único login activo, se usa ese.
   */
  private async resolveProbe(
    organizationId: string,
    integrationId: string,
    requested?: string,
  ): Promise<{ path: string; authRouteId: string | null }> {
    let path: string | null = null;
    if (requested?.trim()) {
      path = requested.trim().startsWith('/') ? requested.trim() : `/${requested.trim()}`;
      if (path.includes('://') || path.includes('..')) {
        throw AppError.validation('Ruta de prueba inválida');
      }
      path = path.slice(0, 500);
    }
    const operation = await this.prisma.operation.findFirst({
      where: { integrationId, organizationId, httpMethod: HttpMethod.GET, ...(path ? { path } : {}) },
      orderBy: [{ enabled: 'desc' }, { createdAt: 'asc' }],
    });
    if (operation) {
      return { path: path ?? operation.path, authRouteId: operation.authRouteId };
    }
    const routes = await this.prisma.authRoute.findMany({
      where: { integrationId, organizationId, enabled: true },
      select: { id: true },
      take: 2,
    });
    return { path: path ?? '/', authRouteId: routes.length === 1 ? routes[0].id : null };
  }

  private assertBaseUrl(kind: IntegrationKind, baseUrl: string) {
    if (kind === IntegrationKind.DEMO_REST) {
      if (!baseUrl.startsWith('demo://')) {
        throw AppError.validation('Las integraciones de demostración usan el esquema demo://');
      }
      return;
    }
    const url = parseIntegrationUrl(baseUrl);
    assertUrlPolicy(url, this.policy());
  }

  private assertAuth(method: AuthMethod, dto: { apiKey?: string; bearerToken?: string; username?: string; password?: string }) {
    if (method === AuthMethod.NONE) return;
    if (method === AuthMethod.API_KEY && !dto.apiKey && !('name' in dto && !dto.apiKey)) {
      // update may omit credentials
    }
  }

  private secretFromDto(dto: {
    apiKey?: string;
    bearerToken?: string;
    username?: string;
    password?: string;
  }): SecretPayload | null {
    const payload: SecretPayload = {};
    if (dto.apiKey) payload.apiKey = dto.apiKey;
    if (dto.bearerToken) payload.bearerToken = dto.bearerToken;
    if (dto.username) payload.username = dto.username;
    if (dto.password) payload.password = dto.password;
    return Object.keys(payload).length ? payload : null;
  }
}
