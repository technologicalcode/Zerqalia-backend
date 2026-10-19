import { z } from 'zod';

const booleanish = z
  .union([z.boolean(), z.string()])
  .transform((v) => v === true || v === 'true' || v === '1');

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3001),
  API_PREFIX: z.string().default('api/v1'),
  LOG_LEVEL: z.string().default('info'),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1).default('redis://localhost:6379'),
  JWT_ACCESS_SECRET: z.string().min(32),
  JWT_REFRESH_SECRET: z.string().min(32),
  JWT_ACCESS_TTL: z.string().default('15m'),
  JWT_REFRESH_TTL: z.string().default('7d'),
  ENCRYPTION_KEY: z.string().regex(/^[0-9a-fA-F]{64}$/, 'ENCRYPTION_KEY must be 32 bytes hex'),
  CORS_ORIGINS: z.string().default('http://localhost:5173'),
  IA_PROVIDER: z.enum(['mock', 'openai', 'groq', 'deepseek']).optional(),
  AI_PROVIDER: z.enum(['mock', 'openai', 'groq', 'deepseek']).default('mock'),
  AI_API_KEY: z.string().optional().default(''),
  AI_BASE_URL: z.string().optional(),
  AI_MODEL: z.string().optional(),
  OPENAI_API_KEY: z.string().optional().default(''),
  OPENAI_BASE_URL: z.string().default('https://api.openai.com/v1'),
  OPENAI_MODEL: z.string().default('gpt-4.1-mini'),
  GROQ_API_KEY: z.string().optional().default(''),
  GROQ_BASE_URL: z.string().default('https://api.groq.com/openai/v1'),
  GROQ_MODEL: z.string().default('llama-3.3-70b-versatile'),
  DEEPSEEK_API_KEY: z.string().optional().default(''),
  DEEPSEEK_BASE_URL: z.string().default('https://api.deepseek.com'),
  DEEPSEEK_MODEL: z.string().default('deepseek-chat'),
  AI_TIMEOUT_MS: z.coerce.number().int().positive().default(30_000),
  AI_MAX_TOKENS: z.coerce.number().int().positive().default(2000),
  STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
  LOCAL_STORAGE_DIR: z.string().default('./storage'),
  S3_BUCKET: z.string().optional().default(''),
  S3_REGION: z.string().optional().default(''),
  S3_ENDPOINT: z.string().optional().default(''),
  S3_ACCESS_KEY: z.string().optional().default(''),
  S3_SECRET_KEY: z.string().optional().default(''),
  QUEUE_DRIVER: z.enum(['bullmq', 'inline']).default('bullmq'),
  QUEUE_SYNC: booleanish.default(false),
  REPORT_EXPIRES_DAYS: z.coerce.number().int().positive().default(7),
  RETENTION_DAYS: z.coerce.number().int().positive().default(90),
  ALLOW_PRIVATE_NETWORKS: booleanish.default(false),
  ALLOW_INSECURE_HTTP: booleanish.default(false),
  EXPOSE_INVITE_TOKENS: booleanish.default(false),
  EXPOSE_VERIFICATION_TOKENS: booleanish.default(false),
  EMAIL_VERIFICATION_REQUIRED: booleanish.default(false),
  MAIL_DRIVER: z.enum(['console', 'none']).default('console'),
  MAIL_FROM: z.string().default('ZERQALIA <noreply@localhost>'),
  TERMS_VERSION: z.string().default('v1'),
  PASSWORD_MIN_LENGTH: z.coerce.number().int().min(8).max(128).default(8),
});

export type AppEnv = z.infer<typeof envSchema>;

export function loadEnv(raw: NodeJS.ProcessEnv = process.env): AppEnv {
  const parsed = envSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment: ${issues}`);
  }
  const env = parsed.data;
  env.AI_PROVIDER = env.IA_PROVIDER ?? env.AI_PROVIDER;
  env.OPENAI_API_KEY = env.OPENAI_API_KEY || env.AI_API_KEY || '';
  if (env.AI_BASE_URL) env.OPENAI_BASE_URL = env.AI_BASE_URL;
  if (env.AI_MODEL) env.OPENAI_MODEL = env.AI_MODEL;
  return env;
}
