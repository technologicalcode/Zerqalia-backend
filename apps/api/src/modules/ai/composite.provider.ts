import { Logger } from '@nestjs/common';
import { ErrorCodes } from '@zerqalia/shared';
import { AppError } from '../../common/errors/app-error';
import { AIProvider, ExplainRequest, PlanRequest } from './ai.types';

export class CompositeAIProvider implements AIProvider {
  private readonly logger = new Logger(CompositeAIProvider.name);
  readonly name: string;
  usedName: string;

  constructor(private readonly providers: AIProvider[]) {
    this.name = providers.map((provider) => provider.name).join('→') || 'none';
    this.usedName = providers[0]?.name ?? 'none';
  }

  async plan(input: PlanRequest): Promise<unknown> {
    return this.tryProviders((provider) => provider.plan(input), 'plan');
  }

  async explain(input: ExplainRequest): Promise<unknown> {
    return this.tryProviders((provider) => provider.explain(input), 'explain');
  }

  private async tryProviders(
    run: (provider: AIProvider) => Promise<unknown>,
    purpose: string,
  ): Promise<unknown> {
    const errors: string[] = [];
    for (let index = 0; index < this.providers.length; index += 1) {
      const provider = this.providers[index]!;
      const next = this.providers[index + 1];
      try {
        const result = await run(provider);
        this.usedName = provider.usedName ?? provider.name;
        if (index > 0) {
          this.logger.log(
            `IA ${purpose} continuó con ${this.usedName} usando el mismo contexto de la conversación`,
          );
        }
        return result;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.logger.warn(`IA ${provider.name} no usable en ${purpose}: ${message}`);
        errors.push(`${provider.name}: ${message}`);
        if (next) {
          this.logger.warn(
            `Reintento ${purpose} con ${next.name}: se reenvía pregunta, catálogo e historial de la conversación`,
          );
        }
      }
    }
    throw new AppError(
      ErrorCodes.AI_UNAVAILABLE,
      `Ningún proveedor de IA pudo completar ${purpose}`,
      503,
      errors,
    );
  }
}
