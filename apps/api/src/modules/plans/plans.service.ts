import { Injectable, OnModuleInit } from '@nestjs/common';
import { UsageMetric } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';

const STARTER_LIMITS: Array<{ metric: UsageMetric; limitValue: number }> = [
  { metric: UsageMetric.USERS, limitValue: 8 },
  // Demo/local: hasta 30 fuentes y holgura para cargar PDFs con muchos endpoints
  { metric: UsageMetric.INTEGRATIONS, limitValue: 30 },
  { metric: UsageMetric.OPERATIONS, limitValue: 200 },
  { metric: UsageMetric.EXECUTIONS, limitValue: 200 },
  { metric: UsageMetric.TOKENS, limitValue: 500_000 },
  { metric: UsageMetric.REPORTS, limitValue: 40 },
  { metric: UsageMetric.RESULT_BYTES, limitValue: 2_000_000 },
];

const BUSINESS_LIMITS: Array<{ metric: UsageMetric; limitValue: number }> = [
  { metric: UsageMetric.USERS, limitValue: 50 },
  { metric: UsageMetric.INTEGRATIONS, limitValue: 25 },
  { metric: UsageMetric.OPERATIONS, limitValue: 200 },
  { metric: UsageMetric.EXECUTIONS, limitValue: 2000 },
  { metric: UsageMetric.TOKENS, limitValue: 5_000_000 },
  { metric: UsageMetric.REPORTS, limitValue: 400 },
  { metric: UsageMetric.RESULT_BYTES, limitValue: 10_000_000 },
];

@Injectable()
export class PlansService implements OnModuleInit {
  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit(): Promise<void> {
    await this.ensureCatalog();
  }

  async ensureCatalog(): Promise<void> {
    await this.upsertPlan(
      'starter',
      'Starter',
      'Plan inicial de ZERQALIA',
      { excel: true, pdf: true, ask: true },
      STARTER_LIMITS,
    );
    await this.upsertPlan(
      'business',
      'Business',
      'Plan para equipos que consultan varias fuentes',
      { excel: true, pdf: true, ask: true, concurrent: true },
      BUSINESS_LIMITS,
    );
  }

  async starterPlanId(): Promise<string> {
    const plan = await this.prisma.plan.findUnique({ where: { code: 'starter' } });
    if (!plan) throw new Error('Missing starter plan');
    return plan.id;
  }

  currentPeriod(now = new Date()): { start: Date; end: Date } {
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
    return { start, end };
  }

  private async upsertPlan(
    code: string,
    name: string,
    description: string,
    features: Record<string, boolean>,
    limits: Array<{ metric: UsageMetric; limitValue: number }>,
  ): Promise<void> {
    const plan = await this.prisma.plan.upsert({
      where: { code },
      update: { name, description, features },
      create: { code, name, description, features },
    });
    for (const limit of limits) {
      await this.prisma.planLimit.upsert({
        where: { planId_metric: { planId: plan.id, metric: limit.metric } },
        update: { limitValue: limit.limitValue },
        create: { planId: plan.id, metric: limit.metric, limitValue: limit.limitValue },
      });
    }
  }
}
