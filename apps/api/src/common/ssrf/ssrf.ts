import { lookup } from 'dns/promises';
import { isIP } from 'net';
import { ErrorCodes } from '@zerqalia/shared';
import { AppError } from '../errors/app-error';

const BLOCKED_HOSTS = new Set([
  'localhost',
  'metadata.google.internal',
  'metadata.google.com',
]);

function ipv4ToInt(ip: string): number {
  return ip.split('.').reduce((acc, oct) => (acc << 8) + Number(oct), 0) >>> 0;
}

function inCidr(ip: string, cidr: string): boolean {
  const [range, bitsRaw] = cidr.split('/');
  const bits = Number(bitsRaw);
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return (ipv4ToInt(ip) & mask) === (ipv4ToInt(range) & mask);
}

export function isPrivateIPv4(ip: string): boolean {
  return (
    inCidr(ip, '0.0.0.0/8') ||
    inCidr(ip, '10.0.0.0/8') ||
    inCidr(ip, '127.0.0.0/8') ||
    inCidr(ip, '169.254.0.0/16') ||
    inCidr(ip, '172.16.0.0/12') ||
    inCidr(ip, '192.168.0.0/16') ||
    inCidr(ip, '224.0.0.0/4') ||
    inCidr(ip, '255.255.255.255/32')
  );
}

export function isPrivateIPv6(ip: string): boolean {
  const normalized = ip.toLowerCase();
  return (
    normalized === '::1' ||
    normalized === '::' ||
    normalized.startsWith('fc') ||
    normalized.startsWith('fd') ||
    normalized.startsWith('fe80') ||
    normalized.startsWith('::ffff:127.') ||
    normalized.includes('.127.') ||
    normalized.startsWith('::ffff:10.') ||
    normalized.startsWith('::ffff:192.168.') ||
    normalized.startsWith('::ffff:169.254.')
  );
}

export function isPrivateIp(ip: string): boolean {
  const version = isIP(ip);
  if (version === 4) return isPrivateIPv4(ip);
  if (version === 6) return isPrivateIPv6(ip);
  return true;
}

export interface SsrfPolicy {
  allowPrivateNetworks: boolean;
  allowInsecureHttp: boolean;
}

export function parseIntegrationUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new AppError(ErrorCodes.SSRF_BLOCKED, 'URL inválida', 400);
  }
  return url;
}

export function assertUrlPolicy(url: URL, policy: SsrfPolicy): void {
  const protocol = url.protocol.toLowerCase();
  if (protocol === 'http:') {
    if (!policy.allowInsecureHttp) {
      throw new AppError(ErrorCodes.SSRF_BLOCKED, 'Solo se permite HTTPS', 400);
    }
  } else if (protocol !== 'https:') {
    throw new AppError(ErrorCodes.SSRF_BLOCKED, 'Protocolo no permitido', 400);
  }

  const host = url.hostname.toLowerCase();
  if (BLOCKED_HOSTS.has(host) && !policy.allowPrivateNetworks) {
    throw new AppError(ErrorCodes.SSRF_BLOCKED, 'Destino de red bloqueado', 400);
  }
  if (host.endsWith('.local') && !policy.allowPrivateNetworks) {
    throw new AppError(ErrorCodes.SSRF_BLOCKED, 'Destino de red bloqueado', 400);
  }
  if (host === '169.254.169.254' || host === 'metadata') {
    throw new AppError(ErrorCodes.SSRF_BLOCKED, 'Destino de red bloqueado', 400);
  }
  if (isIP(host) && isPrivateIp(host) && !policy.allowPrivateNetworks) {
    throw new AppError(ErrorCodes.SSRF_BLOCKED, 'Destino de red bloqueado', 400);
  }
}

export async function resolveAndAssertHost(url: URL, policy: SsrfPolicy): Promise<string[]> {
  assertUrlPolicy(url, policy);
  if (isIP(url.hostname)) {
    return [url.hostname];
  }
  const results = await lookup(url.hostname, { all: true, verbatim: true });
  const addresses = results.map((r) => r.address);
  if (addresses.length === 0) {
    throw new AppError(ErrorCodes.SSRF_BLOCKED, 'No se pudo resolver el destino', 400);
  }
  for (const ip of addresses) {
    if (isPrivateIp(ip) && !policy.allowPrivateNetworks) {
      throw new AppError(ErrorCodes.SSRF_BLOCKED, 'Destino de red bloqueado', 400);
    }
  }
  return addresses;
}

export function assertRedirectTarget(location: string, policy: SsrfPolicy): URL {
  const url = parseIntegrationUrl(location);
  assertUrlPolicy(url, policy);
  return url;
}
