import { Injectable } from '@nestjs/common';
import {
  AuthBodyFormat,
  AuthRoute,
  HttpMethod,
  Integration,
  IntegrationKind,
  IntegrationStatus,
  OperationTestStatus,
  Prisma,
} from '@prisma/client';
import { ErrorCodes, PERMISSIONS } from '@zerqalia/shared';
import { RequestAuth } from '../../common/auth/current-user';
import { requireOrg } from '../../common/auth/org-scope.util';
import { EncryptionService } from '../../common/crypto/encryption.service';
import { AppError } from '../../common/errors/app-error';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { assertValidPath } from '../operations/operation-config';
import { CreateAuthRouteDto, UpdateAuthRouteDto } from './auth-routes.dto';
import { AuthRouteWithIntegration, TokenService } from './token.service';

const FIELD_NAME = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;
const HEADER_NAME = /^[A-Za-z0-9-]{1,60}$/;
const FORBIDDEN_HEADERS = new Set(['host', 'content-length', 'content-type', 'transfer-encoding', 'connection', 'accept']);
const FORBIDDEN_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_FIELDS = 10;

/** Cambios que obligan a volver a probar la ruta. */
const TEST_RESET_KEYS = [
  'httpMethod',
  'path',
  'bodyFormat',
  'staticFields',
  'credentials',
  'tokenPath',
  'expiresInPath',
  'ttlSeconds',
  'tokenHeader',
  'tokenPrefix',
] as const;

