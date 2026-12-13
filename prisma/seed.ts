import {
  AuthMethod,
  ContextStatus,
  EnvironmentName,
  HttpMethod,
  IntegrationKind,
  IntegrationStatus,
  MemberStatus,
  OperationLifecycle,
  OnboardingStatus,
  OrganizationRole,
  OrganizationStatus,
  PrismaClient,
} from '@prisma/client';
import * as argon2 from 'argon2';
import { config } from 'dotenv';
import { resolve } from 'path';

config({ path: resolve(__dirname, '../.env') });

const prisma = new PrismaClient();

const argumentSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['from', 'to'],
  properties: {
    from: { type: 'string', format: 'date', description: 'Fecha inicial inclusive (YYYY-MM-DD)' },
    to: { type: 'string', format: 'date', description: 'Fecha final inclusive (YYYY-MM-DD)' },
  },
};

async function upsertPlan() {
  const starter = await prisma.plan.upsert({
    where: { code: 'starter' },
    update: {},
    create: {
      code: 'starter',
      name: 'Starter',
      description: 'Plan inicial de ZERQALIA',
      features: { excel: true, pdf: true, ask: true },
      limits: {
        create: [
          { metric: 'USERS', limitValue: 8 },
          { metric: 'INTEGRATIONS', limitValue: 30 },
          { metric: 'OPERATIONS', limitValue: 200 },
          { metric: 'EXECUTIONS', limitValue: 200 },
          { metric: 'TOKENS', limitValue: 500000 },
          { metric: 'REPORTS', limitValue: 40 },
          { metric: 'RESULT_BYTES', limitValue: 2000000 },
        ],
      },
    },
  });
  await prisma.plan.upsert({
    where: { code: 'business' },
    update: {},
    create: {
      code: 'business',
      name: 'Business',
      description: 'Plan para equipos',
      features: { excel: true, pdf: true, ask: true },
      limits: {
        create: [
          { metric: 'USERS', limitValue: 50 },
          { metric: 'INTEGRATIONS', limitValue: 25 },
          { metric: 'OPERATIONS', limitValue: 200 },
          { metric: 'EXECUTIONS', limitValue: 2000 },
          { metric: 'TOKENS', limitValue: 5000000 },
          { metric: 'REPORTS', limitValue: 400 },
          { metric: 'RESULT_BYTES', limitValue: 10000000 },
        ],
      },
    },
  });
  return starter;
}

async function upsertUser(email: string, name: string, password: string) {
  const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
  return prisma.user.upsert({
    where: { email },
    update: { name, passwordHash, emailVerifiedAt: new Date(), termsAcceptedAt: new Date(), termsVersion: 'v1' },
    create: {
      email,
      name,
      passwordHash,
      emailVerifiedAt: new Date(),
      termsAcceptedAt: new Date(),
      termsVersion: 'v1',
    },
  });
}

async function upsertOrg(slug: string, name: string, ownerId: string, planId: string) {
  const org = await prisma.organization.upsert({
    where: { slug },
    update: {
      name,
      countryCode: 'PE',
      timezone: 'America/Lima',
      status: OrganizationStatus.ACTIVE,
      onboardingStatus: OnboardingStatus.COMPLETED,
    },
    create: {
      slug,
      name,
      countryCode: 'PE',
      timezone: 'America/Lima',
      status: OrganizationStatus.ACTIVE,
      onboardingStatus: OnboardingStatus.COMPLETED,
    },
  });
  await prisma.organizationMember.upsert({
    where: { organizationId_userId: { organizationId: org.id, userId: ownerId } },
    update: { role: OrganizationRole.OWNER, status: MemberStatus.ACTIVE },
    create: {
      organizationId: org.id,
      userId: ownerId,
      role: OrganizationRole.OWNER,
      status: MemberStatus.ACTIVE,
    },
  });
  const periodStart = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1));
  const periodEnd = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1, 1));
  await prisma.organizationSubscription.upsert({
    where: { organizationId: org.id },
    update: { planId },
    create: { organizationId: org.id, planId, periodStart, periodEnd },
  });
  return org;
}

