import { ErrorCodes } from '@zerqalia/shared';
import { AppError } from '../../common/errors/app-error';
import { AIProvider, ExplainRequest, PlanRequest } from './ai.types';
import { CompositeAIProvider } from './composite.provider';

class StubProvider implements AIProvider {
  constructor(
    readonly name: string,
    private readonly impl: {
      plan?: (input: PlanRequest) => Promise<unknown>;
      explain?: (input: ExplainRequest) => Promise<unknown>;
    },
  ) {}

  plan(input: PlanRequest): Promise<unknown> {
    if (!this.impl.plan) throw new Error(`${this.name} sin plan`);
    return this.impl.plan(input);
  }

  explain(input: ExplainRequest): Promise<unknown> {
    if (!this.impl.explain) throw new Error(`${this.name} sin explain`);
    return this.impl.explain(input);
  }
}

const samplePlan = {
  question: '¿cuántas atenciones hubo?',
  operations: [],
  history: [
    { role: 'user' as const, content: 'hola' },
    { role: 'assistant' as const, content: 'Puedo consultar tus métricas.' },
  ],
};

describe('CompositeAIProvider', () => {
  it('pasa el mismo contexto a DeepSeek si GPT no responde', async () => {
    const seen: PlanRequest[] = [];
    const composite = new CompositeAIProvider([
      new StubProvider('openai', {
        plan: async () => {
          throw new Error('IA openai plan no respondió (timeout)');
        },
      }),
      new StubProvider('deepseek', {
        plan: async (input) => {
          seen.push(input);
          return { objective: input.question, expectedOutput: 'answer', steps: [] };
        },
      }),
    ]);

    const result = await composite.plan(samplePlan);
    expect(result).toMatchObject({ expectedOutput: 'answer' });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toBe(samplePlan);
    expect(seen[0]?.history).toEqual(samplePlan.history);
    expect(composite.usedName).toBe('deepseek');
  });

  it('sigue la conversación con mock si fallan todos los modelos reales', async () => {
    const composite = new CompositeAIProvider([
      new StubProvider('openai', { plan: async () => Promise.reject(new Error('429')) }),
      new StubProvider('deepseek', { plan: async () => Promise.reject(new Error('503')) }),
      new StubProvider('mock', {
        plan: async (input) => ({ objective: input.question, expectedOutput: 'answer', steps: [] }),
      }),
    ]);

    await expect(composite.plan(samplePlan)).resolves.toMatchObject({ expectedOutput: 'answer' });
    expect(composite.usedName).toBe('mock');
  });

  it('lanza AI_UNAVAILABLE solo si nadie responde', async () => {
    const composite = new CompositeAIProvider([
      new StubProvider('openai', { plan: async () => Promise.reject(new Error('down')) }),
    ]);
    await expect(composite.plan(samplePlan)).rejects.toMatchObject({
      code: ErrorCodes.AI_UNAVAILABLE,
    });
    await expect(composite.plan(samplePlan)).rejects.toBeInstanceOf(AppError);
  });
});
