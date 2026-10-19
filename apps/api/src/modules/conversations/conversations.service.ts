import { Injectable } from '@nestjs/common';
import { ExecutionStatus } from '@prisma/client';
import { randomUUID } from 'crypto';
import { PERMISSIONS } from '@zerqalia/shared';
import { RequestAuth } from '../../common/auth/current-user';
import { requireOrg } from '../../common/auth/org-scope.util';
import { AppError } from '../../common/errors/app-error';
import { PrismaService } from '../../common/prisma/prisma.service';
import { QueueService } from '../../common/queue/queue.service';
import { CreateConversationDto, SendMessageDto } from './conversations.dto';

@Injectable()
export class ConversationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly queue: QueueService,
  ) {}

  async create(auth: RequestAuth, organizationId: string, dto: CreateConversationDto) {
    const membership = requireOrg(auth, organizationId);
    if (!membership.permissions.includes(PERMISSIONS.CONVERSATIONS_WRITE)) throw AppError.forbidden();
    return this.prisma.conversation.create({
      data: {
        organizationId,
        userId: auth.user.id,
        title: dto.title?.trim() || 'Nueva consulta',
      },
    });
  }

  async list(auth: RequestAuth, organizationId: string) {
    requireOrg(auth, organizationId);
    return this.prisma.conversation.findMany({
      where: { organizationId },
      orderBy: { updatedAt: 'desc' },
      take: 50,
    });
  }

  async get(auth: RequestAuth, conversationId: string) {
    const conversation = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
      include: { executionRuns: { orderBy: { createdAt: 'desc' }, take: 5 } },
    });
    if (!conversation) throw AppError.notFound();
    requireOrg(auth, conversation.organizationId);
    return conversation;
  }

  async messages(auth: RequestAuth, conversationId: string) {
    const conversation = await this.get(auth, conversationId);
    return this.prisma.message.findMany({
      where: { conversationId: conversation.id, organizationId: conversation.organizationId },
      orderBy: { createdAt: 'asc' },
    });
  }

  async send(auth: RequestAuth, conversationId: string, dto: SendMessageDto) {
    const conversation = await this.prisma.conversation.findUnique({ where: { id: conversationId } });
    if (!conversation) throw AppError.notFound();
    const membership = requireOrg(auth, conversation.organizationId);
    if (!membership.permissions.includes(PERMISSIONS.EXECUTIONS_RUN)) throw AppError.forbidden();

    const message = await this.prisma.message.create({
      data: {
        organizationId: conversation.organizationId,
        conversationId: conversation.id,
        role: 'USER',
        content: dto.content.trim(),
      },
    });

    const title =
      conversation.title === 'Nueva consulta' ? dto.content.trim().slice(0, 80) : conversation.title;
    await this.prisma.conversation.update({
      where: { id: conversation.id },
      data: { title, updatedAt: new Date() },
    });

    const execution = await this.prisma.executionRun.create({
      data: {
        organizationId: conversation.organizationId,
        conversationId: conversation.id,
        userId: auth.user.id,
        status: ExecutionStatus.PENDING,
        question: dto.content.trim(),
        correlationId: randomUUID(),
      },
    });

    await this.prisma.message.update({
      where: { id: message.id },
      data: { executionId: execution.id },
    });

    await this.queue.enqueueExecution(execution.id);
    return { message, executionId: execution.id, status: execution.status };
  }
}