async function seedDemoClinic(orgId: string, userId: string) {
  const norte = await prisma.integration.upsert({
    where: { id: '00000000-0000-4000-8000-000000000001' },
    update: { organizationId: orgId, status: IntegrationStatus.ACTIVE },
    create: {
      id: '00000000-0000-4000-8000-000000000001',
      organizationId: orgId,
      name: 'Clínica Norte (demostración)',
      description: 'Fuente REST simulada. No es un sistema clínico real.',
      kind: IntegrationKind.DEMO_REST,
      baseUrl: 'demo://clinica-norte',
      authMethod: AuthMethod.NONE,
      allowedHeaders: [],
      environment: EnvironmentName.DEMO,
      status: IntegrationStatus.ACTIVE,
      lastTestedAt: new Date(),
    },
  });
  const sur = await prisma.integration.upsert({
    where: { id: '00000000-0000-4000-8000-000000000002' },
    update: { organizationId: orgId, status: IntegrationStatus.ACTIVE },
    create: {
      id: '00000000-0000-4000-8000-000000000002',
      organizationId: orgId,
      name: 'Clínica Sur (demostración)',
      description: 'Fuente REST simulada. No es un sistema clínico real.',
      kind: IntegrationKind.DEMO_REST,
      baseUrl: 'demo://clinica-sur',
      authMethod: AuthMethod.NONE,
      allowedHeaders: [],
      environment: EnvironmentName.DEMO,
      status: IntegrationStatus.ACTIVE,
      lastTestedAt: new Date(),
    },
  });

  await seedOperation({
    id: '00000000-0000-4000-8000-000000000011',
    orgId,
    integrationId: norte.id,
    userId,
    name: 'Atenciones Clínica Norte',
    slug: 'atenciones-norte',
    sourceSystem: 'Clínica Norte (demostración)',
  });
  await seedOperation({
    id: '00000000-0000-4000-8000-000000000012',
    orgId,
    integrationId: sur.id,
    userId,
    name: 'Atenciones Clínica Sur',
    slug: 'atenciones-sur',
    sourceSystem: 'Clínica Sur (demostración)',
  });
}

async function seedOperation(input: {
  id: string;
  orgId: string;
  integrationId: string;
  userId: string;
  name: string;
  slug: string;
  sourceSystem: string;
}) {
  const operation = await prisma.operation.upsert({
    where: { id: input.id },
    update: {
      organizationId: input.orgId,
      enabled: true,
      lifecycle: OperationLifecycle.ENABLED,
    },
    create: {
      id: input.id,
      organizationId: input.orgId,
      integrationId: input.integrationId,
      name: input.name,
      slug: input.slug,
      description: 'Consulta de atenciones del periodo indicado. Fuente de demostración.',
      httpMethod: HttpMethod.GET,
      path: '/atenciones',
      argumentSchema,
      lifecycle: OperationLifecycle.ENABLED,
      enabled: true,
    },
  });

  const existing = await prisma.operationContextVersion.findFirst({
    where: { operationId: operation.id, version: 1 },
  });
  if (!existing) {
    await prisma.operationContextVersion.create({
      data: {
        organizationId: input.orgId,
        operationId: operation.id,
        version: 1,
        status: ContextStatus.APPROVED,
        purpose: 'Consultar atenciones ambulatorias de la clínica de demostración',
        functionalDescription:
          'Devuelve las atenciones del rango from/to. Cada fila es una atención con especialidad, médico y estado. Los nombres son ficticios.',
        sourceSystem: input.sourceSystem,
        businessRules: 'Solo lectura. No incluye datos reales de pacientes.',
        fieldDefinitions: {
          fecha: 'Fecha de la atención (YYYY-MM-DD)',
          especialidad: 'Especialidad médica',
          medico: 'Profesional (dato ficticio)',
          estado: 'confirmada | pendiente | programada | cancelada',
        },
        examples: { from: '2026-09-01', to: '2026-09-30' },
        restrictions: 'Uso exclusivo de demostración',
        relatedOperations: [],
        authorizedRoles: ['OWNER', 'ADMIN', 'ANALYST'],
        createdById: input.userId,
        approvedById: input.userId,
        approvedAt: new Date(),
      },
    });
  }
}

async function main() {
  const plan = await upsertPlan();
  const demo = await upsertUser('demo@zerqalia.app', 'Ana Demo', 'demo1234');
  const clinicDemo = await upsertUser('clinica-demo@zerqalia.app', 'Admin Clínica Demo', 'demo1234');
  const other = await upsertUser('otro@zerqalia.app', 'Otro Tenant', 'otro1234');
  await upsertOrg('clinica-demo', 'Clínica Demo', demo.id, plan.id);
  const orgClinicApi = await upsertOrg('clinica-api-demo', 'Clínica API Demo', clinicDemo.id, plan.id);
  await upsertOrg('otra-empresa', 'Otra Empresa', other.id, plan.id);
  await seedDemoClinic(orgClinicApi.id, clinicDemo.id);
  console.log(
    'Seed listo.\n' +
      '  Cuenta PDF/demo: clinica-demo@zerqalia.app / demo1234 (fuentes DEMO_REST)\n' +
      '  Cuenta vacía: demo@zerqalia.app / demo1234 (org sin fuentes; usa demo/bootstrap)\n' +
      '  Ver docs/demo-api-clinica.md para mapear API-Clinica.pdf',
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
