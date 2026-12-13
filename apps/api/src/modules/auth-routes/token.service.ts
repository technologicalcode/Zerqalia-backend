import { Injectable } from '@nestjs/common';
import { AuthBodyFormat, AuthRoute, HttpMethod, Integration, IntegrationKind, IntegrationStatus } from '@prisma/client';
import { ErrorCodes } from '@zerqalia/shared';
import { AppConfigService } from '../../common/config/app-config.service';
import { EncryptionService } from '../../common/crypto/encryption.service';
import { AppError } from '../../common/errors/app-error';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AppliedAuth, HttpRestAdapter, SourceAuthRejected } from '../execution/adapters/http.adapter';
import { getByPath } from '../execution/response-reader';
import type { SecretPayload } from '../integrations/integrations.service';

export type AuthRouteWithIntegration = AuthRoute & { integration: Integration };

const MAX_TOKEN_LENGTH = 8192;
const SKEW_SECONDS = 15;
const MIN_TTL = 30;
const MAX_TTL = 86_400;

interface CachedToken {
  token: string;
  expiresAt: number;
}

export interface LoginResult {
  token: string;
  ttlSeconds: number;
  statusCode: number;
  durationMs: number;
}

/**
 * Obtiene y reutiliza tokens de las rutas de autenticación de la empresa.
 * La caché vive en memoria de este proceso (nunca en la base de datos ni en
 * respuestas de la API) y se descarta sola al cambiar la configuración de la ruta.
 */
