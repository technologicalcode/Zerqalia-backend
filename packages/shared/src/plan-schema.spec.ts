import {
  ExecutionPlanSchema,
  assertPlanHasNoSideChannels,
  normalizeExecutionPlan,
} from './plan-schema';

describe('ExecutionPlanSchema', () => {
  it('acepta un plan válido', () => {
    const parsed = ExecutionPlanSchema.parse({
      objective: 'Comparar atenciones',
      expectedOutput: 'answer_and_excel',
      steps: [
        {
          id: 's1',
          operationId: '00000000-0000-4000-8000-000000000011',
          arguments: { from: '2026-10-01', to: '2026-10-31' },
          dependsOn: [],
        },
      ],
    });
    expect(parsed.steps).toHaveLength(1);
  });

  it('rechaza canales laterales en la raíz', () => {
    expect(() => assertPlanHasNoSideChannels({ sql: 'SELECT 1' })).toThrow(/PLAN_INVALID/);
    expect(() => assertPlanHasNoSideChannels({ url: 'http://evil' })).toThrow(/PLAN_INVALID/);
  });

  it('normaliza expectedOutput en prosa y operationId por nombre', () => {
    const catalog = [
      { id: '00000000-0000-4000-8000-000000000011', name: 'Atenciones Norte', path: '/atenciones' },
    ];
    const normalized = normalizeExecutionPlan(
      {
        objective: 'Comparar',
        expectedOutput: 'Un resumen comparativo en Excel',
        steps: [{ name: 'Atenciones Norte', arguments: { from: '2026-10-01', to: '2026-10-31' } }],
      },
      catalog,
      'Compara las atenciones y genera un Excel',
    );
    const parsed = ExecutionPlanSchema.parse(normalized);
    expect(parsed.expectedOutput).toBe('answer_and_excel');
    expect(parsed.steps[0]?.operationId).toBe('00000000-0000-4000-8000-000000000011');
  });

  it('usa un plan de catálogo si la pregunta pide métricas y los steps llegan vacíos', () => {
    const catalog = [
      { id: '00000000-0000-4000-8000-000000000011', name: 'Atenciones Norte', path: '/atenciones' },
    ];
    const parsed = ExecutionPlanSchema.parse(
      normalizeExecutionPlan(
        { expectedOutput: 'respuesta textual', steps: [] },
        catalog,
        'Compara las atenciones de este mes con el mes anterior',
      ),
    );
    expect(parsed.steps.length).toBeGreaterThan(0);
    expect(parsed.expectedOutput).toBe('answer');
  });

  it('deja steps vacíos en un saludo', () => {
    const parsed = ExecutionPlanSchema.parse(
      normalizeExecutionPlan({ expectedOutput: 'answer', steps: [] }, [], 'hola'),
    );
    expect(parsed.steps).toHaveLength(0);
  });

  it('descarta parámetros que el endpoint no declara y los informa', () => {
    const catalog = [
      {
        id: '00000000-0000-4000-8000-000000000012',
        name: 'Citas',
        path: '/api/citas',
        argumentSchema: { type: 'object', properties: { sede_id: { type: 'string' } } },
      },
    ];
    const parsed = ExecutionPlanSchema.parse(
      normalizeExecutionPlan(
        {
          expectedOutput: 'answer',
          steps: [{ operationId: catalog[0].id, arguments: { from: '2026-11-01', to: '2026-11-30', sede_id: '1' } }],
          calculations: [{ groupBy: [{ field: 'sede_nombre' }], metrics: [{ aggregate: 'count' }] }],
        },
        catalog,
        '¿cuántas citas hay por sede?',
      ),
    );
    expect(parsed.steps[0]?.arguments).toEqual({ sede_id: '1' });
    expect(parsed.steps[0]?.ignoredArguments).toEqual(['from', 'to']);
    expect(parsed.calculations[0]).toMatchObject({ id: 'calc_1', groupBy: [{ field: 'sede_nombre' }] });
  });

  it('no agrega fechas que la IA no pidió', () => {
    const catalog = [{ id: '00000000-0000-4000-8000-000000000013', name: 'Ventas', path: '/ventas' }];
    const parsed = ExecutionPlanSchema.parse(
      normalizeExecutionPlan(
        { expectedOutput: 'answer', steps: [{ operationId: catalog[0].id, arguments: {} }] },
        catalog,
        '¿cuál es el total de ventas de este mes?',
      ),
    );
    expect(parsed.steps[0]?.arguments).toEqual({});
  });
});
