import { Injectable } from '@nestjs/common';
import { NotificationKind } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';

@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  async notify(input: {
    organizationId: string;
    userId: string;
    kind: NotificationKind;
    title: string;
    body: string;
    resourceType?: string;
    resourceId?: string;
  }): Promise<void> {
    await this.prisma.notification.create({ data: input });
  }
}
