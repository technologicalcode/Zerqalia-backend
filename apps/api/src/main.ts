import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import { config as loadDotenv } from 'dotenv';
import { resolve } from 'path';
import { AppModule } from './app.module';
import { AppConfigService } from './common/config/app-config.service';

loadDotenv({ path: resolve(__dirname, '../../../.env') });
loadDotenv({ path: resolve(process.cwd(), '.env') });

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  app.useLogger(app.get(Logger));
  const config = app.get(AppConfigService);

  app.use(helmet());
  app.enableCors({ origin: config.corsOrigins, credentials: true });
  app.setGlobalPrefix(config.env.API_PREFIX, {
    exclude: ['health', 'health/ready', 'docs', 'docs-json'],
  });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  const swagger = new DocumentBuilder()
    .setTitle('ZERQALIA API')
    .setDescription('Conecta. Pregunta. Comprende. API REST v1.')
    .setVersion('1.0.0')
    .addBearerAuth()
    .build();
  const document = SwaggerModule.createDocument(app, swagger);
  SwaggerModule.setup('docs', app, document);

  await app.listen(config.env.PORT);
}

void bootstrap();