@Injectable()
export class TokenService {
  private readonly cache = new Map<string, CachedToken>();
  private readonly inflight = new Map<string, Promise<LoginResult>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly encryption: EncryptionService,
    private readonly config: AppConfigService,
  ) {}

  /** Descifra las credenciales de la ruta. Solo para uso interno. */
  decryptCredentials(route: Pick<AuthRoute, 'credentialsCiphertext'>): Record<string, string> {
    if (!route.credentialsCiphertext) return {};
    return JSON.parse(this.encryption.decrypt(route.credentialsCiphertext)) as Record<string, string>;
  }

  async loadRoute(organizationId: string, authRouteId: string): Promise<AuthRouteWithIntegration> {
    // Siempre con la organización: una ruta de otra empresa no existe para esta.
    const route = await this.prisma.authRoute.findFirst({
      where: { id: authRouteId, organizationId },
      include: { integration: true },
    });
    if (!route) {
      throw new AppError(ErrorCodes.AUTH_ROUTE_INVALID, 'La ruta de autenticación no existe en tu empresa', 400);
    }
    return route;
  }

  /** Cabecera de autenticación lista para usar (con renovación una vez si la fuente rechaza el token). */
  async authFor(organizationId: string, authRouteId: string): Promise<AppliedAuth> {
    const route = await this.loadRoute(organizationId, authRouteId);
    if (!route.enabled || route.integration.status === IntegrationStatus.DISABLED) {
      throw new AppError(
        ErrorCodes.AUTH_ROUTE_INVALID,
        `La ruta de autenticación "${route.name}" está desactivada`,
        400,
      );
    }
    const header = route.tokenHeader;
    const prefix = route.tokenPrefix;
    let token = await this.getToken(route);
    const key = this.key(route);
    return {
      header,
      value: `${prefix}${token}`,
      refresh: async () => {
        // Si otra consulta ya renovó el token, se usa ese en vez de pedir otro.
        const cached = this.cache.get(key);
        if (cached && cached.token !== token && cached.expiresAt > Date.now()) {
          token = cached.token;
        } else {
          this.cache.delete(key);
          token = await this.getToken(route);
        }
        return { header, value: `${prefix}${token}` };
      },
    };
  }

  /** Token vigente: de la caché o recién pedido. */
  async getToken(route: AuthRouteWithIntegration): Promise<string> {
    const key = this.key(route);
    const hit = this.cache.get(key);
    if (hit && hit.expiresAt > Date.now()) return hit.token;
    const result = await this.dedupe(key, () => this.login(route));
    return result.token;
  }

  /** Pide un token nuevo ignorando la caché (prueba de la ruta). */
  async loginFresh(route: AuthRouteWithIntegration): Promise<LoginResult> {
    const key = this.key(route);
    this.cache.delete(key);
    return this.dedupe(key, () => this.login(route));
  }

  invalidate(routeId: string): void {
    for (const k of this.cache.keys()) if (k.startsWith(`${routeId}:`)) this.cache.delete(k);
  }

  /** Cambia cuando cambia algo que afecta al token: así no se reutiliza uno de otra configuración. */
  private key(route: AuthRouteWithIntegration): string {
    const fingerprint = this.encryption.hashToken(
      JSON.stringify([
        route.httpMethod,
        route.path,
        route.bodyFormat,
        route.staticFields,
        route.credentialsCiphertext,
        route.tokenPath,
        route.expiresInPath,
        route.ttlSeconds,
        route.integration.baseUrl,
      ]),
    );
    return `${route.id}:${fingerprint}`;
  }

  /** Evita que varias consultas simultáneas pidan el mismo token varias veces. */
  private dedupe(key: string, fn: () => Promise<LoginResult>): Promise<LoginResult> {
    const pending = this.inflight.get(key);
    if (pending) return pending;
    const p = fn().finally(() => this.inflight.delete(key));
    this.inflight.set(key, p);
    return p;
  }

  private async login(route: AuthRouteWithIntegration): Promise<LoginResult> {
    if (route.integration.kind === IntegrationKind.DEMO_REST) {
      throw new AppError(ErrorCodes.AUTH_ROUTE_INVALID, 'Una fuente de demostración no tiene ruta de autenticación', 400);
    }
    const credentials = this.decryptCredentials(route);
    const staticFields = (route.staticFields ?? {}) as Record<string, unknown>;
    const fields: Record<string, string> = {};
    for (const [k, v] of Object.entries(staticFields)) fields[k] = String(v);
    for (const [k, v] of Object.entries(credentials)) fields[k] = String(v);

    const secret = await this.loadSourceSecret(route.integrationId);
    const http = new HttpRestAdapter(this.config.ssrfPolicy);
    let res: Awaited<ReturnType<HttpRestAdapter['authenticate']>>;
    try {
      res = await http.authenticate({
        integration: route.integration,
        method: route.httpMethod === HttpMethod.GET ? 'GET' : 'POST',
        path: route.path,
        format: route.bodyFormat === AuthBodyFormat.FORM ? 'form' : 'json',
        fields,
        secret,
        timeoutMs: route.integration.timeoutMs,
        maxResponseBytes: route.integration.maxResponseBytes,
      });
    } catch (err) {
      if (err instanceof SourceAuthRejected) {
        throw new AppError(
          ErrorCodes.SOURCE_FAILED,
          `La ruta de autenticación "${route.name}" rechazó las credenciales (HTTP ${err.httpStatus})`,
          502,
        );
      }
      if (err instanceof AppError) {
        throw new AppError(
          err.code,
          this.scrub(`Ruta de autenticación "${route.name}": ${err.message}`, credentials),
          err.status,
        );
      }
      throw err;
    }

    const raw = getByPath(res.data, route.tokenPath);
    if (typeof raw !== 'string' || raw.trim() === '') {
      throw new AppError(
        ErrorCodes.SOURCE_FAILED,
        `La ruta de autenticación "${route.name}" respondió, pero no se encontró el token en "${route.tokenPath}"`,
        502,
      );
    }
    const token = raw.trim();
    if (token.length > MAX_TOKEN_LENGTH || /[\r\n\0]/.test(token) || /[\r\n\0]/.test(route.tokenPrefix)) {
      throw new AppError(ErrorCodes.SOURCE_FAILED, 'El token recibido no es válido para usarlo en una cabecera', 502);
    }
    let ttl = route.ttlSeconds;
    if (route.expiresInPath) {
      const fromResponse = Number(getByPath(res.data, route.expiresInPath));
      if (Number.isFinite(fromResponse) && fromResponse > 0) ttl = fromResponse;
    }
    ttl = Math.min(Math.max(Math.round(ttl), MIN_TTL), MAX_TTL);
    this.cache.set(this.key(route), {
      token,
      expiresAt: Date.now() + Math.max(ttl - SKEW_SECONDS, 5) * 1000,
    });
    return { token, ttlSeconds: ttl, statusCode: res.status, durationMs: res.durationMs };
  }

  /** Credencial estática de la fuente (por si el login también la exige). */
  private async loadSourceSecret(integrationId: string): Promise<SecretPayload | null> {
    const secret = await this.prisma.integrationSecret.findFirst({
      where: { integrationId },
      orderBy: { createdAt: 'desc' },
    });
    if (!secret) return null;
    return JSON.parse(this.encryption.decrypt(secret.ciphertext)) as SecretPayload;
  }

  /** Quita cualquier valor de credencial que pudiera aparecer en un mensaje. */
  private scrub(message: string, credentials: Record<string, string>): string {
    let out = this.encryption.redact(message);
    for (const v of Object.values(credentials)) {
      if (typeof v === 'string' && v.length > 3) out = out.split(v).join('[REDACTED]');
    }
    return out.slice(0, 400);
  }
}
