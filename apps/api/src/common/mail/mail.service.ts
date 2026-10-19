import { Injectable, Logger } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service';

export interface OutboundEmail {
  to: string;
  subject: string;
  text: string;
}

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);

  constructor(private readonly config: AppConfigService) {}

  async send(email: OutboundEmail): Promise<void> {
    if (this.config.env.MAIL_DRIVER === 'none') return;
    this.logger.log(`correo ${email.subject} → destinatario (from=${this.config.env.MAIL_FROM})`);
  }
}
