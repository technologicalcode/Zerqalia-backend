import {
  AuthMethod,
  ContextStatus,
  EnvironmentName,
  HttpMethod,
  IntegrationKind,
  IntegrationStatus,
  OperationLifecycle,
  Prisma,
  PrismaClient,
} from '@prisma/client';

export const DEMO_ARGUMENT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['from', 'to'],
  properties: {
    from: { type: 'string', format: 'date', description: 'Fecha inicial inclusive (YYYY-MM-DD)' },
    to: { type: 'string', format: 'date', description: 'Fecha final inclusive (YYYY-MM-DD)' },
  },
} as const;

const DEMO_FIELD_DEFINITIONS = {
  fecha: 'Fecha de la atención (YYYY-MM-DD)',
  especialidad: 'Especialidad médica',
  medico: 'Profesional (dato ficticio)',
  estado: 'confirmada | pendiente | programada | cancelada',
} as const;

type Tx = Prisma.TransactionClient | PrismaClient;

const DEMO_SOURCES = [
  {
    name: 'Clínica Norte (demostración)',
    baseUrl: 'demo://clinica-norte',
    opName: 'Atenciones Clínica Norte',
    slug: 'atenciones-norte',
  },
  {
    name: 'Clínica Sur (demostración)',
    baseUrl: 'demo://clinica-sur',
    opName: 'Atenciones Clínica Sur',
    slug: 'atenciones-sur',
  },
] as const;

export async function countDemoIntegrations(tx: Tx, organizationId: string): Promise<number> {
  return tx.integration.count({
    where: { organizationId, kind: IntegrationKind.DEMO_REST },
  });
}

export async function ensureDemoClinic(
  tx: Tx,
  input: { organizationId: string; userId: string },
): Promise<{
  integrationIds: string[];
  operationIds: string[];
  integrationsCreated: number;
  operationsCreated: number;
}> {
  const existing = await tx.integration.findMany({
    where: { organizationId: input.organizationId, kind: IntegrationKind.DEMO_REST },
    include: {
      operations: {
        include: {
          contexts: { where: { status: ContextStatus.APPROVED }, take: 1 },
        },
      },
    },
  });

  let integrationsCreated = 0;
  let operationsCreated = 0;
  const integrationIds: string[] = [];
  const operationIds: string[] = [];

  for (const source of DEMO_SOURCES) {
    const already = existing.find((i) => i.baseUrl === source.baseUrl);
    let integration = already;
    if (!integration) {
      integration = await tx.integration.create({
        data: {
          organizationId: input.organizationId,
          name: source.name,
          description: 'Fuente REST simulada. No es un sistema clínico real.',
          kind: IntegrationKind.DEMO_REST,
          baseUrl: source.baseUrl,
          authMethod: AuthMethod.NONE,
          allowedHeaders: [],
          environment: EnvironmentName.DEMO,
          status: IntegrationStatus.ACTIVE,
          lastTestedAt: new Date(),
        },
        include: {
          operations: {
            include: {
              contexts: { where: { status: ContextStatus.APPROVED }, take: 1 },
            },
          },
        },
      });
      integrationsCreated += 1;
    } else if (integration.status !== IntegrationStatus.ACTIVE) {
      await tx.integration.update({
        where: { id: integration.id },
        data: { status: IntegrationStatus.ACTIVE, lastTestedAt: new Date(), lastTestError: null },
      });
    }

    integrationIds.push(integration.id);

    const existingOp =
      integration.operations.find((op) => op.slug === source.slug) ?? integration.operations[0];
    const ensured = await ensureOperationReady(tx, {
      organizationId: input.organizationId,
      userId: input.userId,
      integrationId: integration.id,
      name: source.opName,
      slug: source.slug,
      sourceSystem: source.name,
      existingOperationId: existingOp?.id,
    });
    operationIds.push(ensured.operationId);
    operationsCreated += ensured.created ? 1 : 0;
  }

  return { integrationIds, operationIds, integrationsCreated, operationsCreated };
}

async function ensureOperationReady(
  tx: Tx,
  input: {
    organizationId: string;
    userId: string;
    integrationId: string;
    name: string;
    slug: string;
    sourceSystem: string;
    existingOperationId?: string;
  },
): Promise<{ operationId: string; created: boolean }> {
  let operationId = input.existingOperationId;
  let created = false;
  if (!operationId) {
    const found = await tx.operation.findUnique({
      where: {
        organizationId_integrationId_slug: {
          organizationId: input.organizationId,
          integrationId: input.integrationId,
          slug: input.slug,
        },
      },
    });
    if (found) {
      operationId = found.id;
    } else {
      const op = await tx.operation.create({
        data: {
          organizationId: input.organizationId,
          integrationId: input.integrationId,
          name: input.name,
          slug: input.slug,
          description: 'Consulta de atenciones del periodo indicado. Fuente de demostración.',
          httpMethod: HttpMethod.GET,
          path: '/atenciones',
          argumentSchema: DEMO_ARGUMENT_SCHEMA as object,
          lifecycle: OperationLifecycle.ENABLED,
          enabled: true,
        },
      });
      operationId = op.id;
      created = true;
    }
  }

  await tx.operation.update({
    where: { id: operationId },
    data: { enabled: true, lifecycle: OperationLifecycle.ENABLED },
  });

  const approved = await tx.operationContextVersion.findFirst({
    where: { operationId, status: ContextStatus.APPROVED },
  });
  if (!approved) {
    const last = await tx.operationContextVersion.findFirst({
      where: { operationId },
      orderBy: { version: 'desc' },
    });
    await tx.operationContextVersion.create({
      data: {
        organizationId: input.organizationId,
        operationId,
        version: (last?.version ?? 0) + 1,
        status: ContextStatus.APPROVED,
        purpose: 'Consultar atenciones ambulatorias de la clínica de demostración',
        functionalDescription:
          'Devuelve las atenciones del rango from/to. Cada fila es una atención con especialidad, médico y estado. Los nombres son ficticios.',
        sourceSystem: input.sourceSystem,
        businessRules: 'Solo lectura. No incluye datos reales de pacientes.',
        fieldDefinitions: DEMO_FIELD_DEFINITIONS as object,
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

  return { operationId, created };
}
