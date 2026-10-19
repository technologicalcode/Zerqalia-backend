import { EncryptionService } from './encryption.service';
import { AppConfigService } from '../config/app-config.service';

describe('EncryptionService', () => {
  const service = new EncryptionService({
    env: { ENCRYPTION_KEY: 'ab'.repeat(32) },
  } as unknown as AppConfigService);

  it('cifra y descifra', () => {
    const secret = 'super-secret-token';
    const cipher = service.encrypt(secret);
    expect(cipher).not.toContain(secret);
    expect(service.decrypt(cipher)).toBe(secret);
  });

  it('redacta secretos en texto', () => {
    const redacted = service.redact('Authorization: Bearer abcdef123');
    expect(redacted).not.toContain('abcdef123');
  });
});
