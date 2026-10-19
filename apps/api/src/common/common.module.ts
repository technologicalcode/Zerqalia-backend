import { Global, Module } from '@nestjs/common';
import { AppConfigService } from './config/app-config.service';
import { EncryptionService } from './crypto/encryption.service';
import { MailService } from './mail/mail.service';

@Global()
@Module({
  providers: [AppConfigService, EncryptionService, MailService],
  exports: [AppConfigService, EncryptionService, MailService],
})
export class CommonModule {}
