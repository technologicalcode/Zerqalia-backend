import { assertUrlPolicy, isPrivateIPv4, isPrivateIp, parseIntegrationUrl } from './ssrf';
import { AppError } from '../errors/app-error';

const prod = { allowPrivateNetworks: false, allowInsecureHttp: false };

describe('SSRF policy', () => {
  it('bloquea loopback y metadatos', () => {
    expect(isPrivateIPv4('127.0.0.1')).toBe(true);
    expect(isPrivateIPv4('169.254.169.254')).toBe(true);
    expect(isPrivateIPv4('10.0.0.5')).toBe(true);
    expect(isPrivateIPv4('192.168.1.1')).toBe(true);
    expect(isPrivateIPv4('8.8.8.8')).toBe(false);
    expect(isPrivateIp('::1')).toBe(true);
  });

  it('rechaza http en producción', () => {
    const url = parseIntegrationUrl('http://example.com/api');
    expect(() => assertUrlPolicy(url, prod)).toThrow(AppError);
  });

  it('rechaza localhost', () => {
    const url = parseIntegrationUrl('https://localhost/secret');
    expect(() => assertUrlPolicy(url, prod)).toThrow(AppError);
  });

  it('permite https público', () => {
    const url = parseIntegrationUrl('https://api.example.com/v1');
    expect(() => assertUrlPolicy(url, prod)).not.toThrow();
  });
});
