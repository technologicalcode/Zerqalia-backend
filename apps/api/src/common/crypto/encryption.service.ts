import { Injectable } from '@nestjs/common';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';
import { AppConfigService } from '../config/app-config.service';

const SECRET_PATTERNS = [
  /authorization:\s*bearer\s+[^\s]+/gi,
  /api[_-]?key["']?\s*[:=]\s*["']?[^"'\s]+/gi,
  /("?(password|secret|token|apiKey|bearerToken|ciphertext)"?\s*:\s*")[^"]+"/gi,
];

@Injectable()
export class EncryptionService {
  constructor(private readonly config: AppConfigService) {}

  encrypt(plain: string): string {
    const key = Buffer.from(this.config.env.ENCRYPTION_KEY, 'hex');
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
  }

  decrypt(payload: string): string {
    const [ivHex, tagHex, dataHex] = payload.split(':');
    if (!ivHex || !tagHex || !dataHex) {
      throw new Error('Malformed ciphertext');
    }
    const key = Buffer.from(this.config.env.ENCRYPTION_KEY, 'hex');
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(dataHex, 'hex')),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  }

  hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  redact(value: string): string {
    let out = value;
    for (const pattern of SECRET_PATTERNS) {
      out = out.replace(pattern, (match) => {
        if (match.toLowerCase().includes('authorization')) return 'Authorization: Bearer [REDACTED]';
        return match.replace(/:[^"]+/, ':"[REDACTED]"');
      });
    }
    return out;
  }

  containsSecret(value: string, secrets: string[]): boolean {
    return secrets.some((s) => s && s.length > 3 && value.includes(s));
  }
}
