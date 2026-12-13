import { CalculationSpecSchema } from '@zerqalia/shared';
import { extractRows, normalizeExecution, reportedTotal } from './result-normalizer';

const spec = (raw: Record<string, unknown>) => CalculationSpecSchema.parse({ id: 'c1', title: 'Cálculo', ...raw });

const citas = {
  success: true,
  data: [
    { id: '1', sede_nombre: 'Norte', estado: 'atendida', fecha_hora: '2026-11-03T09:00:00.000Z', duracion_min: 30 },
    { id: '2', sede_nombre: 'Norte', estado: 'cancelada', fecha_hora: '2026-11-17T10:00:00.000Z', duracion_min: 45 },
    { id: '3', sede_nombre: 'Sur', estado: 'atendida', fecha_hora: '2026-10-30T11:00:00.000Z', duracion_min: '15' },
    { id: '4', sede_nombre: 'Centro', estado: 'atendida', fecha_hora: '2026-11-30T23:00:00.000Z', duracion_min: null },
  ],
  meta: { page: 1, limit: 4, total: 10, pages: 3 },
};

const dict = {
  sede_nombre: { role: 'dimension', description: 'Nombre de la sede' },
  fecha_hora: 'Fecha y hora de la cita',
};

describe('extractRows / reportedTotal', () => {
  it('encuentra las filas en formatos habituales', () => {
    expect(extractRows([{ a: 1 }])).toHaveLength(1);
    expect(extractRows({ data: [{ a: 1 }, { a: 2 }] })).toHaveLength(2);
    expect(extractRows({ result: { items: [{ a: 1 }] } })).toHaveLength(1);
    expect(extractRows({ ok: true, info: { version: 2 } })).toHaveLength(0);
    expect(extractRows({ id: 'x', nombre: 'Sede' })).toHaveLength(1);
    expect(extractRows({ resultado: [{ a: 1 }] })).toHaveLength(1);
    expect(extractRows({ data: { items: [{ a: 1 }] } })).toHaveLength(1);
  });

  it('lee el total informado por la paginación', () => {
    expect(reportedTotal(citas)).toBe(10);
    expect(reportedTotal({ data: [] })).toBeUndefined();
  });
});

