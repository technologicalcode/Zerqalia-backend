import { AppEnv } from '../../common/config/env';
import { resolveAiClients } from './ai.registry';

function env(partial: Partial<AppEnv>): AppEnv {
  return {
    AI_PROVIDER: 'openai',
    OPENAI_API_KEY: '',
    OPENAI_BASE_URL: 'https://api.openai.com/v1',
    OPENAI_MODEL: 'gpt-4.1-mini',
    GROQ_API_KEY: '',
    GROQ_BASE_URL: 'https://api.groq.com/openai/v1',
    GROQ_MODEL: 'llama-3.3-70b-versatile',
    DEEPSEEK_API_KEY: '',
    DEEPSEEK_BASE_URL: 'https://api.deepseek.com',
    DEEPSEEK_MODEL: 'deepseek-chat',
    ...partial,
  } as AppEnv;
}

describe('resolveAiClients', () => {
  it('no arma clientes en modo mock', () => {
    expect(
      resolveAiClients(env({ AI_PROVIDER: 'mock', OPENAI_API_KEY: 'sk-test' })),
    ).toEqual([]);
  });

  it('prioriza OpenAI y cae a DeepSeek y Groq', () => {
    const clients = resolveAiClients(
      env({
        AI_PROVIDER: 'openai',
        OPENAI_API_KEY: 'sk-openai',
        GROQ_API_KEY: 'gsk-groq',
        DEEPSEEK_API_KEY: 'sk-deepseek',
      }),
    );
    expect(clients.map((c) => c.name)).toEqual(['openai', 'deepseek', 'groq']);
  });

  it('omite proveedores sin clave', () => {
    const clients = resolveAiClients(
      env({ AI_PROVIDER: 'deepseek', DEEPSEEK_API_KEY: 'sk-deepseek', GROQ_API_KEY: 'gsk-groq' }),
    );
    expect(clients.map((c) => c.name)).toEqual(['deepseek', 'groq']);
  });
});
