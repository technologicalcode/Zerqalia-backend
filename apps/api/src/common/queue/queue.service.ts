import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { Queue, Worker, Job } from 'bullmq';
import { ReportFormat } from '@prisma/client';
import { AppConfigService } from '../config/app-config.service';
import { RedisService } from '../redis/redis.service';
import { PrismaService } from '../prisma/prisma.service';

export const EXECUTION_QUEUE = 'zerqalia-executions';
export const REPORT_QUEUE = 'zerqalia-reports';

@Injectable()
export class QueueService implements OnModuleDestroy {
  private readonly logger = new Logger(QueueService.name);
  private executionQueue?: Queue;
  private reportQueue?: Queue;
  private workers: Worker[] = [];

  constructor(
    private readonly config: AppConfigService,
    private readonly redis: RedisService,
    private readonly prisma: PrismaService,
    private readonly moduleRef: ModuleRef,
  ) {
    if (this.config.env.QUEUE_DRIVER === 'bullmq' && this.redis.client) {
      const connection = this.redis.client;
      this.executionQueue = new Queue(EXECUTION_QUEUE, { connection });
      this.reportQueue = new Queue(REPORT_QUEUE, { connection });
    }
  }

  startWorkers(): void {
    if (this.config.env.QUEUE_DRIVER !== 'bullmq' || !this.redis.client) return;
    const connection = this.redis.client;
    this.workers.push(
      new Worker(
        EXECUTION_QUEUE,
        async (job: Job<{ executionId: string }>) => {
          const { ExecutionService } = await import('../../modules/execution/execution.service');
          const service = this.moduleRef.get(ExecutionService, { strict: false });
          await service.process(job.data.executionId);
        },
        { connection, concurrency: 4 },
      ),
      new Worker(
        REPORT_QUEUE,
        async (job: Job<{ reportId: string }>) => {
          const { ReportingService } = await import('../../modules/reporting/reporting.service');
          const service = this.moduleRef.get(ReportingService, { strict: false });
          await service.process(job.data.reportId);
        },
        { connection, concurrency: 2 },
      ),
    );
    this.logger.log('BullMQ workers started');
  }

  async enqueueExecution(executionId: string): Promise<void> {
    if (this.config.env.QUEUE_DRIVER === 'inline') {
      const { ExecutionService } = await import('../../modules/execution/execution.service');
      const service = this.moduleRef.get(ExecutionService, { strict: false });
      if (this.config.env.QUEUE_SYNC) {
        await service.process(executionId);
      } else {
        setImmediate(() => {
          void service.process(executionId);
        });
      }
      return;
    }
    await this.executionQueue?.add(
      'process',
      { executionId },
      {
        jobId: executionId,
        attempts: 3,
        backoff: { type: 'exponential', delay: 2000 },
        removeOnComplete: 100,
        removeOnFail: 200,
      },
    );
  }

  async enqueueReport(reportId: string): Promise<void> {
    if (this.config.env.QUEUE_DRIVER === 'inline') {
      const { ReportingService } = await import('../../modules/reporting/reporting.service');
      const service = this.moduleRef.get(ReportingService, { strict: false });
      if (this.config.env.QUEUE_SYNC) {
        await service.process(reportId);
      } else {
        setImmediate(() => {
          void service.process(reportId);
        });
      }
      return;
    }
    await this.reportQueue?.add(
      'generate',
      { reportId },
      {
        jobId: reportId,
        attempts: 3,
        backoff: { type: 'exponential', delay: 2000 },
      },
    );
  }

  async enqueueReportFromExecution(executionId: string, format: ReportFormat): Promise<void> {
    const run = await this.prisma.executionRun.findUnique({ where: { id: executionId } });
    if (!run) return;
    const expiresAt = new Date(
      Date.now() + this.config.env.REPORT_EXPIRES_DAYS * 24 * 60 * 60 * 1000,
    );
    const report = await this.prisma.report.create({
      data: {
        organizationId: run.organizationId,
        executionId: run.id,
        conversationId: run.conversationId,
        userId: run.userId,
        format,
        title: `Reporte ${format} — ${run.question.slice(0, 80)}`,
        expiresAt,
      },
    });
    await this.enqueueReport(report.id);
  }

  async onModuleDestroy(): Promise<void> {
    for (const worker of this.workers) {
      await worker.close();
    }
    await this.executionQueue?.close();
    await this.reportQueue?.close();
  }
}
