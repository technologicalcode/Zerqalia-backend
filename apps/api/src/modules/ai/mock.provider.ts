import { AIProvider, ExplainRequest, PlanRequest } from './ai.types';

function monthRange(offset: number): { from: string; to: string } {
  const now = new Date();
  const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1));
  const from = date.toISOString().slice(0, 10);
  const end = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0));
  return { from, to: end.toISOString().slice(0, 10) };
}

export class MockAIProvider implements AIProvider {
  readonly name = 'mock';

  async plan(input: PlanRequest): Promise<unknown> {
    const ops = input.operations.filter(
      (op) =>
        /atenci/i.test(op.name) ||
        /atenci/i.test(op.path) ||
        /atenci/i.test(op.purpose + op.functionalDescription),
    );
    const selected = ops.length ? ops : input.operations.slice(0, 2);
    if (!selected.length) {
      throw new Error('No hay operaciones de demostración para planificar');
    }
    const current = monthRange(0);
    const previous = monthRange(-1);
    const wantsExcel = /excel|xlsx|hoja|compar/i.test(input.question);

    const steps = selected.flatMap((op, index) => [
      {
        id: `step_${index + 1}a`,
        operationId: op.id,
        arguments: current,
        dependsOn: [],
      },
      {
        id: `step_${index + 1}b`,
        operationId: op.id,
        arguments: previous,
        dependsOn: [],
      },
    ]);

    return {
      objective: 'Comparar atenciones del periodo actual con el anterior y explicar las diferencias.',
      expectedOutput: wantsExcel ? 'answer_and_excel' : 'answer',
      steps,
      limits: { maxRows: 1000, timeoutMs: 20_000 },
    };
  }

  async explain(input: ExplainRequest): Promise<unknown> {
    const result = input.normalized as {
      tables?: Array<{ name: string; rows: Array<Record<string, unknown>> }>;
      notes?: string[];
      demo?: boolean;
      sourceFailures?: unknown[];
    };
    const comparison = result.tables?.find((t) => t.name.includes('Comparación'));
    const months =
      comparison?.rows.filter((r) => r.dimension === 'mes') ?? [];
    const lines = months.map((r) => `${r.valor}: ${r.cantidad} atenciones`);
    return {
      explanation: [
        'Comparé las atenciones consultadas en las fuentes autorizadas.',
        lines.length ? `Volumen por mes: ${lines.join('; ')}.` : 'No hubo filas que comparar.',
        result.demo
          ? 'Esta respuesta usa datos de demostración, no una conexión a un sistema clínico real.'
          : 'La explicación se limita a los datos devueltos por las fuentes.',
      ].join(' '),
      highlights: lines.slice(0, 5),
      limitations: result.notes ?? [],
    };
  }
}
