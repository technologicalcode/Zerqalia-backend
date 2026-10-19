const SENSITIVE_KEYS = new Set([
  'password',
  'secret',
  'token',
  'apiKey',
  'apikey',
  'authorization',
  'bearerToken',
  'ciphertext',
  'credential',
]);

const NAME_KEYS = new Set(['paciente', 'patient', 'patientname', 'nombrepaciente']);

export function redactObject(input: unknown, depth = 0): unknown {
  if (depth > 8) return '[truncated]';
  if (Array.isArray(input)) {
    return input.slice(0, 50).map((v) => redactObject(v, depth + 1));
  }
  if (input && typeof input === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      const key = k.toLowerCase();
      if (SENSITIVE_KEYS.has(key) || key.includes('secret') || key.includes('token')) {
        out[k] = '[REDACTED]';
      } else if (NAME_KEYS.has(key) && typeof v === 'string') {
        out[k] = initials(v);
      } else {
        out[k] = redactObject(v, depth + 1);
      }
    }
    return out;
  }
  return input;
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .map((p) => `${p[0] ?? ''}.`)
    .join(' ');
}