@Injectable()
export class AuthRoutesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly encryption: EncryptionService,
    private readonly audit: AuditService,
    private readonly tokens: TokenService,
  ) {}

  // ---------------------------------------------------------------- lectura

  async list(auth: RequestAuth, organizationId: string, integrationId?: string) {
    const membership = requireOrg(auth, organizationId);
    if (!membership.permissions.includes(PERMISSIONS.INTEGRATIONS_READ)) throw AppError.forbidden();
    const routes = await this.prisma.authRoute.findMany({
      where: { organizationId, ...(integrationId ? { integrationId } : {}) },
      include: {
        integration: { select: { id: true, name: true, status: true, kind: true } },
        _count: { select: { operations: true } },
      },
      orderBy: { name: 'asc' },
    });
    return routes.map((r) => this.publicRoute(r, r.integration, r._count.operations));
  }

  // ---------------------------------------------------------------- alta

  async create(auth: RequestAuth, integrationId: string, dto: CreateAuthRouteDto) {
    const integration = await this.prisma.integration.findUnique({ where: { id: integrationId } });
    if (!integration) throw AppError.notFound();
    const membership = requireOrg(auth, integration.organizationId);
    if (!membership.permissions.includes(PERMISSIONS.INTEGRATIONS_WRITE)) throw AppError.forbidden();
    if (integration.kind === IntegrationKind.DEMO_REST) {
      throw AppError.validation('Una fuente de demostración no usa rutas de autenticación');
    }
    if (integration.status === IntegrationStatus.DISABLED) {
      throw AppError.validation('La fuente está desactivada');
    }

    const method = dto.httpMethod ?? 'POST';
    const path = this.cleanPath(dto.path);
    const tokenPath = this.cleanDotted(dto.tokenPath, 'La ruta del token', true);
    const expiresInPath = dto.expiresInPath ? this.cleanDotted(dto.expiresInPath, 'La ruta de vigencia', false) : null;
    const staticFields = this.cleanStatic(dto.staticFields);
    const credentials = this.cleanCredentials(dto.credentials);
    this.assertNoOverlap(staticFields, credentials);
    const tokenHeader = this.cleanHeader(dto.tokenHeader ?? 'Authorization');
    const tokenPrefix = this.cleanPrefix(dto.tokenPrefix ?? 'Bearer ');

    try {
      const created = await this.prisma.authRoute.create({
        data: {
          organizationId: integration.organizationId,
          integrationId: integration.id,
          name: dto.name.trim(),
          description: dto.description ?? '',
          httpMethod: method as HttpMethod,
          path,
          bodyFormat: dto.bodyFormat ?? AuthBodyFormat.JSON,
          staticFields: staticFields as Prisma.InputJsonValue,
          credentialsCiphertext: Object.keys(credentials).length
            ? this.encryption.encrypt(JSON.stringify(credentials))
            : null,
          tokenPath,
          expiresInPath,
          ttlSeconds: dto.ttlSeconds ?? 300,
          tokenHeader,
          tokenPrefix,
          createdById: auth.user.id,
        },
      });
      await this.audit.record({
        organizationId: integration.organizationId,
        userId: auth.user.id,
        action: 'auth_route.create',
        resourceType: 'auth_route',
        resourceId: created.id,
        metadata: { name: created.name, method, path, credentialKeys: Object.keys(credentials) },
      });
      return this.publicRoute(created, integration, 0);
    } catch (err) {
      if ((err as { code?: string }).code === 'P2002') {
        throw AppError.conflict('Ya existe una ruta de autenticación con ese nombre en tu empresa');
      }
      throw err;
    }
  }

  // ---------------------------------------------------------------- edición

  async update(auth: RequestAuth, authRouteId: string, dto: UpdateAuthRouteDto) {
    const current = await this.prisma.authRoute.findUnique({
      where: { id: authRouteId },
      include: { integration: true },
    });
    if (!current) throw AppError.notFound();
    const membership = requireOrg(auth, current.organizationId);
    if (!membership.permissions.includes(PERMISSIONS.INTEGRATIONS_WRITE)) throw AppError.forbidden();

    const data: Prisma.AuthRouteUpdateInput = {};
    const changed: string[] = [];
    const mark = (key: (typeof TEST_RESET_KEYS)[number]) => changed.push(key);

    if (dto.name !== undefined) data.name = dto.name.trim();
    if (dto.description !== undefined) data.description = dto.description;
    if (dto.httpMethod !== undefined && dto.httpMethod !== current.httpMethod) {
      data.httpMethod = dto.httpMethod as HttpMethod;
      mark('httpMethod');
    }
    if (dto.path !== undefined) {
      const path = this.cleanPath(dto.path);
      if (path !== current.path) {
        data.path = path;
        mark('path');
      }
    }
    if (dto.bodyFormat !== undefined && dto.bodyFormat !== current.bodyFormat) {
      data.bodyFormat = dto.bodyFormat;
      mark('bodyFormat');
    }
    const nextStatic =
      dto.staticFields !== undefined ? this.cleanStatic(dto.staticFields) : (current.staticFields as Record<string, unknown>);
    if (dto.staticFields !== undefined) {
      data.staticFields = nextStatic as Prisma.InputJsonValue;
      mark('staticFields');
    }

    let credentials = this.tokens.decryptCredentials(current);
    if (dto.credentials !== undefined || dto.removeCredentials?.length) {
      const incoming = this.cleanCredentials(dto.credentials);
      credentials = { ...credentials, ...incoming };
      for (const k of dto.removeCredentials ?? []) delete credentials[k];
      if (Object.keys(credentials).length > MAX_FIELDS) {
        throw AppError.validation(`Máximo ${MAX_FIELDS} credenciales por ruta`);
      }
      data.credentialsCiphertext = Object.keys(credentials).length
        ? this.encryption.encrypt(JSON.stringify(credentials))
        : null;
      mark('credentials');
    }
    this.assertNoOverlap(nextStatic, credentials);

    if (dto.tokenPath !== undefined) {
      const tokenPath = this.cleanDotted(dto.tokenPath, 'La ruta del token', true);
      if (tokenPath !== current.tokenPath) {
        data.tokenPath = tokenPath;
        mark('tokenPath');
      }
    }
    if (dto.expiresInPath !== undefined) {
      const expires = dto.expiresInPath ? this.cleanDotted(dto.expiresInPath, 'La ruta de vigencia', false) : null;
      if (expires !== current.expiresInPath) {
        data.expiresInPath = expires;
        mark('expiresInPath');
      }
    }
    if (dto.ttlSeconds !== undefined && dto.ttlSeconds !== current.ttlSeconds) {
      data.ttlSeconds = dto.ttlSeconds;
      mark('ttlSeconds');
    }
    if (dto.tokenHeader !== undefined) {
      const header = this.cleanHeader(dto.tokenHeader);
      if (header !== current.tokenHeader) {
        data.tokenHeader = header;
        mark('tokenHeader');
      }
    }
    if (dto.tokenPrefix !== undefined) {
      const prefix = this.cleanPrefix(dto.tokenPrefix);
      if (prefix !== current.tokenPrefix) {
        data.tokenPrefix = prefix;
        mark('tokenPrefix');
      }
    }
    if (dto.enabled !== undefined && dto.enabled !== current.enabled) {
      if (dto.enabled && current.integration.status === IntegrationStatus.DISABLED) {
        throw AppError.validation('La fuente está desactivada');
      }
      data.enabled = dto.enabled;
    }
    if (changed.length) {
      data.testStatus = OperationTestStatus.UNTESTED;
      data.lastTestError = null;
    }

    let updated: AuthRoute;
    try {
      updated = await this.prisma.authRoute.update({ where: { id: authRouteId }, data });
    } catch (err) {
      if ((err as { code?: string }).code === 'P2002') {
        throw AppError.conflict('Ya existe una ruta de autenticación con ese nombre en tu empresa');
      }
      throw err;
    }
    if (changed.length) this.tokens.invalidate(authRouteId);

    await this.audit.record({
      organizationId: current.organizationId,
      userId: auth.user.id,
      action: 'auth_route.update',
      resourceType: 'auth_route',
      resourceId: authRouteId,
      // Solo nombres de campos: nunca los valores de las credenciales.
      metadata: { changedFields: changed, enabled: dto.enabled, credentialKeys: Object.keys(credentials) },
    });
    const used = await this.prisma.operation.count({ where: { authRouteId, organizationId: current.organizationId } });
    return this.publicRoute(updated, current.integration, used);
  }

  async remove(auth: RequestAuth, authRouteId: string) {
    const route = await this.prisma.authRoute.findUnique({ where: { id: authRouteId } });
    if (!route) throw AppError.notFound();
    const membership = requireOrg(auth, route.organizationId);
    if (!membership.permissions.includes(PERMISSIONS.INTEGRATIONS_WRITE)) throw AppError.forbidden();
    const used = await this.prisma.operation.count({ where: { authRouteId, organizationId: route.organizationId } });
    if (used > 0) {
      throw AppError.conflict(
        `No se puede eliminar: ${used} operación(es) la usan para obtener su token. Cámbiales la ruta o desactiva esta.`,
      );
    }
    await this.prisma.authRoute.delete({ where: { id: authRouteId } });
    this.tokens.invalidate(authRouteId);
    await this.audit.record({
      organizationId: route.organizationId,
      userId: auth.user.id,
      action: 'auth_route.delete',
      resourceType: 'auth_route',
      resourceId: authRouteId,
      metadata: { name: route.name },
    });
    return { deleted: true };
  }

  // ---------------------------------------------------------------- prueba

  /**
   * Hace un login real y comprueba que la respuesta trae un token. Nunca
   * devuelve el token: solo si se obtuvo y cuánto dura.
   */
  async test(auth: RequestAuth, authRouteId: string) {
    const route = await this.prisma.authRoute.findUnique({
      where: { id: authRouteId },
      include: { integration: true },
    });
    if (!route) throw AppError.notFound();
    const membership = requireOrg(auth, route.organizationId);
    if (!membership.permissions.includes(PERMISSIONS.INTEGRATIONS_WRITE)) throw AppError.forbidden();
    if (!route.enabled) throw AppError.validation('La ruta está desactivada');
    if (route.integration.status === IntegrationStatus.DISABLED) throw AppError.validation('La fuente está desactivada');
    if (!route.credentialsCiphertext && !Object.keys((route.staticFields ?? {}) as object).length) {
      throw AppError.validation('Agrega las credenciales de la ruta antes de probarla');
    }

    const started = Date.now();
    let ok = false;
    let message = '';
    let statusCode: number | null = null;
    let durationMs: number | null = null;
    let expiresInSeconds: number | null = null;
    try {
      const res = await this.tokens.loginFresh(route as AuthRouteWithIntegration);
      ok = true;
      statusCode = res.statusCode;
      durationMs = res.durationMs;
      expiresInSeconds = res.ttlSeconds;
      message = `Token obtenido correctamente (vigencia ${res.ttlSeconds} s)`;
    } catch (err) {
      message = this.encryption.redact(err instanceof Error ? err.message : 'No se pudo obtener el token').slice(0, 400);
      durationMs = Date.now() - started;
    }

    await this.prisma.authRoute.update({
      where: { id: authRouteId },
      data: {
        testStatus: ok ? OperationTestStatus.PASSED : OperationTestStatus.FAILED,
        lastTestedAt: new Date(),
        lastTestError: ok ? null : message.slice(0, 500),
        lastTestStatusCode: statusCode,
        lastTestDurationMs: durationMs,
      },
    });
    await this.audit.record({
      organizationId: route.organizationId,
      userId: auth.user.id,
      action: ok ? 'auth_route.test' : 'auth_route.test_failed',
      resourceType: 'auth_route',
      resourceId: authRouteId,
      metadata: { statusCode, durationMs, error: ok ? undefined : message.slice(0, 300) },
    });
    return { ok, status: ok ? 'PASSED' : 'FAILED', message, statusCode, durationMs, expiresInSeconds };
  }

  // ---------------------------------------------------------------- validación

  /** Valida una ruta elegida para una operación. Lo usa el servicio de operaciones. */
  async assertUsable(organizationId: string, authRouteId: string): Promise<AuthRoute> {
    const route = await this.prisma.authRoute.findFirst({ where: { id: authRouteId, organizationId } });
    if (!route) {
      throw new AppError(ErrorCodes.AUTH_ROUTE_INVALID, 'La ruta de autenticación no existe en tu empresa', 400);
    }
    if (!route.enabled) {
      throw new AppError(ErrorCodes.AUTH_ROUTE_INVALID, `La ruta de autenticación "${route.name}" está desactivada`, 400);
    }
    return route;
  }

  async countForOrganization(organizationId: string): Promise<number> {
    return this.prisma.authRoute.count({ where: { organizationId, enabled: true } });
  }

  private cleanPath(raw: string): string {
    const path = raw.trim().startsWith('/') ? raw.trim() : `/${raw.trim()}`;
    if (path.includes('{')) throw AppError.validation('La ruta de autenticación no admite {parámetros}');
    assertValidPath(path);
    return path;
  }

  private cleanDotted(raw: string, label: string, required: boolean): string {
    const v = raw.trim();
    if (!v) {
      if (required) throw AppError.validation(`${label} es obligatoria`);
      return '';
    }
    if (!v.split('.').every((seg) => /^[A-Za-z0-9_-]+$/.test(seg) && !FORBIDDEN_SEGMENTS.has(seg))) {
      throw AppError.validation(`${label} no es válida (usa segmentos separados por punto, p. ej. data.access_token)`);
    }
    return v;
  }

  private cleanStatic(raw: Record<string, unknown> | undefined): Record<string, string | number | boolean> {
    const out: Record<string, string | number | boolean> = {};
    if (!raw) return out;
    const entries = Object.entries(raw);
    if (entries.length > MAX_FIELDS) throw AppError.validation(`Máximo ${MAX_FIELDS} campos fijos`);
    for (const [k, v] of entries) {
      if (!FIELD_NAME.test(k) || FORBIDDEN_SEGMENTS.has(k)) throw AppError.validation(`Nombre de campo inválido: ${k}`);
      if (typeof v !== 'string' && typeof v !== 'number' && typeof v !== 'boolean') {
        throw AppError.validation(`El campo "${k}" debe ser texto, número o booleano`);
      }
      if (typeof v === 'string' && v.length > 500) throw AppError.validation(`El campo "${k}" es demasiado largo`);
      out[k] = v;
    }
    return out;
  }

  private cleanCredentials(raw: Record<string, unknown> | undefined): Record<string, string> {
    const out: Record<string, string> = {};
    if (!raw) return out;
    const entries = Object.entries(raw);
    if (entries.length > MAX_FIELDS) throw AppError.validation(`Máximo ${MAX_FIELDS} credenciales por ruta`);
    for (const [k, v] of entries) {
      if (!FIELD_NAME.test(k) || FORBIDDEN_SEGMENTS.has(k)) throw AppError.validation(`Nombre de credencial inválido: ${k}`);
      if (typeof v !== 'string' || v.length === 0 || v.length > 2000) {
        throw AppError.validation(`La credencial "${k}" debe ser un texto de 1 a 2000 caracteres`);
      }
      out[k] = v;
    }
    return out;
  }

  private assertNoOverlap(fixed: Record<string, unknown>, credentials: Record<string, unknown>) {
    for (const k of Object.keys(credentials)) {
      if (k in fixed) throw AppError.validation(`"${k}" está como campo fijo y como credencial; deja solo uno`);
    }
  }

  private cleanHeader(raw: string): string {
    const h = raw.trim();
    if (!HEADER_NAME.test(h) || FORBIDDEN_HEADERS.has(h.toLowerCase())) {
      throw AppError.validation('Nombre de cabecera no permitido para el token');
    }
    return h;
  }

  private cleanPrefix(raw: string): string {
    if (/[\r\n\0]/.test(raw)) throw AppError.validation('El prefijo del token no es válido');
    return raw;
  }

  /** Nunca incluye el cifrado: solo los nombres de las credenciales. */
  private publicRoute(
    route: AuthRoute,
    integration: Pick<Integration, 'id' | 'name' | 'status'> & { kind?: IntegrationKind },
    usedBy: number,
  ) {
    const { credentialsCiphertext, ...rest } = route;
    let credentialKeys: string[] = [];
    try {
      credentialKeys = Object.keys(this.tokens.decryptCredentials({ credentialsCiphertext }));
    } catch {
      credentialKeys = [];
    }
    return {
      ...rest,
      credentialKeys,
      hasCredentials: credentialKeys.length > 0,
      usedByOperations: usedBy,
      integration: { id: integration.id, name: integration.name, status: integration.status },
    };
  }
}
