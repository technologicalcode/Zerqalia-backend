import { Injectable } from '@nestjs/common';
import { LedgerEntryType, ReservationStatus, UsageMetric } from '@prisma/client';
import { randomUUID } from 'crypto';
import { PERMISSIONS } from '@zerqalia/shared';
import { RequestAuth } from '../../common/auth/current-user';
import { requireOrg } from '../../common/auth/org-scope.util';
import { AppError } from '../../common/errors/app-error';
import { PrismaService } from '../../common/prisma/prisma.service';
import { PlansService } from '../plans/plans.service';

@Injectable()
export class UsageService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly plans: PlansService,
  ) {}

  async getPlan(auth: RequestAuth, organizationId: string) {
    requireOrg(auth, organizationId);
    const sub = await this.prisma.organizationSubscription.findUnique({
      where: { organizationId },
      include: { plan: { include: { limits: true } } },
    });
    if (!sub) throw AppError.notFound('La organización no tiene plan');
    return sub;
  }

  async snapshot(auth: RequestAuth, organizationId: string) {
    const membership = requireOrg(auth, organizationId);
    if (!membership.permissions.includes(PERMISSIONS.USAGE_READ)) throw AppError.forbidden();
    const sub = await this.getPlan(auth, organizationId);
    const period = this.plans.currentPeriod();
    const counters = await this.prisma.usageCounter.findMany({
      where: { organizationId, periodStart: period.start },
    });
    return {
      plan: { id: sub.plan.id, code: sub.plan.code, name: sub.plan.name, features: sub.plan.features },
      period: { start: period.start, end: period.end },
      limits: sub.plan.limits.map((limit) => {
        const counter = counters.find((c) => c.metric === limit.metric);
        const used = counter?.used ?? 0;
        const reserved = counter?.reserved ?? 0;
        return {
          metric: limit.metric,
          limit: limit.limitValue,
          used,
          reserved,
          remaining: Math.max(0, limit.limitValue - used - reserved),
        };
      }),
    };
  }

  async history(auth: RequestAuth, organizationId: string) {
    requireOrg(auth, organizationId);
    return this.prisma.usageLedger.findMany({
      where: { organizationId },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  async reserve(input: {
    organizationId: string;
    metric: UsageMetric;
    amount: number;
    executionId?: string;
    description: string;
  }) {
    if (input.amount <= 0) {
      throw AppError.validation('La reserva debe ser positiva');
    }
    const period = this.plans.currentPeriod();
    return this.prisma.$transaction(async (tx) => {
      const sub = await tx.organizationSubscription.findUnique({
        where: { organizationId: input.organizationId },
        include: { plan: { include: { limits: true } } },
      });
      if (!sub) throw AppError.notFound('La organización no tiene plan');
      const limit = sub.plan.limits.find((l) => l.metric === input.metric)?.limitValue ?? 0;

      await tx.$executeRaw`
        INSERT INTO "UsageCounter" (id, "organizationId", metric, "periodStart", used, reserved, "updatedAt")
        VALUES (${randomUUID()}::uuid, ${input.organizationId}::uuid, ${input.metric}::"UsageMetric", ${period.start}, 0, 0, NOW())
        ON CONFLICT ("organizationId", metric, "periodStart") DO NOTHING
      `;

      const rows = await tx.$queryRaw<Array<{ id: string; used: number; reserved: number }>>`
        SELECT id, used, reserved
        FROM "UsageCounter"
        WHERE "organizationId" = ${input.organizationId}::uuid
          AND metric = ${input.metric}::"UsageMetric"
          AND "periodStart" = ${period.start}
        FOR UPDATE
      `;
      const counter = rows[0];
      if (!counter) throw new Error('Usage counter missing');
      if (counter.used + counter.reserved + input.amount > limit) {
        throw AppError.quota(`Cuota de ${input.metric} agotada para este periodo`);
      }

      await tx.usageCounter.update({
        where: { id: counter.id },
        data: { reserved: { increment: input.amount } },
      });

      const reservation = await tx.usageReservation.create({
        data: {
          organizationId: input.organizationId,
          executionId: input.executionId,
          metric: input.metric,
          amount: input.amount,
          status: ReservationStatus.HELD,
          periodStart: period.start,
          periodEnd: period.end,
        },
      });

      await tx.usageLedger.create({
        data: {
          organizationId: input.organizationId,
          reservationId: reservation.id,
          metric: input.metric,
          delta: input.amount,
          type: LedgerEntryType.RESERVE,
          description: input.description,
        },
      });

      return reservation;
    });
  }

  async commit(reservationId: string, actual: number): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const reservation = await tx.usageReservation.findUnique({ where: { id: reservationId } });
      if (!reservation || reservation.status !== ReservationStatus.HELD) return;

      const consumed = Math.min(Math.max(actual, 0), reservation.amount);
      const unused = reservation.amount - consumed;

      const rows = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM "UsageCounter"
        WHERE "organizationId" = ${reservation.organizationId}::uuid
          AND metric = ${reservation.metric}::"UsageMetric"
          AND "periodStart" = ${reservation.periodStart}
        FOR UPDATE
      `;
      const counterId = rows[0]?.id;
      if (counterId) {
        await tx.usageCounter.update({
          where: { id: counterId },
          data: {
            reserved: { decrement: reservation.amount },
            used: { increment: consumed },
          },
        });
      }

      await tx.usageReservation.update({
        where: { id: reservation.id },
        data: { status: ReservationStatus.COMMITTED, amount: consumed },
      });

      await tx.usageLedger.create({
        data: {
          organizationId: reservation.organizationId,
          reservationId: reservation.id,
          metric: reservation.metric,
          delta: 0,
          type: LedgerEntryType.COMMIT,
          description: `Consumo real ${consumed}`,
          metadata: { actual: consumed },
        },
      });

      if (unused > 0) {
        await tx.usageLedger.create({
          data: {
            organizationId: reservation.organizationId,
            reservationId: reservation.id,
            metric: reservation.metric,
            delta: -unused,
            type: LedgerEntryType.RELEASE,
            description: `Liberación de reserva no usada (${unused})`,
          },
        });
      }
    });
  }

  async release(reservationId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const reservation = await tx.usageReservation.findUnique({ where: { id: reservationId } });
      if (!reservation || reservation.status !== ReservationStatus.HELD) return;

      const rows = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM "UsageCounter"
        WHERE "organizationId" = ${reservation.organizationId}::uuid
          AND metric = ${reservation.metric}::"UsageMetric"
          AND "periodStart" = ${reservation.periodStart}
        FOR UPDATE
      `;
      const counterId = rows[0]?.id;
      if (counterId) {
        await tx.usageCounter.update({
          where: { id: counterId },
          data: { reserved: { decrement: reservation.amount } },
        });
      }

      await tx.usageReservation.update({
        where: { id: reservation.id },
        data: { status: ReservationStatus.RELEASED },
      });

      await tx.usageLedger.create({
        data: {
          organizationId: reservation.organizationId,
          reservationId: reservation.id,
          metric: reservation.metric,
          delta: -reservation.amount,
          type: LedgerEntryType.RELEASE,
          description: 'Reserva liberada',
        },
      });
    });
  }

  async releaseAllForExecution(executionId: string): Promise<void> {
    const held = await this.prisma.usageReservation.findMany({
      where: { executionId, status: ReservationStatus.HELD },
    });
    for (const r of held) {
      await this.release(r.id);
    }
  }
}
