import { Injectable } from '@nestjs/common';
import { ContextStatus, HttpMethod, OperationLifecycle, UsageMetric } from '@prisma/client';
import { PERMISSIONS } from '@zerqalia/shared';
import { RequestAuth } from '../../common/auth/current-user';
import { requireOrg } from '../../common/auth/org-scope.util';
import { AppError } from '../../common/errors/app-error';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AuthRoutesService } from '../auth-routes/auth-routes.service';
import { UsageService } from '../usage/usage.service';
import { CreateContextDto, CreateOperationDto, UpdateOperationDto } from './operations.dto';

@Injectable()
export class OperationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly usage: UsageService,
    private readonly authRoutes: AuthRoutesService,
  ) {}

  async list(auth: RequestAuth, organizationId: string) {
    requireOrg(auth, organizationId);
    return this.prisma.operation.findMany({
      where: { organizationId },
      include: {
        integration: { select: { id: true, name: true, kind: true, status: true } },
        contexts: {
          where: { status: ContextStatus.APPROVED },
          orderBy: { version: 'desc' },
          take: 1,
        },
      },
      orderBy: { name: 'asc' },
    });
  }

  async get(auth: RequestAuth, operationId: string) {
    const operation = await this.prisma.operation.findUnique({
      where: { id: operationId },
      include: {
        integration: true,
        contexts: { orderBy: { version: 'desc' } },
      },
    });
    if (!operation) throw AppError.notFound();
    requireOrg(auth, operation.organizationId);
    return operation;
  }

  async create(auth: RequestAuth, integrationId: string, dto: CreateOperationDto) {
    const integration = await this.prisma.integration.findUnique({ where: { id: integrationId } });
    if (!integration) throw AppError.notFound();
    const membership = requireOrg(auth, integration.organizationId);
    if (!membership.permissions.includes(PERMISSIONS.OPERATIONS_WRITE)) throw AppError.forbidden();
    if (!dto.path.startsWith('/')) throw AppError.validation('La ruta debe comenzar por /');
    if (dto.httpMethod !== HttpMethod.GET && !dto.readOnlyDeclared) {
      throw AppError.validation(
        'Un endpoint que no sea GET debe marcarse explícitamente como "solo consulta" (readOnlyDeclared)',
      );
    }
    if (dto.authRouteId) {
      await this.authRoutes.assertUsable(integration.organizationId, dto.authRouteId);
    }

    const reservation = await this.usage.reserve({
      organizationId: integration.organizationId,
      metric: UsageMetric.OPERATIONS,
      amount: 1,
      description: 'Alta de operación',
    });

    const slug = `${dto.httpMethod.toLowerCase()}-${dto.path.replace(/[^a-zA-Z0-9]+/g, '-')}`.replace(
      /^-|-$/g,
      '',
    );
    const created = await this.prisma.operation.create({
      data: {
        organizationId: integration.organizationId,
        integrationId: integration.id,
        name: dto.name.trim(),
        slug: slug.slice(0, 80),
        description: dto.description ?? '',
        httpMethod: dto.httpMethod,
        path: dto.path,
        argumentSchema: (dto.argumentSchema ?? {
          type: 'object',
          properties: {},
          additionalProperties: false,
        }) as object,
        timeoutMs: dto.timeoutMs ?? 10_000,
        lifecycle: OperationLifecycle.DRAFT,
        enabled: false,
        authRouteId: dto.authRouteId ?? null,
        readOnlyDeclared: dto.readOnlyDeclared ?? false,
      },
    });
    await this.usage.commit(reservation.id, 1);
    await this.audit.record({
      organizationId: integration.organizationId,
      userId: auth.user.id,
      action: 'operation.create',
      resourceType: 'operation',
      resourceId: created.id,
    });
    return created;
  }

  async update(auth: RequestAuth, operationId: string, dto: UpdateOperationDto) {
    const operation = await this.prisma.operation.findUnique({ where: { id: operationId } });
    if (!operation) throw AppError.notFound();
    const membership = requireOrg(auth, operation.organizationId);
    if (!membership.permissions.includes(PERMISSIONS.OPERATIONS_WRITE)) throw AppError.forbidden();

    if (dto.enabled) {
      if (operation.httpMethod !== HttpMethod.GET) {
        throw AppError.validation('En V1 solo se pueden habilitar operaciones GET (solo lectura)');
      }
      const approved = await this.prisma.operationContextVersion.findFirst({
        where: { operationId, status: ContextStatus.APPROVED },
      });
      if (!approved) {
        throw new AppError(
          'CONTEXT_NOT_APPROVED',
          'No se puede habilitar una operación sin contexto aprobado',
          400,
        );
      }
    }
    if (dto.readOnlyDeclared === false && operation.httpMethod !== HttpMethod.GET) {
      throw AppError.validation(
        'Un endpoint que no sea GET debe permanecer marcado como "solo consulta" (readOnlyDeclared)',
      );
    }
    if (dto.authRouteId) {
      await this.authRoutes.assertUsable(operation.organizationId, dto.authRouteId);
    }

    const updated = await this.prisma.operation.update({
      where: { id: operationId },
      data: {
        name: dto.name,
        description: dto.description,
        lifecycle: dto.lifecycle,
        enabled: dto.enabled,
        argumentSchema: dto.argumentSchema as object | undefined,
        sensitivity: dto.sensitivity,
        authRouteId: dto.authRouteId === '' ? null : dto.authRouteId,
        readOnlyDeclared: dto.readOnlyDeclared,
      },
    });
    await this.audit.record({
      organizationId: operation.organizationId,
      userId: auth.user.id,
      action: 'operation.update',
      resourceType: 'operation',
      resourceId: operationId,
      metadata: { enabled: dto.enabled, lifecycle: dto.lifecycle },
    });
    return updated;
  }

  async listContexts(auth: RequestAuth, operationId: string) {
    const operation = await this.prisma.operation.findUnique({ where: { id: operationId } });
    if (!operation) throw AppError.notFound();
    requireOrg(auth, operation.organizationId);
    return this.prisma.operationContextVersion.findMany({
      where: { operationId },
      orderBy: { version: 'desc' },
    });
  }

  async createContext(auth: RequestAuth, operationId: string, dto: CreateContextDto) {
    const operation = await this.prisma.operation.findUnique({ where: { id: operationId } });
    if (!operation) throw AppError.notFound();
    const membership = requireOrg(auth, operation.organizationId);
    if (!membership.permissions.includes(PERMISSIONS.CONTEXTS_WRITE)) throw AppError.forbidden();

    const last = await this.prisma.operationContextVersion.findFirst({
      where: { operationId },
      orderBy: { version: 'desc' },
    });
    const version = (last?.version ?? 0) + 1;
    const created = await this.prisma.operationContextVersion.create({
      data: {
        organizationId: operation.organizationId,
        operationId,
        version,
        status: ContextStatus.PENDING_APPROVAL,
        purpose: dto.purpose,
        functionalDescription: dto.functionalDescription,
        sourceSystem: dto.sourceSystem ?? '',
        businessRules: dto.businessRules ?? '',
        fieldDefinitions: (dto.fieldDefinitions ?? {}) as object,
        examples: (dto.examples ?? {}) as object,
        restrictions: dto.restrictions ?? '',
        relatedOperations: [],
        sensitivity: dto.sensitivity ?? operation.sensitivity,
        authorizedRoles: dto.authorizedRoles ?? ['OWNER', 'ADMIN', 'ANALYST'],
        createdById: auth.user.id,
      },
    });
    await this.audit.record({
      organizationId: operation.organizationId,
      userId: auth.user.id,
      action: 'context.create',
      resourceType: 'operation_context',
      resourceId: created.id,
      metadata: { version },
    });
    return created;
  }

  async approveContext(auth: RequestAuth, contextVersionId: string) {
    const context = await this.prisma.operationContextVersion.findUnique({
      where: { id: contextVersionId },
    });
    if (!context) throw AppError.notFound();
    const membership = requireOrg(auth, context.organizationId);
    if (!membership.permissions.includes(PERMISSIONS.CONTEXTS_APPROVE)) throw AppError.forbidden();
    if (context.status === ContextStatus.APPROVED) return context;

    const approved = await this.prisma.$transaction(async (tx) => {
      await tx.operationContextVersion.updateMany({
        where: {
          operationId: context.operationId,
          status: ContextStatus.APPROVED,
          id: { not: context.id },
        },
        data: { status: ContextStatus.RETIRED },
      });
      return tx.operationContextVersion.update({
        where: { id: context.id },
        data: {
          status: ContextStatus.APPROVED,
          approvedById: auth.user.id,
          approvedAt: new Date(),
        },
      });
    });

    await this.audit.record({
      organizationId: context.organizationId,
      userId: auth.user.id,
      action: 'context.approve',
      resourceType: 'operation_context',
      resourceId: context.id,
      metadata: { version: context.version },
    });
    return approved;
  }
}
