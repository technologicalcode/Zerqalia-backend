import axios, { AxiosError } from 'axios';
import { AuthMethod, Integration } from '@prisma/client';
import { ErrorCodes } from '@zerqalia/shared';
import { AppError } from '../../../common/errors/app-error';
import { SsrfPolicy, assertRedirectTarget, parseIntegrationUrl, resolveAndAssertHost } from '../../../common/ssrf/ssrf';
import { SecretPayload } from '../../integrations/integrations.service';

export class HttpRestAdapter {
  constructor(private readonly policy: SsrfPolicy) {}

  async execute(input: {
    integration: Integration;
    path: string;
    method: 'GET';
    args: Record<string, unknown>;
    secret: SecretPayload | null;
    timeoutMs: number;
    maxResponseBytes: number;
  }): Promise<{ payload: unknown; rowCount: number }> {
    const response = await this.requestGet({
      integration: input.integration,
      path: input.path,
      args: input.args,
      secret: input.secret,
      timeoutMs: input.timeoutMs,
      maxResponseBytes: input.maxResponseBytes,
    });
    const payload = response.data;
    const rows = Array.isArray(payload)
      ? payload.length
      : Array.isArray((payload as { items?: unknown[] })?.items)
        ? (payload as { items: unknown[] }).items.length
        : 1;
    return { payload, rowCount: rows };
  }

  /** GET autenticado para probar conectividad. No sigue redirecciones. */
  async probe(input: {
    integration: Integration;
    path: string;
    secret: SecretPayload | null;
    timeoutMs: number;
    maxResponseBytes: number;
  }): Promise<{ statusCode: number; durationMs: number; contentType: string | null }> {
    const started = Date.now();
    const response = await this.requestGet({
      integration: input.integration,
      path: input.path,
      args: {},
      secret: input.secret,
      timeoutMs: input.timeoutMs,
      maxResponseBytes: input.maxResponseBytes,
    });
    return {
      statusCode: response.status,
      durationMs: Date.now() - started,
      contentType: typeof response.headers['content-type'] === 'string' ? response.headers['content-type'] : null,
    };
  }

  private async requestGet(input: {
    integration: Integration;
    path: string;
    args: Record<string, unknown>;
    secret: SecretPayload | null;
    timeoutMs: number;
    maxResponseBytes: number;
  }) {
    const url = this.buildUrl(input.integration.baseUrl, input.path, input.args);
    await resolveAndAssertHost(url, this.policy);

    const headers: Record<string, string> = { Accept: 'application/json' };
    this.applyAuth(headers, input.integration.authMethod, input.secret, input.integration.authHeaderName);

    try {
      return await axios.request({
        url: url.toString(),
        method: 'GET',
        headers,
        timeout: input.timeoutMs,
        maxContentLength: input.maxResponseBytes,
        maxBodyLength: input.maxResponseBytes,
        maxRedirects: 0,
        validateStatus: (s) => s >= 200 && s < 300,
      });
    } catch (err) {
      if (axios.isAxiosError(err)) {
        const ax = err as AxiosError;
        if (ax.code === 'ECONNABORTED') {
          throw new AppError(ErrorCodes.SOURCE_FAILED, 'Tiempo de espera agotado al contactar la fuente', 504);
        }
        const location = ax.response?.headers?.location;
        if (ax.response && [301, 302, 303, 307, 308].includes(ax.response.status) && location) {
          assertRedirectTarget(location, this.policy);
          throw new AppError(ErrorCodes.SSRF_BLOCKED, 'Redirección HTTP no seguida automáticamente', 400);
        }
        const status = ax.response?.status;
        if (status === 401 || status === 403) {
          throw new AppError(
            ErrorCodes.SOURCE_FAILED,
            `Autenticación rechazada por la fuente (HTTP ${status})`,
            502,
          );
        }
        throw new AppError(
          ErrorCodes.SOURCE_FAILED,
          `La fuente respondió con error${status ? ` HTTP ${status}` : ''}`,
          502,
        );
      }
      throw err;
    }
  }

  private buildUrl(baseUrl: string, path: string, args: Record<string, unknown>): URL {
    const base = parseIntegrationUrl(baseUrl.replace(/\/$/, ''));
    let resolvedPath = path;
    const query: Record<string, string> = {};
    for (const [key, value] of Object.entries(args)) {
      const token = `{${key}}`;
      if (resolvedPath.includes(token)) {
        resolvedPath = resolvedPath.replaceAll(token, encodeURIComponent(String(value)));
      } else if (value !== undefined && value !== null) {
        query[key] = String(value);
      }
    }
    if (!resolvedPath.startsWith('/')) resolvedPath = `/${resolvedPath}`;
    const url = new URL(base.origin + resolvedPath);
    for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
    if (url.origin !== base.origin) {
      throw new AppError(ErrorCodes.SSRF_BLOCKED, 'La ruta no puede cambiar el origen', 400);
    }
    return url;
  }

  private applyAuth(
    headers: Record<string, string>,
    method: AuthMethod,
    secret: SecretPayload | null,
    headerName: string | null,
  ): void {
    if (method === AuthMethod.NONE) return;
    if (!secret) {
      throw new AppError(ErrorCodes.INTEGRATION_INACTIVE, 'La integración no tiene credenciales', 400);
    }
    if (method === AuthMethod.API_KEY && secret.apiKey) {
      headers[headerName || 'X-API-Key'] = secret.apiKey;
    } else if (method === AuthMethod.BEARER && secret.bearerToken) {
      headers.Authorization = `Bearer ${secret.bearerToken}`;
    } else if (method === AuthMethod.BASIC && secret.username) {
      const token = Buffer.from(`${secret.username}:${secret.password ?? ''}`).toString('base64');
      headers.Authorization = `Basic ${token}`;
    }
  }
}
