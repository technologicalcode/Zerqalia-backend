import { AIProvider, CatalogOperation, ExplainRequest, PlanRequest } from './ai.types';

function monthRange(today: string, offset: number): { from: string; to: string; label: string } {
  const [y, m] = today.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1 + offset, 1));
  const from = date.toISOString().slice(0, 10);
  const end = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0));
  return { from, to: end.toISOString().slice(0, 10), label: from.slice(0, 7) };
}

function declares(op: CatalogOperation, name: string): boolean {
  const props = (op.argumentSchema?.properties ?? {}) as Record<string, unknown>;
  return Object.prototype.hasOwnProperty.call(props, name);
}

/** Proveedor sin IA para pruebas: solo usa parámetros y campos declarados en el catálogo. */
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
    const today = input.today?.date ?? new Date().toISOString().slice(0, 10);
    const current = monthRange(today, 0);
    const previous = monthRange(today, -1);
    const wantsExcel = /excel|xlsx|hoja|compar/i.test(input.question);

    const steps = selected.flatMap((op, index) => {
      if (!declares(op, 'from') || !declares(op, 'to')) {
        return [{ id: `step_${index + 1}`, operationId: op.id, label: op.name, arguments: {}, dependsOn: [] }];
      }
      return [previous, current].map((range, i) => ({
        id: `step_${index + 1}${i === 0 ? 'a' : 'b'}`,
        operationId: op.id,
        label: selected.length > 1 ? `${op.name} ${range.label}` : range.label,
        arguments: { from: range.from, to: range.to },
        dependsOn: [],
      }));
    });
    const groupField = selected
      .flatMap((op) => Object.keys(op.fieldDefinitions ?? {}))
      .find((f) => /especialidad|categor|tipo/i.test(f));

    return {
      objective: 'Comparar registros del periodo actual con el anterior y explicar las diferencias.',
      expectedOutput: wantsExcel ? 'answer_and_excel' : 'answer',
      steps,
      calculations: [
        {
          id: 'calc_1',
          title: 'Comparación de registros',
          metrics: [{ aggregate: 'count' }],
          groupBy: groupField ? [{ field: groupField }] : [],
          compareSteps: steps.length > 1,
        },
      ],
      limits: { maxRows: 1000, timeoutMs: 20_000 },
    };
  }

  async explain(input: ExplainRequest): Promise<unknown> {
    const result = input.normalized as {
      tables?: Array<{ name: string; kind?: string; columns: string[]; rows: Array<Record<string, unknown>> }>;
      notes?: string[];
      demo?: boolean;
    };
    const main = result.tables?.find((t) => t.kind !== 'detail');
    const lines = (main?.rows ?? []).slice(0, 5).map((r) => main!.columns.map((c) => `${c}: ${r[c]}`).join(', '));
    return {
      explanation: [
        main ? `Calculé "${main.name}" con los datos de las fuentes autorizadas.` : 'No hubo filas que calcular.',
        result.demo
          ? 'Esta respuesta usa datos de demostración, no una conexión a un sistema real.'
          : 'La explicación se limita a los datos devueltos por las fuentes.',
      ].join(' '),
      highlights: lines,
      limitations: result.notes ?? [],
    };
  }
}
