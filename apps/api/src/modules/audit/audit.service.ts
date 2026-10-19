import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';

type AuditDb = {
  auditLog: {
    create: PrismaService['auditLog']['create'];
  };
};

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async record(
    input: {
      organizationId?: string | null;
      userId?: string | null;
      action: string;
      resourceType: string;
      resourceId?: string | null;
      metadata?: Prisma.InputJsonValue;
      ip?: string | null;
      correlationId?: string | null;
    },
    db: AuditDb = this.prisma,
  ): Promise<void> {
    await db.auditLog.create({
      data: {
        organizationId: input.organizationId ?? null,
        userId: input.userId ?? null,
        action: input.action,
        resourceType: input.resourceType,
        resourceId: input.resourceId ?? null,
        metadata: input.metadata ?? undefined,
        ip: input.ip ?? null,
        correlationId: input.correlationId ?? null,
      },
    });
  }
}
