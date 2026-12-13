import { z } from 'zod';

const scalar = z.union([z.string(), z.number(), z.boolean(), z.null()]);

export const EXPECTED_OUTPUTS = [
  'answer',
  'excel',
  'pdf',
  'answer_and_excel',
  'answer_and_pdf',
] as const;

export type ExpectedOutput = (typeof EXPECTED_OUTPUTS)[number];

const STEP_ID = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
/** Nombre de campo de la respuesta (admite rutas con punto, p. ej. "sede.nombre"). */
const FIELD_NAME = z.string().regex(/^[A-Za-z0-9_][A-Za-z0-9_ .-]{0,99}$/);

export const CALCULATION_AGGREGATES = ['count', 'count_distinct', 'sum', 'avg', 'min', 'max'] as const;
export const CALCULATION_FILTER_OPS = ['eq', 'neq', 'in', 'not_in', 'gt', 'gte', 'lt', 'lte', 'contains'] as const;
export const TIME_BUCKETS = ['day', 'month', 'year'] as const;

/**
 * Cálculo declarativo que la IA pide y el backend ejecuta de forma determinista
 * sobre las filas devueltas por los pasos. La IA nunca calcula cifras.
 */
export const CalculationSpecSchema = z.object({
  id: STEP_ID,
  title: z.string().min(1).max(160),
  /** Pasos cuyas filas se combinan. Vacío = todos los pasos que respondieron. */
  steps: z.array(STEP_ID).max(12).default([]),
  filters: z
    .array(
      z.object({
        field: FIELD_NAME,
        op: z.enum(CALCULATION_FILTER_OPS),
        value: z.union([scalar, z.array(z.union([z.string(), z.number(), z.boolean()])).max(50)]),
      }),
    )
    .max(10)
    .default([]),
  groupBy: z
    .array(z.object({ field: FIELD_NAME, bucket: z.enum(TIME_BUCKETS).optional() }))
    .max(2)
    .default([]),
  metrics: z
    .array(
      z.object({
        aggregate: z.enum(CALCULATION_AGGREGATES),
        field: FIELD_NAME.optional(),
        label: z.string().max(80).optional(),
      }),
    )
    .min(1)
    .max(4)
    .default([{ aggregate: 'count' }]),
  /** Compara la métrica entre pasos (p. ej. dos periodos): agrega diferencia y variación %. */
  compareSteps: z.boolean().default(false),
  sort: z.object({ by: z.string().max(100), direction: z.enum(['asc', 'desc']).default('desc') }).optional(),
  limit: z.number().int().positive().max(500).optional(),
});

export type CalculationSpec = z.infer<typeof CalculationSpecSchema>;

export const ExecutionPlanSchema = z.object({
  objective: z.string().min(1).max(2000),
  expectedOutput: z.enum(EXPECTED_OUTPUTS),
  steps: z
    .array(
      z.object({
        id: STEP_ID,
        operationId: z.string().uuid(),
        /** Nombre corto del paso para mostrar en comparaciones (p. ej. "Noviembre 2026"). */
        label: z.string().max(80).optional(),
        arguments: z.record(scalar).default({}),
        dependsOn: z.array(STEP_ID).max(20).default([]),
        /** Parámetros que la IA propuso pero el endpoint no declara: se descartan y se informan. */
        ignoredArguments: z.array(z.string().max(100)).max(20).optional(),
      }),
    )
    .max(12),
  calculations: z.array(CalculationSpecSchema).max(4).default([]),
  limits: z
    .object({
      maxRows: z.number().int().positive().max(10_000).optional(),
      timeoutMs: z.number().int().positive().max(120_000).optional(),
    })
    .optional(),
});

export type ExecutionPlan = z.infer<typeof ExecutionPlanSchema>;

export const ExplainResultSchema = z.object({
  explanation: z.string().min(1).max(8000),
  highlights: z.array(z.string().max(400)).max(20).default([]),
  limitations: z.array(z.string().max(400)).max(20).default([]),
});

export type ExplainResult = z.infer<typeof ExplainResultSchema>;

const FORBIDDEN_PLAN_KEYS = [
  'sql',
  'query',
  'code',
  'script',
  'shell',
  'url',
  'baseurl',
  'endpoint',
  'headers',
  'authorization',
];

export function assertPlanHasNoSideChannels(raw: unknown): void {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
  const obj = raw as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (FORBIDDEN_PLAN_KEYS.includes(key.toLowerCase())) {
      throw new Error(`PLAN_INVALID:${key}`);
    }
  }
}

export interface PlanCatalogOp {
  id: string;
  name: string;
  path: string;
  /** JSON Schema de los parámetros declarados del endpoint. */
  argumentSchema?: Record<string, unknown>;
}

function declaredArguments(op: PlanCatalogOp | undefined): { names: Set<string>; required: string[] } | null {
  const schema = op?.argumentSchema;
  if (!schema || typeof schema !== 'object') return null;
  const props = schema.properties;
  const names = new Set(props && typeof props === 'object' ? Object.keys(props as Record<string, unknown>) : []);
  const required = Array.isArray(schema.required) ? (schema.required as unknown[]).filter((r): r is string => typeof r === 'string') : [];
  return { names, required };
}

function isExpectedOutput(value: string): value is ExpectedOutput {
  return (EXPECTED_OUTPUTS as readonly string[]).includes(value);
}

export function inferExpectedOutput(question: string, raw?: string): ExpectedOutput {
  const text = `${question} ${raw ?? ''}`.toLowerCase();
  if (/excel|xlsx|hoja/.test(text)) return 'answer_and_excel';
  if (/\bpdf\b/.test(text)) return 'answer_and_pdf';
  return 'answer';
}

