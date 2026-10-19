import { Injectable } from '@nestjs/common';
import { HttpMethod, OperationLifecycle } from '@prisma/client';
import * as yaml from 'js-yaml';
import { PERMISSIONS } from '@zerqalia/shared';
import { RequestAuth } from '../../common/auth/current-user';
import { requireOrg } from '../../common/auth/org-scope.util';
import { AppError } from '../../common/errors/app-error';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { ImportOpenApiDto } from '../integrations/integrations.dto';

const METHOD_MAP: Record<string, HttpMethod> = {
  get: HttpMethod.GET,
  post: HttpMethod.POST,
  put: HttpMethod.PUT,
  patch: HttpMethod.PATCH,
  delete: HttpMethod.DELETE,
};

@Injectable()
export class OpenApiService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async import(auth: RequestAuth, integrationId: string, dto: ImportOpenApiDto) {
    const integration = await this.prisma.integration.findUnique({ where: { id: integrationId } });
    if (!integration) throw AppError.notFound();
    const membership = requireOrg(auth, integration.organizationId);
    if (!membership.permissions.includes(PERMISSIONS.INTEGRATIONS_WRITE)) throw AppError.forbidden();

    const raw = dto.specJson ?? this.parseSpec(dto.spec);
    if (!raw || typeof raw !== 'object') {
      throw AppError.validation('Especificación OpenAPI inválida');
    }
    const spec = raw as Record<string, unknown>;
    const paths = spec.paths as Record<string, Record<string, unknown>> | undefined;
    if (!paths) throw AppError.validation('La especificación no contiene paths');

    const info = (spec.info as Record<string, unknown> | undefined) ?? {};
    const createdOps: Array<{ id: string; name: string; method: string; path: string }> = [];

    await this.prisma.apiSpecification.create({
      data: {
        organizationId: integration.organizationId,
        integrationId: integration.id,
        title: typeof info.title === 'string' ? info.title : null,
        version: typeof info.version === 'string' ? info.version : null,
        sourceFormat: dto.specJson ? 'json' : guessFormat(dto.spec ?? ''),
        rawSpec: spec as object,
        createdById: auth.user.id,
      },
    });

    for (const [path, item] of Object.entries(paths)) {
      if (!item || typeof item !== 'object') continue;
      for (const [method, operation] of Object.entries(item)) {
        const httpMethod = METHOD_MAP[method.toLowerCase()];
        if (!httpMethod || !operation || typeof operation !== 'object') continue;
        const op = operation as Record<string, unknown>;
        const slug = slugFrom(httpMethod, path, op.operationId as string | undefined);
        const argumentSchema = parametersToSchema(op);
        const existing = await this.prisma.operation.findUnique({
          where: {
            organizationId_integrationId_slug: {
              organizationId: integration.organizationId,
              integrationId: integration.id,
              slug,
            },
          },
        });
        if (existing) continue;
        const created = await this.prisma.operation.create({
          data: {
            organizationId: integration.organizationId,
            integrationId: integration.id,
            name: (op.summary as string) || `${httpMethod} ${path}`,
            slug,
            description: (op.description as string) || '',
            httpMethod,
            path,
            argumentSchema: argumentSchema as object,
            lifecycle: OperationLifecycle.DRAFT,
            enabled: false,
          },
        });
        createdOps.push({
          id: created.id,
          name: created.name,
          method: created.httpMethod,
          path: created.path,
        });
      }
    }

    await this.audit.record({
      organizationId: integration.organizationId,
      userId: auth.user.id,
      action: 'openapi.import',
      resourceType: 'integration',
      resourceId: integration.id,
      metadata: { operations: createdOps.length },
    });

    return {
      title: info.title ?? null,
      importedOperations: createdOps,
      note: 'Las operaciones quedan en borrador hasta que un administrador las habilite y apruebe su contexto.',
    };
  }

  private parseSpec(raw?: string): Record<string, unknown> {
    if (!raw?.trim()) throw AppError.validation('Debe enviar spec o specJson');
    try {
      if (raw.trim().startsWith('{')) return JSON.parse(raw) as Record<string, unknown>;
      return yaml.load(raw) as Record<string, unknown>;
    } catch {
      throw AppError.validation('No se pudo interpretar la especificación OpenAPI');
    }
  }
}

function guessFormat(raw: string): string {
  return raw.trim().startsWith('{') ? 'json' : 'yaml';
}

function slugFrom(method: HttpMethod, path: string, operationId?: string): string {
  const base =
    operationId ||
    `${method.toLowerCase()}-${path.replace(/[^a-zA-Z0-9]+/g, '-')}`.replace(/^-|-$/g, '');
  return base.slice(0, 80).toLowerCase();
}

function parametersToSchema(op: Record<string, unknown>): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  const params = Array.isArray(op.parameters) ? op.parameters : [];
  for (const param of params) {
    if (!param || typeof param !== 'object') continue;
    const p = param as Record<string, unknown>;
    if (typeof p.name !== 'string') continue;
    const schema = (p.schema as Record<string, unknown> | undefined) ?? { type: 'string' };
    properties[p.name] = {
      type: schema.type ?? 'string',
      description: p.description ?? '',
      in: p.in ?? 'query',
    };
    if (p.required === true) required.push(p.name);
  }
  return { type: 'object', properties, required, additionalProperties: false };
}
