import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  ContextStatus,
  ExecutionStatus,
  HttpMethod,
  IntegrationKind,
  IntegrationStatus,
  OperationLifecycle,
  Prisma,
  StepStatus,
  UsageMetric,
} from '@prisma/client';
import {
  ErrorCodes,
  ExecutionPlan,
  ExecutionPlanSchema,
  ExplainResultSchema,
  assertPlanHasNoSideChannels,
  normalizeExecutionPlan,
} from '@zerqalia/shared';
import { PERMISSIONS } from '@zerqalia/shared';
import { RequestAuth } from '../../common/auth/current-user';
import { requireOrg } from '../../common/auth/org-scope.util';
import { AppConfigService } from '../../common/config/app-config.service';
import { AppError } from '../../common/errors/app-error';
import { PrismaService } from '../../common/prisma/prisma.service';
import { redactObject } from '../../common/redaction';
import { AuditService } from '../audit/audit.service';
import { AI_PROVIDER } from '../ai/ai.module';
import { AIProvider, CatalogOperation, ConversationTurn } from '../ai/ai.types';
import { IntegrationsService } from '../integrations/integrations.service';
import { TokenService } from '../auth-routes/token.service';
import { UsageService } from '../usage/usage.service';
import { DemoRestAdapter } from './adapters/demo.adapter';
import { AppliedAuth, HttpRestAdapter } from './adapters/http.adapter';
import { validateArguments } from './argument-validator';
import { NormalizedResult, StepOutput, extractRows, normalizeExecution, previewForAi } from './result-normalizer';

/** Algunos modelos devuelven highlights/limitations como objeto o texto: se pasan a lista. */
function coerceExplain(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const out = { ...(raw as Record<string, unknown>) };
  for (const key of ['highlights', 'limitations']) {
    const v = out[key];
    if (typeof v === 'string') out[key] = v.trim() ? [v] : [];
    else if (v && typeof v === 'object' && !Array.isArray(v)) out[key] = Object.values(v).map((x) => String(x));
    if (Array.isArray(out[key])) out[key] = (out[key] as unknown[]).map((x) => String(x).slice(0, 400)).slice(0, 20);
  }
  return out;
}
import { QueueService } from '../../common/queue/queue.service';

