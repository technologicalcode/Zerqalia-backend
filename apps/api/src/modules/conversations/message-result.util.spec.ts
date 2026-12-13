import { HISTORY_TABLE_ROWS, toHistoryExecution } from './message-result.util';

describe('toHistoryExecution', () => {
  const rows = Array.from({ length: 60 }, (_, i) => ({ sede: `S${i}`, total: i }));

  it('devuelve tablas, notas y avisos, recortando filas y conservando el total', () => {
    const out = toHistoryExecution({
      id: 'run-1',
      status: 'PARTIAL',
      explanation: 'Resumen',
      errorMessage: 'Algunas fuentes fallaron',
      resultSummary: {
        tables: [{ name: 'Por sede', columns: ['sede', 'total'], rows, kind: 'grouped', sourceSteps: ['s1'], rowsUsed: 900 }],
        notes: ['nota'],
        sourceFailures: [{ stepId: 's2', message: 'timeout' }],
        sources: [{ stepId: 's1', label: 'Citas', operationName: 'listCitas', rowsReceived: 20 }],
        demo: false,
      },
    });
    expect(out.status).toBe('PARTIAL');
    expect(out.resultSummary?.tables[0].rows).toHaveLength(HISTORY_TABLE_ROWS);
    expect(out.resultSummary?.tables[0].totalRows).toBe(60);
    expect(out.resultSummary?.notes).toEqual(['nota']);
    expect(out.resultSummary?.sourceFailures).toEqual([{ stepId: 's2', message: 'timeout' }]);
    expect(out.resultSummary).not.toHaveProperty('sources');
    expect(out.resultSummary?.tables[0]).not.toHaveProperty('sourceSteps');
  });

  it('tolera ejecuciones sin resultado', () => {
    const out = toHistoryExecution({ id: 'r', status: 'FAILED', explanation: null, errorMessage: 'x', resultSummary: null });
    expect(out.resultSummary).toBeNull();
  });
});
