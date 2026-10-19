import { normalizeExecution } from './result-normalizer';

describe('normalizeExecution', () => {
  it('combina fuentes y marca la demo', () => {
    const result = normalizeExecution({
      question: 'compara',
      steps: [
        {
          stepId: 'a',
          operationName: 'Norte',
          payload: {
            demo: true,
            items: [{ id: '1', fecha: '2026-10-02', especialidad: 'Cardiología', medico: 'A', estado: 'confirmada', fuente: 'norte' }],
          },
        },
        {
          stepId: 'b',
          operationName: 'Sur',
          failed: 'timeout',
        },
      ],
    });
    expect(result.demo).toBe(true);
    expect(result.sourceFailures).toHaveLength(1);
    expect(result.tables[0].rows.length).toBeGreaterThan(0);
    expect(result.notes.some((n) => n.includes('demostración'))).toBe(true);
  });
});