@Injectable()
export class ExecutionService {
  private readonly logger = new Logger(ExecutionService.name);
  private readonly demo = new DemoRestAdapter();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    @Inject(AI_PROVIDER) private readonly ai: AIProvider,
    private readonly usage: UsageService,
    private readonly integrations: IntegrationsService,
    private readonly audit: AuditService,
    private readonly queue: QueueService,
    private readonly authTokens: TokenService,
  ) {}

  async get(auth: RequestAuth, executionId: string) {
    const run = await this.prisma.executionRun.findUnique({
      where: { id: executionId },
      include: { steps: true, reports: true },
    });
    if (!run) throw AppError.notFound();
    requireOrg(auth, run.organizationId);
    return run;
  }

  async cancel(auth: RequestAuth, executionId: string) {
    const run = await this.prisma.executionRun.findUnique({ where: { id: executionId } });
    if (!run) throw AppError.notFound();
    const membership = requireOrg(auth, run.organizationId);
    if (!membership.permissions.includes(PERMISSIONS.EXECUTIONS_CANCEL)) throw AppError.forbidden();
    if (['SUCCEEDED', 'FAILED', 'CANCELLED'].includes(run.status)) {
      return run;
    }
    const updated = await this.prisma.executionRun.update({
      where: { id: executionId },
      data: { cancelRequested: true },
    });
    await this.audit.record({
      organizationId: run.organizationId,
      userId: auth.user.id,
      action: 'execution.cancel',
      resourceType: 'execution',
      resourceId: executionId,
    });
    return updated;
  }

  async process(executionId: string): Promise<void> {
    const run = await this.prisma.executionRun.findUnique({ where: { id: executionId } });
    if (!run) return;
    if (['SUCCEEDED', 'FAILED', 'CANCELLED'].includes(run.status)) return;

    let tokenReservationId: string | undefined;
    let execReservationId: string | undefined;

    try {
      if (run.cancelRequested) {
        await this.finish(run.id, ExecutionStatus.CANCELLED, { errorCode: ErrorCodes.EXECUTION_CANCELLED });
        return;
      }

      await this.setStatus(run.id, ExecutionStatus.PLANNING);
      const catalog = await this.loadCatalog(run.organizationId);
      const history = await this.loadConversationHistory(run);
      const rawPlan = await this.ai.plan({
        question: run.question,
        operations: catalog,
        history,
        today: this.today(),
      });
      const normalizedPlan = normalizeExecutionPlan(
        rawPlan,
        catalog.map((op) => ({ id: op.id, name: op.name, path: op.path, argumentSchema: op.argumentSchema })),
        run.question,
      );
      assertPlanHasNoSideChannels(normalizedPlan);
      const parsed = ExecutionPlanSchema.safeParse(normalizedPlan);
      if (!parsed.success) {
        this.logger.warn(`plan_invalid ${JSON.stringify(parsed.error.flatten())}`);
        throw new AppError(ErrorCodes.PLAN_INVALID, 'El plan de la IA no es válido', 400, parsed.error.flatten());
      }
      const plan = this.authorizePlan(parsed.data, catalog);

      if (plan.steps.length === 0) {
        await this.replyWithoutSources(run, plan);
        return;
      }

      await this.prisma.executionRun.update({
        where: { id: run.id },
        data: { plan: plan as object, status: ExecutionStatus.VALIDATING },
      });

      const execRes = await this.usage.reserve({
        organizationId: run.organizationId,
        metric: UsageMetric.EXECUTIONS,
        amount: 1,
        executionId: run.id,
        description: 'Ejecución de pregunta',
      });
      execReservationId = execRes.id;
      const tokenRes = await this.usage.reserve({
        organizationId: run.organizationId,
        metric: UsageMetric.TOKENS,
        amount: 4000,
        executionId: run.id,
        description: 'Reserva estimada de tokens',
      });
      tokenReservationId = tokenRes.id;

      if (await this.wasCancelled(run.id)) {
        await this.usage.release(execReservationId);
        await this.usage.release(tokenReservationId);
        await this.finish(run.id, ExecutionStatus.CANCELLED, { errorCode: ErrorCodes.EXECUTION_CANCELLED });
        return;
      }

      await this.setStatus(run.id, ExecutionStatus.RUNNING);
      const stepOutputs: StepOutput[] = [];
      const catalogById = new Map(catalog.map((op) => [op.id, op]));

      for (const step of plan.steps) {
        if (await this.wasCancelled(run.id)) {
          throw new AppError(ErrorCodes.EXECUTION_CANCELLED, 'Ejecución cancelada', 409);
        }
        const started = Date.now();
        const operation = await this.prisma.operation.findFirst({
          where: { id: step.operationId, organizationId: run.organizationId },
          include: { integration: true },
        });
        if (!operation) throw new AppError(ErrorCodes.OPERATION_NOT_EXECUTABLE, 'Operación ausente', 400);
        const tool = await this.prisma.toolExecution.create({
          data: {
            organizationId: run.organizationId,
            executionId: run.id,
            operationId: operation.id,
            stepId: step.id,
            status: StepStatus.RUNNING,
            arguments: step.arguments as Prisma.InputJsonValue,
          },
        });
        try {
          const args = validateArguments(
            operation.argumentSchema as Record<string, unknown>,
            step.arguments as Record<string, unknown>,
          );
          const result = await this.executeOperation(operation, args);
          await this.prisma.toolExecution.update({
            where: { id: tool.id },
            data: {
              status: StepStatus.SUCCEEDED,
              durationMs: Date.now() - started,
              rowCount: result.rowCount,
              preview: redactObject(result.payload) as Prisma.InputJsonValue,
              finishedAt: new Date(),
            },
          });
          stepOutputs.push({
            stepId: step.id,
            operationName: operation.name,
            label: step.label,
            payload: result.payload,
            operationId: operation.id,
            arguments: args,
            fieldDefinitions: catalogById.get(operation.id)?.fieldDefinitions,
            ignoredArguments: step.ignoredArguments,
          });
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Error de fuente';
          await this.prisma.toolExecution.update({
            where: { id: tool.id },
            data: {
              status: StepStatus.FAILED,
              durationMs: Date.now() - started,
              errorCode: err instanceof AppError ? err.code : ErrorCodes.SOURCE_FAILED,
              errorMessage: message.slice(0, 400),
              finishedAt: new Date(),
            },
          });
          stepOutputs.push({
            stepId: step.id,
            operationName: operation.name,
            label: step.label,
            failed: message,
            ignoredArguments: step.ignoredArguments,
          });
        }
      }

      const normalized = normalizeExecution({
        question: run.question,
        steps: stepOutputs,
        calculations: plan.calculations,
      });
      const explain = await this.explainResults(run.question, normalized, history);
      const partial = normalized.sourceFailures.length > 0;
      const status = partial
        ? stepOutputs.every((s) => s.failed)
          ? ExecutionStatus.FAILED
          : ExecutionStatus.PARTIAL
        : ExecutionStatus.SUCCEEDED;

      await this.prisma.executionRun.update({
        where: { id: run.id },
        data: {
          status,
          resultSummary: normalized as object,
          explanation: explain.explanation,
          tokensIn: 800,
          tokensOut: 400,
          estimatedCostMilli: 0,
          finishedAt: new Date(),
          errorMessage: partial ? 'Algunas fuentes fallaron' : null,
        },
      });

      if (run.conversationId) {
        await this.prisma.message.create({
          data: {
            organizationId: run.organizationId,
            conversationId: run.conversationId,
            role: 'ASSISTANT',
            content: this.formatAnswer(explain.explanation, normalized),
            executionId: run.id,
            metadata: {
              highlights: explain.highlights,
              limitations: explain.limitations,
              demo: normalized.demo,
            } as Prisma.InputJsonValue,
          },
        });
      }

      await this.usage.commit(execReservationId, status === ExecutionStatus.FAILED ? 0 : 1);
      await this.usage.commit(tokenReservationId, 1200);

      if (
        (plan.expectedOutput === 'excel' || plan.expectedOutput === 'answer_and_excel') &&
        status !== ExecutionStatus.FAILED
      ) {
        await this.queue.enqueueReportFromExecution(run.id, 'XLSX');
      }
      if (
        (plan.expectedOutput === 'pdf' || plan.expectedOutput === 'answer_and_pdf') &&
        status !== ExecutionStatus.FAILED
      ) {
        await this.queue.enqueueReportFromExecution(run.id, 'PDF');
      }

      await this.audit.record({
        organizationId: run.organizationId,
        userId: run.userId,
        action: 'execution.finished',
        resourceType: 'execution',
        resourceId: run.id,
        metadata: { status, provider: this.ai.usedName ?? this.ai.name },
        correlationId: run.correlationId,
      });
    } catch (err) {
      this.logger.error({ err, executionId }, 'execution_failed');
      if (execReservationId) await this.usage.release(execReservationId);
      if (tokenReservationId) await this.usage.release(tokenReservationId);
      const code = err instanceof AppError ? err.code : ErrorCodes.INTERNAL_ERROR;
      if (code === ErrorCodes.AI_UNAVAILABLE) {
        await this.replyWithoutSources(run, {
          objective: run.question,
          expectedOutput: 'answer',
          steps: [],
          calculations: [],
        });
        return;
      }
      const message = err instanceof Error ? err.message : 'Error interno';
      const status =
        code === ErrorCodes.EXECUTION_CANCELLED ? ExecutionStatus.CANCELLED : ExecutionStatus.FAILED;
      await this.finish(run.id, status, { errorCode: code, errorMessage: message.slice(0, 400) });
      if (run.conversationId) {
        await this.prisma.message.create({
          data: {
            organizationId: run.organizationId,
            conversationId: run.conversationId,
            role: 'ASSISTANT',
            content: `No pude completar la consulta: ${message}`,
            executionId: run.id,
            metadata: { error: true },
          },
        });
      }
    }
  }

  private async replyWithoutSources(run: { id: string; organizationId: string; conversationId: string | null }, plan: ExecutionPlan) {
    const explanation =
      'Puedo ayudarte a consultar las métricas de tus APIs conectadas. Pregunta, por ejemplo, por las atenciones de este mes comparado con el anterior.';
    await this.prisma.executionRun.update({
      where: { id: run.id },
      data: {
        plan: plan as object,
        status: ExecutionStatus.SUCCEEDED,
        explanation,
        resultSummary: {
          tables: [],
          notes: ['Sin consulta a fuentes'],
          demo: false,
          sourceFailures: [],
          sources: [],
        } as Prisma.InputJsonValue,
        finishedAt: new Date(),
        errorMessage: null,
      },
    });
    if (run.conversationId) {
      await this.prisma.message.create({
        data: {
          organizationId: run.organizationId,
          conversationId: run.conversationId,
          role: 'ASSISTANT',
          content: explanation,
          executionId: run.id,
        },
      });
    }
  }

  private async loadConversationHistory(run: {
    id: string;
    organizationId: string;
    conversationId: string | null;
  }): Promise<ConversationTurn[]> {
    if (!run.conversationId) return [];
    const rows = await this.prisma.message.findMany({
      where: {
        conversationId: run.conversationId,
        organizationId: run.organizationId,
        NOT: { executionId: run.id },
      },
      orderBy: { createdAt: 'desc' },
      take: 12,
      select: { role: true, content: true },
    });
    return rows.reverse().map((row) => ({
      role: row.role === 'ASSISTANT' ? 'assistant' : 'user',
      content: row.content.slice(0, 1200),
    }));
  }

  private async explainResults(
    question: string,
    normalized: NormalizedResult,
    history: ConversationTurn[],
  ) {
    try {
      const explainRaw = await this.ai.explain({
        question,
        normalized: previewForAi(normalized),
        history,
      });
      return ExplainResultSchema.parse(coerceExplain(explainRaw));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(`explain_fallback_local ${message}`);
      const highlights = normalized.tables[0]?.rows.slice(0, 5).map((row) =>
        Object.values(row).join(' · '),
      );
      return {
        explanation: this.formatAnswer(
          [
            'Consulté las fuentes autorizadas y preparé el resumen con los datos disponibles.',
            ...normalized.notes,
          ].join(' '),
          normalized,
        ),
        highlights: highlights ?? [],
        limitations: normalized.notes,
      };
    }
  }

  private authorizePlan(plan: ExecutionPlan, catalog: CatalogOperation[]): ExecutionPlan {
    const allowed = new Set(catalog.map((c) => c.id));
    for (const step of plan.steps) {
      if (!allowed.has(step.operationId)) {
        throw new AppError(
          ErrorCodes.PLAN_INVALID,
          'El plan incluye una operación que no está en el catálogo aprobado',
          400,
        );
      }
    }
    return plan;
  }

  private async loadCatalog(organizationId: string): Promise<CatalogOperation[]> {
    const operations = await this.prisma.operation.findMany({
      where: {
        organizationId,
        enabled: true,
        lifecycle: OperationLifecycle.ENABLED,
        httpMethod: HttpMethod.GET,
        integration: { status: IntegrationStatus.ACTIVE },
      },
      include: {
        integration: true,
        contexts: { where: { status: ContextStatus.APPROVED }, orderBy: { version: 'desc' }, take: 1 },
      },
    });
    const observed = await this.observedFields(operations.map((op) => op.id), organizationId);
    return operations
      .filter((op) => op.contexts[0])
      .map((op) => ({
        id: op.id,
        name: op.name,
        description: op.description,
        path: op.path,
        method: op.httpMethod,
        purpose: op.contexts[0].purpose,
        functionalDescription: op.contexts[0].functionalDescription,
        argumentSchema: op.argumentSchema as Record<string, unknown>,
        fieldDefinitions: op.contexts[0].fieldDefinitions as Record<string, unknown>,
        observedFields: observed.get(op.id) ?? [],
        examples: op.contexts[0].examples as Record<string, unknown>,
        integrationName: op.integration.name,
      }));
  }

  private async executeOperation(
    operation: Prisma.OperationGetPayload<{ include: { integration: true } }>,
    args: Record<string, unknown>,
  ): Promise<{ payload: unknown; rowCount: number }> {
    if (operation.httpMethod !== HttpMethod.GET) {
      throw new AppError(ErrorCodes.OPERATION_NOT_EXECUTABLE, 'Solo se ejecutan operaciones GET', 400);
    }
    if (operation.integration.status !== IntegrationStatus.ACTIVE) {
      throw new AppError(ErrorCodes.INTEGRATION_INACTIVE, 'La integración no está activa', 400);
    }
    const approved = await this.prisma.operationContextVersion.findFirst({
      where: { operationId: operation.id, status: ContextStatus.APPROVED },
    });
    if (!approved) {
      throw new AppError(ErrorCodes.CONTEXT_NOT_APPROVED, 'No hay contexto aprobado', 400);
    }
    if (operation.integration.kind === IntegrationKind.DEMO_REST) {
      return this.demo.execute({
        baseUrl: operation.integration.baseUrl,
        path: operation.path,
        args,
      });
    }
    let auth: AppliedAuth | undefined;
    if (operation.authRouteId) {
      auth = await this.authTokens.authFor(operation.organizationId, operation.authRouteId);
    }
    const secret = await this.integrations.loadSecret(operation.integrationId);
    const http = new HttpRestAdapter(this.config.ssrfPolicy);
    return http.execute({
      integration: operation.integration,
      path: operation.path,
      method: 'GET',
      args,
      secret,
      auth,
      timeoutMs: Math.min(operation.timeoutMs, operation.integration.timeoutMs),
      maxResponseBytes: Math.min(operation.maxResponseBytes, operation.integration.maxResponseBytes),
    });
  }

  /**
   * Nombres de campo vistos en la última respuesta real de cada endpoint. Completan el
   * diccionario para que la IA no adivine nombres (solo nombres, nunca valores).
   */
  private async observedFields(operationIds: string[], organizationId: string): Promise<Map<string, string[]>> {
    const out = new Map<string, string[]>();
    if (!operationIds.length) return out;
    const last = await this.prisma.toolExecution.findMany({
      where: { organizationId, operationId: { in: operationIds }, status: StepStatus.SUCCEEDED },
      orderBy: { createdAt: 'desc' },
      distinct: ['operationId'],
      select: { operationId: true, preview: true },
    });
    for (const t of last) {
      const names = new Set<string>();
      for (const row of extractRows(t.preview).slice(0, 50)) {
        for (const [k, v] of Object.entries(row)) if (v === null || typeof v !== 'object') names.add(k);
      }
      if (names.size) out.set(t.operationId, [...names].slice(0, 60));
    }
    return out;
  }

  /** Fecha de hoy (zona horaria del servidor) para que la IA resuelva "este mes", "ayer", etc. */
  private today(): { date: string; weekday: string; timeZone: string } {
    const now = new Date();
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    const date = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
    const weekday = new Intl.DateTimeFormat('es', { timeZone, weekday: 'long' }).format(now);
    return { date, weekday, timeZone };
  }

  private formatAnswer(explanation: string, normalized: NormalizedResult): string {
    const failures = normalized.sourceFailures.length
      ? `\n\nLimitaciones: ${normalized.sourceFailures.map((f) => f.message).join('; ')}`
      : '';
    const demo = normalized.demo ? '\n\nNota: datos de demostración.' : '';
    return `${explanation}${failures}${demo}`;
  }

  private async setStatus(id: string, status: ExecutionStatus) {
    await this.prisma.executionRun.update({ where: { id }, data: { status, startedAt: new Date() } });
  }

  private async wasCancelled(id: string): Promise<boolean> {
    const run = await this.prisma.executionRun.findUnique({ where: { id }, select: { cancelRequested: true } });
    return Boolean(run?.cancelRequested);
  }

  private async finish(
    id: string,
    status: ExecutionStatus,
    extra: { errorCode?: string; errorMessage?: string },
  ) {
    await this.prisma.executionRun.update({
      where: { id },
      data: { status, finishedAt: new Date(), ...extra },
    });
  }
}
