import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as argon2 from 'argon2';
import { config as loadDotenv } from 'dotenv';
import { resolve } from 'path';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { loadEnv } from '../src/common/config/env';
import { PrismaService } from '../src/common/prisma/prisma.service';

loadDotenv({ path: resolve(__dirname, '../../../.env') });

function uniqueEmail(prefix: string) {
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}@test.zerqalia.app`;
}

describe('ZERQALIA e2e', () => {
  let app: INestApplication;
  const password = 'demo1234x';

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.QUEUE_DRIVER = 'inline';
    process.env.QUEUE_SYNC = 'true';
    process.env.AI_PROVIDER = 'mock';
    process.env.EXPOSE_INVITE_TOKENS = 'true';
    process.env.EXPOSE_VERIFICATION_TOKENS = 'true';
    process.env.ALLOW_PRIVATE_NETWORKS = 'false';
    process.env.ALLOW_INSECURE_HTTP = 'false';
    loadEnv(process.env);

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1', { exclude: ['health', 'health/ready'] });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('health', async () => {
    await request(app.getHttpServer()).get('/health').expect(200);
  });

  it('flujo auth + aislamiento + demo', async () => {
    const emailA = uniqueEmail('a');
    const emailB = uniqueEmail('b');

    const regA = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ name: 'Ada', email: emailA, password, organizationName: 'Org A' })
      .expect(201);
    const tokenA = regA.body.accessToken as string;
    const orgA = regA.body.organization.id as string;

    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: emailA, password })
      .expect(201);
    expect(login.body.accessToken).toBeDefined();

    const refreshed = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: login.body.refreshToken })
      .expect(201);
    expect(refreshed.body.accessToken).toBeDefined();

    await request(app.getHttpServer())
      .post('/api/v1/auth/logout')
      .send({ refreshToken: refreshed.body.refreshToken })
      .expect(201);

    const me = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(me.body.user.email).toBe(emailA);
    expect(JSON.stringify(me.body)).not.toMatch(/passwordHash|ciphertext|bearerToken/);

    const regB = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ name: 'Bea', email: emailB, password, organizationName: 'Org B' })
      .expect(201);
    const tokenB = regB.body.accessToken as string;
    const orgB = regB.body.organization.id as string;

    await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgA}`)
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(404);

    const viewerInvite = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgA}/members`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ email: uniqueEmail('view'), role: 'VIEWER' })
      .expect(201);
    const viewer = await request(app.getHttpServer())
      .post('/api/v1/auth/accept-invitation')
      .send({
        token: viewerInvite.body.inviteToken,
        name: 'Viewer',
        password,
        email: viewerInvite.body.email,
      })
      .expect(201);

    const blocked = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgA}/integrations`)
      .set('Authorization', `Bearer ${viewer.body.accessToken}`)
      .send({
        name: 'No',
        baseUrl: 'https://example.com',
        authMethod: 'NONE',
      });
    expect(blocked.status).toBe(403);

    const ssrf = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgA}/integrations`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        name: 'Evil',
        baseUrl: 'https://127.0.0.1/secret',
        authMethod: 'NONE',
      });
    expect(ssrf.status).toBeGreaterThanOrEqual(400);

    const norte = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgA}/integrations`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        name: 'Clínica Norte (demostración)',
        description: 'Demo',
        kind: 'DEMO_REST',
        baseUrl: 'demo://clinica-norte',
        authMethod: 'NONE',
        environment: 'DEMO',
      })
      .expect(201);
    expect(JSON.stringify(norte.body)).not.toMatch(/ciphertext|apiKey/);

    const sur = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgA}/integrations`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        name: 'Clínica Sur (demostración)',
        kind: 'DEMO_REST',
        baseUrl: 'demo://clinica-sur',
        authMethod: 'NONE',
        environment: 'DEMO',
      })
      .expect(201);

    await request(app.getHttpServer())
      .post(`/api/v1/integrations/${norte.body.id}/test`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(201);

    const schema = {
      type: 'object',
      additionalProperties: false,
      required: ['from', 'to'],
      properties: {
        from: { type: 'string', format: 'date' },
        to: { type: 'string', format: 'date' },
      },
    };

    const opN = await request(app.getHttpServer())
      .post(`/api/v1/integrations/${norte.body.id}/operations`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        name: 'Atenciones Norte',
        httpMethod: 'GET',
        path: '/atenciones',
        argumentSchema: schema,
      })
      .expect(201);

    const opS = await request(app.getHttpServer())
      .post(`/api/v1/integrations/${sur.body.id}/operations`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        name: 'Atenciones Sur',
        httpMethod: 'GET',
        path: '/atenciones',
        argumentSchema: schema,
      })
      .expect(201);

    for (const op of [opN.body, opS.body]) {
      const ctx = await request(app.getHttpServer())
        .post(`/api/v1/operations/${op.id}/contexts`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({
          purpose: 'Consultar atenciones de demostración',
          functionalDescription: 'Devuelve atenciones ficticias por rango de fechas para la demo de ZERQALIA.',
        })
        .expect(201);
      await request(app.getHttpServer())
        .post(`/api/v1/contexts/${ctx.body.id}/approve`)
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(201);
      await request(app.getHttpServer())
        .patch(`/api/v1/operations/${op.id}`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ enabled: true, lifecycle: 'ENABLED' })
        .expect(200);
    }

    const foreign = await request(app.getHttpServer())
      .get(`/api/v1/integrations/${norte.body.id}`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect(foreign.status).toBe(404);

    const conv = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${orgA}/conversations`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ title: 'Comparación' })
      .expect(201);

    const asked = await request(app.getHttpServer())
      .post(`/api/v1/conversations/${conv.body.id}/messages`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        content:
          'Compara las atenciones de este mes con el mes anterior y genera un Excel con las diferencias',
      })
      .expect(201);

    const executionId = asked.body.executionId as string;
    const execution = await request(app.getHttpServer())
      .get(`/api/v1/executions/${executionId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);

    expect(['SUCCEEDED', 'PARTIAL']).toContain(execution.body.status);
    expect(execution.body.explanation).toBeTruthy();
    expect(execution.body.explanation).not.toMatch(/invent/i);
    expect(JSON.stringify(execution.body)).not.toMatch(/ciphertext|ENCRYPTION_KEY/);

    const reports = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgA}/reports`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(reports.body.length).toBeGreaterThan(0);
    const reportId = reports.body[0].id as string;

    const stolen = await request(app.getHttpServer())
      .get(`/api/v1/reports/${reportId}/download`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect([403, 404]).toContain(stolen.status);

    const download = await request(app.getHttpServer())
      .get(`/api/v1/reports/${reportId}/download`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(download.header['content-type']).toMatch(/spreadsheet|octet/);

    const usage = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgA}/usage`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
    expect(usage.body.limits).toBeDefined();

    expect(orgB).toBeTruthy();
  }, 90_000);

  it('bootstrap demo deja operaciones habilitadas con contexto aprobado', async () => {
    const email = uniqueEmail('demo-boot');
    const reg = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ name: 'Demo Boot', email, password, organizationName: 'Org Demo Boot' })
      .expect(201);
    const token = reg.body.accessToken as string;
    const organizationId = reg.body.organization.id as string;

    const boot = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${organizationId}/integrations/demo/bootstrap`)
      .set('Authorization', `Bearer ${token}`)
      .expect(201);

    expect(boot.body.ok).toBe(true);
    expect(boot.body.integrations.length).toBeGreaterThanOrEqual(2);
    expect(boot.body.operationIds.length).toBeGreaterThanOrEqual(2);

    const ops = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${organizationId}/operations`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    const enabled = (ops.body as Array<{ enabled: boolean; contexts?: unknown[] }>).filter(
      (op) => op.enabled && op.contexts && op.contexts.length > 0,
    );
    expect(enabled.length).toBeGreaterThanOrEqual(2);

    const again = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${organizationId}/integrations/demo/bootstrap`)
      .set('Authorization', `Bearer ${token}`)
      .expect(201);
    expect(again.body.created).toBe(false);

    const conv = await request(app.getHttpServer())
      .post(`/api/v1/organizations/${organizationId}/conversations`)
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'Demo boot' })
      .expect(201);

    const asked = await request(app.getHttpServer())
      .post(`/api/v1/conversations/${conv.body.id}/messages`)
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'Compara las atenciones de este mes con el mes anterior' })
      .expect(201);

    const execution = await request(app.getHttpServer())
      .get(`/api/v1/executions/${asked.body.executionId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(['SUCCEEDED', 'PARTIAL']).toContain(execution.body.status);
  }, 90_000);

  it('no permite gastar la misma cuota dos veces en paralelo', async () => {
    const { UsageService } = await import('../src/modules/usage/usage.service');
    const usage = app.get(UsageService);
    const email = uniqueEmail('quota');
    const reg = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ name: 'Quota', email, password, organizationName: 'Org Quota' })
      .expect(201);
    const organizationId = reg.body.organization.id as string;
    await usage.reserve({
      organizationId,
      metric: 'EXECUTIONS',
      amount: 198,
      description: 'llenar periodo',
    });
    const results = await Promise.allSettled([
      usage.reserve({ organizationId, metric: 'EXECUTIONS', amount: 2, description: 'a' }),
      usage.reserve({ organizationId, metric: 'EXECUTIONS', amount: 2, description: 'b' }),
    ]);
    const fulfilled = results.filter((r) => r.status === 'fulfilled').length;
    const rejected = results.filter((r) => r.status === 'rejected').length;
    expect(fulfilled).toBe(1);
    expect(rejected).toBe(1);
  });

  it('registra empresa con onboarding, OWNER, plan starter y verificación', async () => {
    const email = uniqueEmail('onboard');
    const prisma = app.get(PrismaService);
    const beforeUsers = await prisma.user.count({ where: { email } });

    const invalid = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ admin: { name: 'A', email: 'mal', password: '123', acceptTerms: true } })
      .expect(400);
    expect(JSON.stringify(invalid.body)).not.toMatch(/passwordHash|ciphertext/);

    const created = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .set('Idempotency-Key', `reg-${email}`)
      .send({
        company: {
          name: 'Clínica Andina',
          countryCode: 'PE',
          timezone: 'America/Lima',
          industry: 'salud',
        },
        admin: {
          name: 'Ada Lovelace',
          email,
          password,
          acceptTerms: true,
        },
      })
      .expect(201);

    expect(created.body.organization.onboardingStatus).toBe('INTEGRATION_PENDING');
    expect(created.body.organization.status).toBe('ONBOARDING');
    expect(created.body.user.emailVerified).toBe(false);
    expect(created.body.verificationToken).toBeDefined();
    expect(JSON.stringify(created.body)).not.toMatch(/passwordHash|ciphertext|tokenHash/);

    const user = await prisma.user.findUnique({ where: { email } });
    expect(user).toBeTruthy();
    expect(user!.passwordHash).not.toBe(password);
    expect(await argon2.verify(user!.passwordHash, password)).toBe(true);

    const member = await prisma.organizationMember.findFirst({
      where: { organizationId: created.body.organization.id, userId: user!.id },
    });
    expect(member?.role).toBe('OWNER');

    const sub = await prisma.organizationSubscription.findUnique({
      where: { organizationId: created.body.organization.id },
      include: { plan: true },
    });
    expect(sub?.plan.code).toBe('starter');

    const replay = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .set('Idempotency-Key', `reg-${email}`)
      .send({
        company: { name: 'Clínica Andina', countryCode: 'PE', timezone: 'America/Lima' },
        admin: { name: 'Ada Lovelace', email, password, acceptTerms: true },
      })
      .expect(201);
    expect(replay.body.organization.id).toBe(created.body.organization.id);
    expect(await prisma.user.count({ where: { email } })).toBe(beforeUsers + 1);

    const duplicate = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({
        name: 'Otra',
        email,
        password,
        organizationName: 'Otra org',
      })
      .expect(409);
    expect(duplicate.body.error.code).toBe('CONFLICT');

    const concurrentEmail = uniqueEmail('race');
    const passwordHash = await argon2.hash(password);
    const racing = await Promise.allSettled([
      prisma.user.create({ data: { email: concurrentEmail, name: 'Uno', passwordHash } }),
      prisma.user.create({ data: { email: concurrentEmail, name: 'Dos', passwordHash } }),
    ]);
    expect(racing.filter((item) => item.status === 'fulfilled')).toHaveLength(1);
    expect(racing.filter((item) => item.status === 'rejected')).toHaveLength(1);
    expect(await prisma.user.count({ where: { email: concurrentEmail } })).toBe(1);

    await request(app.getHttpServer())
      .post('/api/v1/auth/verify-email')
      .send({ token: created.body.verificationToken })
      .expect(201);

    const token = created.body.accessToken as string;
    const orgId = created.body.organization.id as string;
    const onboarding = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgId}/onboarding`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(onboarding.body.steps.company).toBe(true);
    expect(onboarding.body.steps.admin).toBe(true);
    expect(onboarding.body.steps.integration).toBe(false);
    expect(onboarding.body.canSkipIntegration).toBe(true);

    const skipped = await request(app.getHttpServer())
      .patch(`/api/v1/organizations/${orgId}/onboarding`)
      .set('Authorization', `Bearer ${token}`)
      .send({ action: 'skip_integration' })
      .expect(200);
    expect(skipped.body.onboardingStatus).toBe('COMPLETED');
    expect(skipped.body.organizationStatus).toBe('ACTIVE');
    expect(await prisma.integration.count({ where: { organizationId: orgId } })).toBe(0);

    const emailB = uniqueEmail('other');
    const other = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ name: 'Bea', email: emailB, password, organizationName: 'Org B' })
      .expect(201);
    await request(app.getHttpServer())
      .get(`/api/v1/organizations/${orgId}/onboarding`)
      .set('Authorization', `Bearer ${other.body.accessToken}`)
      .expect(404);
    await request(app.getHttpServer())
      .patch(`/api/v1/organizations/${orgId}/onboarding`)
      .set('Authorization', `Bearer ${other.body.accessToken}`)
      .send({ action: 'skip_integration' })
      .expect(404);

    const privileged = await request(app.getHttpServer())
      .patch(`/api/v1/organizations/${orgId}/onboarding`)
      .set('Authorization', `Bearer ${token}`)
      .send({ action: 'COMPLETED' });
    expect(privileged.status).toBeGreaterThanOrEqual(400);
  }, 60_000);
});

