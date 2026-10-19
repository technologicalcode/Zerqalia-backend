import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { Public } from '../../common/auth/decorators';
import { PrismaService } from '../../common/prisma/prisma.service';
import { RedisService } from '../../common/redis/redis.service';

@ApiTags('health')
@SkipThrottle()
@Controller()
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  @Public()
  @Get('health')
  live() {
    return { status: 'ok', product: 'ZERQALIA', time: new Date().toISOString() };
  }

  @Public()
  @Get('health/ready')
  async ready() {
    let database = false;
    let redis = false;
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      database = true;
    } catch {
      database = false;
    }
    try {
      redis = await this.redis.ping();
    } catch {
      redis = false;
    }
    const status = database ? 'ok' : 'degraded';
    return { status, database, redis, time: new Date().toISOString() };
  }
}
