import axios from 'axios';
import { AuthMethod, EnvironmentName, IntegrationKind, IntegrationStatus } from '@prisma/client';
import { HttpRestAdapter } from './http.adapter';

jest.mock('axios');
const mockedAxios = axios as jest.Mocked<typeof axios>;

const baseIntegration = {
  id: '00000000-0000-4000-8000-000000000099',
  organizationId: '00000000-0000-4000-8000-000000000098',
  name: 'API prueba',
  description: '',
  kind: IntegrationKind.REST,
  baseUrl: 'https://8.8.8.8',
  authMethod: AuthMethod.BEARER,
  authHeaderName: null as string | null,
  allowedHeaders: [],
  timeoutMs: 5000,
  maxResponseBytes: 1_048_576,
  environment: EnvironmentName.DEVELOPMENT,
  status: IntegrationStatus.DRAFT,
  lastTestedAt: null,
  lastTestError: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};

describe('HttpRestAdapter.probe', () => {
  const adapter = new HttpRestAdapter({
    allowPrivateNetworks: false,
    allowInsecureHttp: false,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockedAxios.isAxiosError.mockImplementation(
      (err: unknown) => Boolean(err && typeof err === 'object' && (err as { isAxiosError?: boolean }).isAxiosError),
    );
  });

  it('hace GET autenticado y reporta status/latencia', async () => {
    mockedAxios.request.mockResolvedValue({
      status: 200,
      data: { ok: true },
      headers: { 'content-type': 'application/json' },
    });

    const result = await adapter.probe({
      integration: baseIntegration,
      path: '/health',
      secret: { bearerToken: 'secret-token' },
      timeoutMs: 3000,
      maxResponseBytes: 65_536,
    });

    expect(result.statusCode).toBe(200);
    expect(result.durationMs).toBeGreaterThanOrEqual(0);
    expect(mockedAxios.request).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'https://8.8.8.8/health',
        method: 'GET',
        maxRedirects: 0,
        headers: expect.objectContaining({ Authorization: 'Bearer secret-token' }),
      }),
    );
  });

  it('rechaza autenticación HTTP 401', async () => {
    const err = {
      isAxiosError: true,
      response: { status: 401, headers: {} },
    };
    mockedAxios.request.mockRejectedValue(err);

    await expect(
      adapter.probe({
        integration: baseIntegration,
        path: '/',
        secret: { bearerToken: 'bad' },
        timeoutMs: 3000,
        maxResponseBytes: 65_536,
      }),
    ).rejects.toMatchObject({
      message: expect.stringContaining('Autenticación rechazada'),
    });
  });

  it('bloquea destinos privados', async () => {
    await expect(
      adapter.probe({
        integration: { ...baseIntegration, baseUrl: 'https://127.0.0.1' },
        path: '/health',
        secret: null,
        timeoutMs: 3000,
        maxResponseBytes: 65_536,
      }),
    ).rejects.toMatchObject({ message: expect.stringContaining('bloqueado') });
  });
});
