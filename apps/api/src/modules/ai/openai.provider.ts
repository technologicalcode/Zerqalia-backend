import axios, { isAxiosError } from 'axios';
import { Logger } from '@nestjs/common';
import { AIProvider, ConversationTurn, ExplainRequest, PlanRequest } from './ai.types';
import { ResolvedAiClient } from './ai.registry';

const PLAN_SYSTEM = [
  'Eres el planificador de ZERQALIA. Responde SOLO JSON válido, sin markdown.',
  'Forma exacta:',
  '{"objective":"string","expectedOutput":"answer|excel|pdf|answer_and_excel|answer_and_pdf","steps":[{"id":"step_1","operationId":"<uuid del catálogo>","arguments":{},"dependsOn":[]}]}',
  'Reglas:',
  '- expectedOutput es SOLO uno de esos 5 valores, nunca una frase.',
  '- operationId DEBE ser un UUID de operations[].id. No inventes IDs ni uses nombres.',
  '- Si la pregunta es un saludo o no requiere datos, steps debe ser [].',
  '- No incluyas sql, url, code, headers ni endpoints propios.',
  '- Máximo 12 steps. Solo operaciones GET del catálogo.',
  '- Usa el historial de la conversación para no perder el hilo.',
].join('\n');

export class OpenAICompatibleProvider implements AIProvider {
  private readonly logger = new Logger(OpenAICompatibleProvider.name);
  readonly usedName: string;

  constructor(
    readonly name: string,
    private readonly client: ResolvedAiClient,
    private readonly limits: { timeoutMs: number; maxTokens: number },
  ) {
    this.usedName = name;
  }

  async plan(input: PlanRequest): Promise<unknown> {
    const catalog = input.operations.map((op) => ({
      id: op.id,
      name: op.name,
      purpose: op.purpose,
      path: op.path,
      argumentSchema: op.argumentSchema,
      integrationName: op.integrationName,
    }));
    const raw = await this.chat(
      [
        { role: 'system', content: PLAN_SYSTEM },
        ...this.historyMessages(input.history),
        {
          role: 'user',
          content: JSON.stringify({
            question: input.question,
            operations: catalog,
            conversation: input.history ?? [],
          }),
        },
      ],
      'plan',
    );
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new Error(`IA ${this.name} plan no devolvió un objeto JSON`);
    }
    return raw;
  }

  async explain(input: ExplainRequest): Promise<unknown> {
    const raw = await this.chat(
      [
        {
          role: 'system',
          content:
            'Explicas resultados de ZERQALIA. No inventes cifras. Si hay fallos de fuente, menciónalos. Conserva el hilo de la conversación. JSON con explanation, highlights, limitations.',
        },
        ...this.historyMessages(input.history),
        {
          role: 'user',
          content: JSON.stringify({
            question: input.question,
            results: input.normalized,
            conversation: input.history ?? [],
          }),
        },
      ],
      'explain',
    );
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new Error(`IA ${this.name} explain no devolvió un objeto JSON`);
    }
    if (typeof (raw as { explanation?: unknown }).explanation !== 'string') {
      throw new Error(`IA ${this.name} explain sin explanation`);
    }
    return raw;
  }

  private historyMessages(history: ConversationTurn[] | undefined): Array<{ role: string; content: string }> {
    return (history ?? []).map((turn) => ({ role: turn.role, content: turn.content }));
  }

  private async chat(
    messages: Array<{ role: string; content: string }>,
    purpose: string,
  ): Promise<unknown> {
    try {
      return await this.postChat(messages, purpose, true);
    } catch (err) {
      if (this.isJsonFormatRejected(err)) {
        this.logger.warn(`IA ${this.name} no acepta json_object en ${purpose}; reintento sin formato`);
        return this.postChat(messages, purpose, false);
      }
      throw this.wrapError(err, purpose);
    }
  }

  private async postChat(
    messages: Array<{ role: string; content: string }>,
    purpose: string,
    jsonObject: boolean,
  ): Promise<unknown> {
    const response = await axios.post(
      `${this.client.baseUrl.replace(/\/$/, '')}/chat/completions`,
      {
        model: this.client.model,
        temperature: 0,
        max_tokens: this.limits.maxTokens,
        ...(jsonObject ? { response_format: { type: 'json_object' } } : {}),
        messages,
      },
      {
        timeout: this.limits.timeoutMs,
        headers: {
          Authorization: `Bearer ${this.client.apiKey}`,
          'Content-Type': 'application/json',
        },
      },
    );
    const content = response.data?.choices?.[0]?.message?.content;
    if (!content || !String(content).trim()) {
      throw new Error(`IA ${this.name} ${purpose} vacía`);
    }
    this.logger.debug(`IA ${purpose} via ${this.name} (${this.client.model})`);
    const trimmed = String(content)
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/, '');
    try {
      return JSON.parse(trimmed);
    } catch {
      throw new Error(`IA ${this.name} ${purpose} no devolvió JSON válido`);
    }
  }

  private isJsonFormatRejected(err: unknown): boolean {
    if (!isAxiosError(err) || err.response?.status !== 400) return false;
    const text = JSON.stringify(err.response?.data ?? err.message).toLowerCase();
    return text.includes('response_format') || text.includes('json_object') || text.includes('json mode');
  }

  private wrapError(err: unknown, purpose: string): Error {
    if (isAxiosError(err)) {
      const status = err.response?.status;
      const data = err.response?.data as { error?: { message?: string } } | undefined;
      const apiMsg = data?.error?.message || err.message;
      const suffix = status ? ` (${status})` : err.code === 'ECONNABORTED' ? ' (timeout)' : '';
      return new Error(`IA ${this.name} ${purpose} no respondió${suffix}: ${apiMsg}`);
    }
    return err instanceof Error ? err : new Error(String(err));
  }
}
