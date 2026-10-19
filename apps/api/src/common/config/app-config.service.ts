import { Injectable } from '@nestjs/common';
import { AppEnv, loadEnv } from './env';
import type { SsrfPolicy } from '../ssrf/ssrf';

@Injectable()
export class AppConfigService {
  readonly env: AppEnv;

  constructor() {
    this.env = loadEnv();
  }

  get corsOrigins(): string[] {
    return this.env.CORS_ORIGINS.split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }

  get isProd(): boolean {
    return this.env.NODE_ENV === 'production';
  }

  /**
   * En development: HTTP + localhost/red privada permitidos (APIs locales de prueba).
   * En test/production: solo si ALLOW_* está en true (los e2e de SSRF siguen estrictos).
   */
  get ssrfPolicy(): SsrfPolicy {
    const isDev = this.env.NODE_ENV === 'development';
    return {
      allowPrivateNetworks: isDev || this.env.ALLOW_PRIVATE_NETWORKS,
      allowInsecureHttp: isDev || this.env.ALLOW_INSECURE_HTTP,
    };
  }
}
