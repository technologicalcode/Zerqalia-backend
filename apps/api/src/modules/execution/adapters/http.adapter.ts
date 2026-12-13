import axios, { AxiosError, AxiosResponse } from 'axios';
import { AuthMethod, Integration } from '@prisma/client';
import { ErrorCodes } from '@zerqalia/shared';
import { AppError } from '../../../common/errors/app-error';
import { SsrfPolicy, assertRedirectTarget, parseIntegrationUrl, resolveAndAssertHost } from '../../../common/ssrf/ssrf';
import { SecretPayload } from '../../integrations/integrations.service';
import { extractRows } from '../result-normalizer';

/** Cabecera con el token obtenido de una ruta de autenticación. */
export interface AppliedAuth {
  header: string;
  value: string;
  refresh?: () => Promise<{ header: string; value: string }>;
}

/** La fuente respondió 401/403: permite reintentar una vez con un token nuevo. */
export class SourceAuthRejected extends AppError {
  constructor(public readonly httpStatus: number) {
    super(ErrorCodes.SOURCE_FAILED, `Autenticación rechazada por la fuente (HTTP ${httpStatus})`, 502);
  }
}

export class HttpRestAdapter {
  constructor(private readonly policy: SsrfPolicy) {}

  async execute(input: {
    integration: Integration;
    path: string;
    method: 'GET';
    args: Record<string, unknown>;
    secret: SecretPayload | null;
    auth?: AppliedAuth;
    timeoutMs: number;
    maxResponseBytes: number;
  }): Promise<{ payload: unknown; rowCount: number }> {
    const response = await this.requestGet({
      integration: input.integration,
      path: input.path,
      args: input.args,
      secret: input.secret,
      auth: input.auth,
      timeoutMs: input.timeoutMs,
      maxResponseBytes: input.maxResponseBytes,
    });
    const payload = response.data;
    return { payload, rowCount: extractRows(payload).length };
  }

  async probe(input: {
    integration: Integration;
    path: string;
    secret: SecretPayload | null;
    auth?: AppliedAuth;
    timeoutMs: number;
    maxResponseBytes: number;
  }): Promise<{ statusCode: number; durationMs: number; contentType: string | null }> {
    const started = Date.now();
    const response = await this.requestGet({
      integration: input.integration,
      path: input.path,
      args: {},
      secret: input.secret,
      auth: input.auth,
      timeoutMs: input.timeoutMs,
      maxResponseBytes: input.maxResponseBytes,
    });
    return {
      statusCode: response.status,
      durationMs: Date.now() - started,
      contentType: typeof response.headers['content-type'] === 'string' ? response.headers['content-type'] : null,
    };
  }

  /** Login contra la fuente para obtener JSON con el token. */
  async authenticate(input: {
    integration: Integration;
    method: 'GET' | 'POST';
    path: string;
    format: 'json' | 'form';
    fields: Record<string, string>;
    secret: SecretPayload | null;
    timeoutMs: number;
    maxResponseBytes: number;
  }): Promise<{ status: number; data: unknown; durationMs: number }> {
    const started = Date.now();
    const response =
      input.method === 'GET'
        ? await this.requestGet({
            integration: input.integration,
            path: input.path,
            args: input.fields,
            secret: input.secret,
            timeoutMs: input.timeoutMs,
            maxResponseBytes: Math.min(input.maxResponseBytes, 65_536),
          })
        : await this.requestPost({
            integration: input.integration,
            path: input.path,
            fields: input.fields,
            format: input.format,
            secret: input.secret,
            timeoutMs: input.timeoutMs,
            maxResponseBytes: Math.min(input.maxResponseBytes, 65_536),
          });
    if (typeof response.data !== 'object' || response.data === null) {
      throw new AppError(ErrorCodes.SOURCE_FAILED, 'La ruta de autenticación no devolvió JSON', 502);
    }
    return { status: response.status, data: response.data, durationMs: Date.now() - started };
  }

  private async requestGet(input: {
    integration: Integration;
    path: string;
    args: Record<string, unknown>;
    secret: SecretPayload | null;
    auth?: AppliedAuth;
    timeoutMs: number;
    maxResponseBytes: number;
  }) {
    const url = this.buildUrl(input.integration.baseUrl, input.path, input.args);
    await resolveAndAssertHost(url, this.policy);

    const headers: Record<string, string> = { Accept: 'application/json' };
    this.applyIntegrationAuth(headers, input.integration.authMethod, input.secret, input.integration.authHeaderName);
    if (input.auth) headers[input.auth.header] = input.auth.value;

    return this.send(url, 'GET', headers, undefined, input.timeoutMs, input.maxResponseBytes, input.auth);
  }

  private async requestPost(input: {
    integration: Integration;
    path: string;
    fields: Record<string, string>;
    format: 'json' | 'form';
    secret: SecretPayload | null;
    timeoutMs: number;
    maxResponseBytes: number;
  }) {
    const base = parseIntegrationUrl(input.integration.baseUrl.replace(/\/$/, ''));
    let resolvedPath = input.path.startsWith('/') ? input.path : `/${input.path}`;
    const prefix = base.pathname.replace(/\/$/, '');
    const url = new URL(base.origin + prefix + resolvedPath);
    if (url.origin !== base.origin) {
      throw new AppError(ErrorCodes.SSRF_BLOCKED, 'La ruta no puede cambiar el origen', 400);
    }
    await resolveAndAssertHost(url, this.policy);

    const headers: Record<string, string> = { Accept: 'application/json' };
    let body: string;
    if (input.format === 'form') {
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
      const form = new URLSearchParams();
      for (const [k, v] of Object.entries(input.fields)) form.set(k, v);
      body = form.toString();
    } else {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(input.fields);
    }
    this.applyIntegrationAuth(headers, input.integration.authMethod, input.secret, input.integration.authHeaderName);

    return this.send(url, 'POST', headers, body, input.timeoutMs, input.maxResponseBytes);
  }

  private async send(
    url: URL,
    method: 'GET' | 'POST',
    headers: Record<string, string>,
    data: string | undefined,
    timeoutMs: number,
    maxResponseBytes: number,
    auth?: AppliedAuth,
  ): Promise<AxiosResponse> {
    try {
      return await axios.request({
        url: url.toString(),
        method,
        headers,
        data,
        timeout: timeoutMs,
        maxContentLength: maxResponseBytes,
        maxBodyLength: maxResponseBytes,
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
          if (auth?.refresh) {
            const fresh = await auth.refresh();
            headers[fresh.header] = fresh.value;
            return this.send(url, method, headers, data, timeoutMs, maxResponseBytes);
          }
          throw new SourceAuthRejected(status);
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
    const prefix = base.pathname.replace(/\/$/, '');
    const url = new URL(base.origin + prefix + resolvedPath);
    for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
    if (url.origin !== base.origin) {
      throw new AppError(ErrorCodes.SSRF_BLOCKED, 'La ruta no puede cambiar el origen', 400);
    }
    return url;
  }

  private applyIntegrationAuth(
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