describe('normalizeExecution', () => {
  const step = { stepId: 's1', operationName: 'Citas', payload: citas, fieldDefinitions: dict };

  it('cuenta por grupo sin descartar filas sin "fecha" y avisa de la paginación', () => {
    const r = normalizeExecution({
      question: '¿cuántas citas hay por sede?',
      steps: [step],
      calculations: [spec({ groupBy: [{ field: 'sede_nombre' }], metrics: [{ aggregate: 'count' }] })],
    });
    const t = r.tables[0];
    expect(t.kind).toBe('grouped');
    expect(t.rows[0]).toMatchObject({ sede_nombre: 'Norte', cantidad: 2, '% del total': 50 });
    expect(t.rows).toHaveLength(3);
    expect(t.rowsUsed).toBe(4);
    expect(r.sources[0]).toMatchObject({ rowsReceived: 4, totalReported: 10 });
    expect(r.notes.some((n) => n.includes('tiene 10 registros para esta consulta pero entregó solo los primeros 4'))).toBe(true);
    expect(r.tables.at(-1)?.kind).toBe('detail');
  });

  it('ordena un ranking por el nombre de la agregación y respeta el límite', () => {
    const r = normalizeExecution({
      question: 'top sedes',
      steps: [{ ...step, payload: { data: [...citas.data, { id: '5', sede_nombre: 'Sur' }, { id: '6', sede_nombre: 'Sur' }] } }],
      calculations: [spec({ groupBy: [{ field: 'sede_nombre' }], metrics: [{ aggregate: 'count', field: 'id' }], sort: { by: 'count', direction: 'desc' }, limit: 2 })],
    });
    expect(r.tables[0].rows).toEqual([
      { sede_nombre: 'Sur', cantidad: 3, '% del total': 50 },
      { sede_nombre: 'Norte', cantidad: 2, '% del total': 33.33 },
    ]);
  });

  it('suma y promedia campos numéricos y avisa de los valores no numéricos', () => {
    const r = normalizeExecution({
      question: 'duración total',
      steps: [step],
      calculations: [spec({ metrics: [{ aggregate: 'sum', field: 'duracion_min' }, { aggregate: 'avg', field: 'duracion_min' }] })],
    });
    expect(r.tables[0].rows[0]).toEqual({ 'suma de duracion_min': 90, 'promedio de duracion_min': 30 });
    expect(r.notes.some((n) => n.includes('sin valor numérico en "duracion_min"'))).toBe(true);
  });

  it('filtra por rango de fechas a la precisión del valor pedido', () => {
    const r = normalizeExecution({
      question: 'citas de noviembre',
      steps: [step],
      calculations: [
        spec({
          filters: [
            { field: 'fecha_hora', op: 'gte', value: '2026-11-01' },
            { field: 'fecha_hora', op: 'lte', value: '2026-11-30' },
            { field: 'estado', op: 'neq', value: 'cancelada' },
          ],
        }),
      ],
    });
    expect(r.tables[0].rows[0]).toEqual({ cantidad: 2 });
  });

  it('agrupa por mes y ordena cronológicamente', () => {
    const r = normalizeExecution({
      question: 'citas por mes',
      steps: [step],
      calculations: [spec({ groupBy: [{ field: 'fecha_hora', bucket: 'month' }], sort: { by: 'fecha_hora', direction: 'asc' } })],
    });
    expect(r.tables[0].rows.map((x) => x['fecha_hora (mes)'])).toEqual(['2026-10', '2026-11']);
  });

  it('compara pasos con diferencia y variación', () => {
    const r = normalizeExecution({
      question: 'compara',
      steps: [
        { stepId: 'a', operationName: 'Ventas', label: 'Octubre', payload: [{ total: 100 }, { total: 50 }] },
        { stepId: 'b', operationName: 'Ventas', label: 'Noviembre', payload: [{ total: 180 }] },
      ],
      calculations: [spec({ metrics: [{ aggregate: 'sum', field: 'total' }], compareSteps: true })],
    });
    expect(r.tables[0].kind).toBe('comparison');
    expect(r.tables[0].rows[0]).toEqual({ Octubre: 150, Noviembre: 180, diferencia: 30, 'variación %': 20 });
  });

  it('no compara pasos que hicieron la misma llamada', () => {
    const same = { operationName: 'Citas', operationId: 'op', arguments: {}, payload: citas };
    const r = normalizeExecution({
      question: 'este mes vs anterior',
      steps: [
        { ...same, stepId: 'a', label: 'Este mes' },
        { ...same, stepId: 'b', label: 'Mes anterior' },
      ],
      calculations: [spec({ compareSteps: true })],
    });
    expect(r.tables[0].name).toBe('Registros recibidos');
    expect(r.notes.some((n) => n.includes('mismos parámetros'))).toBe(true);
  });

  it('si un filtro no coincide, informa los valores presentes', () => {
    const r = normalizeExecution({
      question: 'atendidas',
      steps: [step],
      calculations: [spec({ filters: [{ field: 'estado', op: 'eq', value: 'completada' }] })],
    });
    expect(r.tables[0].rows[0]).toEqual({ cantidad: 0 });
    expect(r.notes.some((n) => n.includes('Valores presentes en "estado": atendida, cancelada'))).toBe(true);
  });

  it('no inventa: si el campo no existe omite el cálculo y lo explica', () => {
    const r = normalizeExecution({
      question: 'por médico',
      steps: [step],
      calculations: [spec({ groupBy: [{ field: 'medico' }] })],
    });
    expect(r.tables[0]).toMatchObject({ name: 'Registros recibidos', rows: [{ fuente: 'Citas', registros: 4 }] });
    expect(r.notes.some((n) => n.includes('"medico" no existe'))).toBe(true);
  });

  it('informa fallos de fuente, parámetros ignorados y marca la demo', () => {
    const r = normalizeExecution({
      question: 'compara',
      steps: [
        { stepId: 'a', operationName: 'Norte', payload: { demo: true, items: [{ id: '1' }] }, ignoredArguments: ['from'] },
        { stepId: 'b', operationName: 'Sur', failed: 'timeout' },
      ],
    });
    expect(r.demo).toBe(true);
    expect(r.sourceFailures).toHaveLength(1);
    expect(r.notes.some((n) => n.includes('no admite "from"'))).toBe(true);
    expect(r.notes.some((n) => n.includes('demostración'))).toBe(true);
  });
});