export function looksLikeDataQuestion(question: string): boolean {
  return /atenci|compar|m[eé]tric|reporte|excel|cu[aá]nt|total|este mes|mes anterior|filtro|dashboard/i.test(
    question,
  );
}

/**
 * Plan mínimo cuando la IA no propone pasos para una pregunta de datos: solo usa
 * endpoints que no exigen parámetros, sin argumentos (nunca se inventan valores).
 */
export function fallbackPlanFromCatalog(
  catalog: PlanCatalogOp[],
  question: string,
  expectedOutput: ExpectedOutput,
): unknown {
  const callable = catalog.filter((op) => (declaredArguments(op)?.required.length ?? 0) === 0);
  const words = question
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 3);
  const matches = callable.filter((op) => {
    const text = `${op.name} ${op.path}`.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    return words.some((w) => text.includes(w.slice(0, Math.max(4, w.length - 2))));
  });
  const steps = matches.slice(0, 4).map((op, index) => ({
    id: `step_${index + 1}`,
    operationId: op.id,
    arguments: {},
    dependsOn: [] as string[],
  }));
  return {
    objective: question.slice(0, 2000) || 'Consultar fuentes autorizadas',
    expectedOutput,
    steps,
    calculations: [],
    limits: { maxRows: 1000, timeoutMs: 20_000 },
  };
}

function flattenArgs(value: unknown): Record<string, string | number | boolean | null> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out: Record<string, string | number | boolean | null> = {};
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    if (raw === null || typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'boolean') {
      out[key] = raw;
    } else if (typeof raw === 'object') {
      const nested = flattenArgs(raw);
      Object.assign(out, nested);
    }
  }
  return out;
}

function resolveOperationId(step: Record<string, unknown>, catalog: PlanCatalogOp[]): string | null {
  const candidates = [
    step.operationId,
    step.operation_id,
    step.id,
    step.operation,
    step.name,
    step.operationName,
  ]
    .map((v) => (typeof v === 'string' ? v.trim() : ''))
    .filter(Boolean);

  for (const value of candidates) {
    const byId = catalog.find((op) => op.id === value);
    if (byId) return byId.id;
    const lower = value.toLowerCase();
    const byName = catalog.find(
      (op) => op.name.toLowerCase() === lower || op.path.toLowerCase() === lower,
    );
    if (byName) return byName.id;
    const byPartial = catalog.find(
      (op) => op.name.toLowerCase().includes(lower) || lower.includes(op.name.toLowerCase()),
    );
    if (byPartial && lower.length > 4) return byPartial.id;
  }
  return null;
}

export function normalizeExecutionPlan(
  raw: unknown,
  catalog: PlanCatalogOp[],
  question: string,
): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const obj = raw as Record<string, unknown>;
  const root = (
    obj.plan && typeof obj.plan === 'object' && !Array.isArray(obj.plan) ? obj.plan : obj
  ) as Record<string, unknown>;

  const rawOutput = root.expectedOutput ?? root.expected_output ?? root.output;
  const expectedOutput =
    typeof rawOutput === 'string' && isExpectedOutput(rawOutput)
      ? rawOutput
      : inferExpectedOutput(question, typeof rawOutput === 'string' ? rawOutput : '');

  const rawSteps = root.steps ?? root.operations ?? root.tools ?? [];
  const stepsIn = Array.isArray(rawSteps) ? rawSteps : [];

  const steps = stepsIn
    .map((item, index) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
      const step = item as Record<string, unknown>;
      const operationId = resolveOperationId(step, catalog);
      if (!operationId) return null;
      const id =
        typeof step.id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(step.id)
          ? step.id
          : `step_${index + 1}`;
      const proposed = flattenArgs(step.arguments ?? step.args ?? step.params ?? step.parameters);
      // Solo se conservan los parámetros que el endpoint declara; el resto se informa.
      const declared = declaredArguments(catalog.find((op) => op.id === operationId));
      const arguments_: Record<string, string | number | boolean | null> = {};
      const ignoredArguments: string[] = [];
      for (const [key, value] of Object.entries(proposed)) {
        if (declared && !declared.names.has(key)) {
          ignoredArguments.push(key.slice(0, 100));
        } else if (value !== null && value !== '') {
          arguments_[key] = value;
        }
      }
      const label = typeof step.label === 'string' && step.label.trim() ? step.label.trim().slice(0, 80) : undefined;
      return {
        id,
        operationId,
        ...(label ? { label } : {}),
        arguments: arguments_,
        dependsOn: Array.isArray(step.dependsOn) ? step.dependsOn : [],
        ...(ignoredArguments.length ? { ignoredArguments: ignoredArguments.slice(0, 20) } : {}),
      };
    })
    .filter((step): step is NonNullable<typeof step> => Boolean(step));

  if (steps.length === 0 && catalog.length && looksLikeDataQuestion(question)) {
    return fallbackPlanFromCatalog(catalog, question, expectedOutput);
  }

  const rawCalcs = root.calculations ?? root.calculation;
  const calculations = (Array.isArray(rawCalcs) ? rawCalcs : rawCalcs ? [rawCalcs] : [])
    .filter((c): c is Record<string, unknown> => Boolean(c) && typeof c === 'object' && !Array.isArray(c))
    .slice(0, 4)
    .map((c, index) => ({
      ...c,
      id: typeof c.id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(c.id) ? c.id : `calc_${index + 1}`,
      title: typeof c.title === 'string' && c.title.trim() ? c.title.trim().slice(0, 160) : `Cálculo ${index + 1}`,
    }));

  return {
    objective: String(root.objective ?? root.goal ?? question).slice(0, 2000) || question,
    expectedOutput,
    steps,
    calculations,
    limits: root.limits,
  };
}
