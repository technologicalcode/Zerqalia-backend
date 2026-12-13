const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);

export function getByPath(source: unknown, path: string): unknown {
  if (path === '') return source;
  let cur: unknown = source;
  for (const seg of path.split('.')) {
    if (FORBIDDEN.has(seg)) return undefined;
    if (cur === null || typeof cur !== 'object') return undefined;
    if (Array.isArray(cur)) {
      const idx = Number(seg);
      if (!Number.isInteger(idx)) return undefined;
      cur = cur[idx];
    } else {
      if (!Object.prototype.hasOwnProperty.call(cur, seg)) return undefined;
      cur = (cur as Record<string, unknown>)[seg];
    }
  }
  return cur;
}