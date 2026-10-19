import { Global, Logger, Module } from '@nestjs/common';
import { AppConfigService } from '../../common/config/app-config.service';
import { resolveAiClients } from './ai.registry';
import { CompositeAIProvider } from './composite.provider';
import { MockAIProvider } from './mock.provider';
import { OpenAICompatibleProvider } from './openai.provider';
import { AIProvider } from './ai.types';

export const AI_PROVIDER = 'AI_PROVIDER';

@Module({
  providers: [
    {
      provide: AI_PROVIDER,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService): AIProvider => {
        const logger = new Logger('AiModule');
        if (config.env.AI_PROVIDER === 'mock') {
          logger.log('Proveedor de IA: mock (demostración)');
          return new MockAIProvider();
        }
        const clients = resolveAiClients(config.env);
        if (!clients.length) {
          logger.warn(
            `AI_PROVIDER=${config.env.AI_PROVIDER} sin API keys; se usa mock para no bloquear el arranque`,
          );
          return new MockAIProvider();
        }
        const providers: AIProvider[] = clients.map(
          (client) =>
            new OpenAICompatibleProvider(client.name, client, {
              timeoutMs: config.env.AI_TIMEOUT_MS,
              maxTokens: config.env.AI_MAX_TOKENS,
            }),
        );
        providers.push(new MockAIProvider());
        logger.log(
          `Proveedores de IA: ${clients.map((c) => `${c.name}/${c.model}`).join(' → ')} → mock (último respaldo)`,
        );
        return new CompositeAIProvider(providers);
      },
    },
  ],
  exports: [AI_PROVIDER],
})
@Global()
export class AiModule {}
