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

export const ExecutionPlanSchema = z.object({
  objective: z.string().min(1).max(2000),
  expectedOutput: z.enum(EXPECTED_OUTPUTS),
  steps: z
    .array(
      z.object({
        id: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
        operationId: z.string().uuid(),
        arguments: z.record(scalar).default({}),
        dependsOn: z.array(z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/)).max(20).default([]),
      }),
    )
    .max(12),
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

function monthRange(offset: number): { from: string; to: string } {
  const now = new Date();
  const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1));
  const from = date.toISOString().slice(0, 10);
  const end = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0));
  return { from, to: end.toISOString().slice(0, 10) };
}

export function fallbackPlanFromCatalog(
  catalog: PlanCatalogOp[],
  question: string,
  expectedOutput: ExpectedOutput,
): unknown {
  const preferred = catalog.filter((op) => /atenci/i.test(`${op.name} ${op.path}`));
  const selected = (preferred.length ? preferred : catalog).slice(0, 4);
  const current = monthRange(0);
  const previous = monthRange(-1);
  const compare = /compar|anterior|mes/i.test(question);
  const steps = selected.flatMap((op, index) => {
    const base = {
      operationId: op.id,
      arguments: current,
      dependsOn: [] as string[],
    };
    if (!compare) {
      return [{ ...base, id: `step_${index + 1}` }];
    }
    return [
      { ...base, id: `step_${index + 1}a` },
      { ...base, id: `step_${index + 1}b`, arguments: previous },
    ];
  });
  return {
    objective: question.slice(0, 2000) || 'Consultar fuentes autorizadas',
    expectedOutput,
    steps,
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
      const arguments_ = flattenArgs(step.arguments ?? step.args ?? step.params ?? step.parameters);
      if (looksLikeDataQuestion(question)) {
        const current = monthRange(0);
        if (typeof arguments_.from !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(arguments_.from)) {
          arguments_.from = current.from;
        }
        if (typeof arguments_.to !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(arguments_.to)) {
          arguments_.to = current.to;
        }
      }
      return {
        id,
        operationId,
        arguments: arguments_,
        dependsOn: Array.isArray(step.dependsOn) ? step.dependsOn : [],
      };
    })
    .filter((step): step is NonNullable<typeof step> => Boolean(step));

  if (steps.length === 0 && catalog.length && looksLikeDataQuestion(question)) {
    return fallbackPlanFromCatalog(catalog, question, expectedOutput);
  }

  return {
    objective: String(root.objective ?? root.goal ?? question).slice(0, 2000) || question,
    expectedOutput,
    steps,
    limits: root.limits,
  };
}
