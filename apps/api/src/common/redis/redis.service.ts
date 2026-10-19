import { Injectable, OnModuleDestroy } from '@nestjs/common';
import Redis from 'ioredis';
import { AppConfigService } from '../config/app-config.service';

@Injectable()
export class RedisService implements OnModuleDestroy {
  readonly client: Redis | null;

  constructor(config: AppConfigService) {
    if (config.env.QUEUE_DRIVER === 'inline' && config.env.NODE_ENV === 'test') {
      this.client = null;
      return;
    }
    this.client = new Redis(config.env.REDIS_URL, {
      maxRetriesPerRequest: null,
      lazyConnect: true,
    });
  }

  async ping(): Promise<boolean> {
    if (!this.client) return true;
    const result = await this.client.ping();
    return result === 'PONG';
  }

  async onModuleDestroy(): Promise<void> {
    if (this.client) {
      await this.client.quit();
    }
  }
}
