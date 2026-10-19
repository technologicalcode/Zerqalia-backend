import { AppEnv } from '../../common/config/env';

export type RealAiName = 'openai' | 'groq' | 'deepseek';

export interface ResolvedAiClient {
  name: RealAiName;
  apiKey: string;
  baseUrl: string;
  model: string;
}

const PREFERRED_ORDER: Record<RealAiName, RealAiName[]> = {
  openai: ['openai', 'deepseek', 'groq'],
  groq: ['groq', 'openai', 'deepseek'],
  deepseek: ['deepseek', 'openai', 'groq'],
};

export function resolveAiClients(env: AppEnv): ResolvedAiClient[] {
  const catalog: Record<RealAiName, ResolvedAiClient | null> = {
    openai: env.OPENAI_API_KEY
      ? {
          name: 'openai',
          apiKey: env.OPENAI_API_KEY,
          baseUrl: env.OPENAI_BASE_URL,
          model: env.OPENAI_MODEL,
        }
      : null,
    groq: env.GROQ_API_KEY
      ? {
          name: 'groq',
          apiKey: env.GROQ_API_KEY,
          baseUrl: env.GROQ_BASE_URL,
          model: env.GROQ_MODEL,
        }
      : null,
    deepseek: env.DEEPSEEK_API_KEY
      ? {
          name: 'deepseek',
          apiKey: env.DEEPSEEK_API_KEY,
          baseUrl: env.DEEPSEEK_BASE_URL,
          model: env.DEEPSEEK_MODEL,
        }
      : null,
  };

  if (env.AI_PROVIDER === 'mock') return [];
  const preferred = env.AI_PROVIDER as RealAiName;
  return PREFERRED_ORDER[preferred]
    .map((name) => catalog[name])
    .filter((client): client is ResolvedAiClient => Boolean(client));
}
