import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import { config as loadDotenv } from 'dotenv';
import { resolve } from 'path';
import { WorkerModule } from './worker.module';

loadDotenv({ path: resolve(__dirname, '../../../.env') });
loadDotenv({ path: resolve(process.cwd(), '.env') });

async function bootstrap() {
  const app = await NestFactory.createApplicationContext(WorkerModule, { bufferLogs: true });
  app.useLogger(app.get(Logger));
}

void bootstrap();
