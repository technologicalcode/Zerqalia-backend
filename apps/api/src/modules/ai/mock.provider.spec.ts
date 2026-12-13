import { MockAIProvider } from './mock.provider';
import { ExecutionPlanSchema } from '@zerqalia/shared';

describe('MockAIProvider', () => {
  const provider = new MockAIProvider();

  it('genera un plan solo con operaciones del catálogo', async () => {
    const opId = '00000000-0000-4000-8000-000000000011';
    const raw = await provider.plan({
      question: 'Compara las atenciones de este mes con el mes anterior y genera un Excel con las diferencias',
      operations: [
        {
          id: opId,
          name: 'Atenciones Clínica Norte',
          description: '',
          path: '/atenciones',
          method: 'GET',
          purpose: 'Consultar atenciones',
          functionalDescription: 'Atenciones por fecha',
          argumentSchema: {},
          fieldDefinitions: {},
          examples: {},
          integrationName: 'Norte',
        },
      ],
    });
    const plan = ExecutionPlanSchema.parse(raw);
    expect(plan.steps.every((s) => s.operationId === opId)).toBe(true);
    expect(plan.expectedOutput).toBe('answer_and_excel');
  });
});
