import type { CalculationSpec } from '@zerqalia/shared';
import { redactObject } from '../../common/redaction';
import { getByPath } from './response-reader';

/**
 * Motor de cálculo determinista.
 *
 * La IA solo describe qué calcular (CalculationSpec); aquí se cuentan, suman,
 * agrupan y comparan las filas reales devueltas por las fuentes. Los campos se
 * resuelven contra las filas y el diccionario de campos de cada endpoint: si un
 * campo no existe, el cálculo se omite y se avisa, nunca se rellenan valores.
 */

export type Cell = string | number;

export interface ResultTable {
  name: string;
  columns: string[];
  rows: Array<Record<string, Cell>>;
  /** Tipo de tabla para el dashboard: kpi, grouped, comparison o detail. */
  kind?: 'kpi' | 'grouped' | 'comparison' | 'detail';
  /** Pasos (endpoints) de donde salen las cifras, para trazabilidad. */
  sourceSteps?: string[];
  /** Filas de origen usadas tras aplicar filtros. */
  rowsUsed?: number;
}

export interface SourceTrace {
  stepId: string;
  label: string;
  operationName: string;
  rowsReceived: number;
  /** Total que la fuente dice tener (paginación) cuando lo informa. */
  totalReported?: number;
}

export interface NormalizedResult {
  tables: ResultTable[];
  notes: string[];
  sourceFailures: Array<{ stepId: string; message: string }>;
  sources: SourceTrace[];
  demo: boolean;
}

export interface FieldInfo {
  name: string;
  role?: string;
  description?: string;
}

export interface StepOutput {
  stepId: string;
  operationName: string;
  label?: string;
  payload?: unknown;
  failed?: string;
  /** Diccionario de campos aprobado del endpoint. */
  fieldDefinitions?: unknown;
  ignoredArguments?: string[];
  /** Endpoint y argumentos usados: permite detectar pasos idénticos al comparar. */
  operationId?: string;
  arguments?: Record<string, unknown>;
}

type Row = Record<string, unknown>;

const ROW_KEYS = ['items', 'data', 'results', 'rows', 'records', 'content', 'list', 'registros', 'resultados'];
const TOTAL_KEYS = ['total', 'totalCount', 'total_count', 'totalItems', 'total_items', 'totalRecords', 'total_records', 'count'];
const META_KEYS = ['meta', 'pagination', 'paging', 'page_info', 'pageInfo'];
const STEP_FIELD = '_fuente';
const MAX_DETAIL_ROWS = 500;
const MAX_DETAIL_COLUMNS = 14;
const MAX_GROUPS = 200;

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function objectRows(value: unknown): Row[] | null {
  if (!Array.isArray(value)) return null;
  if (value.length === 0) return [];
  return value.every(isPlainObject) ? (value as Row[]) : null;
}

/** Filas de la respuesta: arreglo raíz, claves habituales (data, items...) o el único arreglo de objetos. */
export function extractRows(payload: unknown): Row[] {
  const direct = objectRows(payload);
  if (direct) return direct;
  if (!isPlainObject(payload)) return [];
  for (const key of ROW_KEYS) {
    const v = payload[key];
    const rows = objectRows(v);
    if (rows) return rows;
    if (isPlainObject(v)) {
      for (const inner of ROW_KEYS) {
        const nested = objectRows(v[inner]);
        if (nested) return nested;
      }
    }
  }
  const candidates = Object.values(payload)
    .map(objectRows)
    .filter((r): r is Row[] => r !== null);
  if (candidates.length === 1) return candidates[0];
  // Un nivel más adentro: {"result": {"items": [...]}}.
  const nested = Object.values(payload)
    .filter(isPlainObject)
    .flatMap((v) => Object.values(v).map(objectRows))
    .filter((r): r is Row[] => r !== null);
  if (nested.length === 1) return nested[0];
  // Un único objeto plano (por ejemplo un detalle) cuenta como una fila.
  const flat = Object.values(payload).every((v) => v === null || typeof v !== 'object');
  return flat && Object.keys(payload).length ? [payload] : [];
}

/** Total que la fuente dice tener cuando pagina (meta.total, pagination.total, total...). */
export function reportedTotal(payload: unknown): number | undefined {
  if (!isPlainObject(payload)) return undefined;
  const containers = [payload, ...META_KEYS.map((k) => payload[k]).filter(isPlainObject)];
  for (const c of containers) {
    for (const key of TOTAL_KEYS) {
      const v = c[key];
      if (typeof v === 'number' && Number.isFinite(v) && v >= 0) return v;
    }
  }
  return undefined;
}

/** Diccionario de campos en cualquiera de sus formas: {campo: "desc"} o {campo: {role, description}}. */
export function parseFieldDefinitions(defs: unknown): FieldInfo[] {
  if (!isPlainObject(defs)) return [];
  return Object.entries(defs).map(([name, raw]) => {
    if (typeof raw === 'string') return { name, description: raw };
    if (isPlainObject(raw)) {
      return {
        name,
        role: typeof raw.role === 'string' ? raw.role : undefined,
        description: typeof raw.description === 'string' ? raw.description : undefined,
      };
    }
    return { name };
  });
}

function readField(row: Row, field: string): unknown {
  if (Object.prototype.hasOwnProperty.call(row, field)) return row[field];
  return field.includes('.') ? getByPath(row, field) : undefined;
}

/** Nombre real del campo en las filas (sin distinguir mayúsculas). null si no existe. */
function resolveField(field: string, available: Set<string>, rows: Row[]): string | null {
  if (available.has(field)) return field;
  const lower = field.toLowerCase();
  for (const name of available) if (name.toLowerCase() === lower) return name;
  if (field.includes('.') && rows.some((r) => getByPath(r, field) !== undefined)) return field;
  return null;
}

function toNumber(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v.trim())) return Number(v.trim());
  return null;
}

const ISO_DATE = /^\d{4}-\d{2}(-\d{2})?([T ][\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$/;

function compare(a: unknown, b: unknown): number | null {
  const na = toNumber(a);
  const nb = toNumber(b);
  if (na !== null && nb !== null && typeof b !== 'string') return na - nb;
  if (typeof a === 'string' && typeof b === 'string' && ISO_DATE.test(a) && ISO_DATE.test(b)) {
    // "2026-11-30T10:00Z" <= "2026-11-30" se compara a la precisión del valor pedido.
    const left = a.slice(0, b.length);
    return left < b ? -1 : left > b ? 1 : 0;
  }
  if (na !== null && nb !== null) return na - nb;
  if (a === undefined || a === null) return null;
  return String(a).localeCompare(String(b), 'es');
}

function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  const na = toNumber(a);
  const nb = toNumber(b);
  if (na !== null && nb !== null) return na === nb;
  return String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();
}

function matchesFilter(row: Row, field: string, op: CalculationSpec['filters'][number]['op'], value: unknown): boolean {
  const v = readField(row, field);
  const list = Array.isArray(value) ? value : [value];
  switch (op) {
    case 'eq':
      return sameValue(v, value);
    case 'neq':
      return !sameValue(v, value);
    case 'in':
      return list.some((x) => sameValue(v, x));
    case 'not_in':
      return !list.some((x) => sameValue(v, x));
    case 'contains':
      return String(v ?? '').toLowerCase().includes(String(value ?? '').toLowerCase());
    default: {
      const c = compare(v, value);
      if (c === null) return false;
      if (op === 'gt') return c > 0;
      if (op === 'gte') return c >= 0;
      if (op === 'lt') return c < 0;
      return c <= 0;
    }
  }
}

function bucketValue(v: unknown, bucket?: 'day' | 'month' | 'year'): string {
  if (v === undefined || v === null || v === '') return 'sin dato';
  const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
  if (!bucket) return s;
  if (!ISO_DATE.test(s)) return s;
  return bucket === 'year' ? s.slice(0, 4) : bucket === 'month' ? s.slice(0, 7) : s.slice(0, 10);
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

const AGG_LABEL: Record<string, string> = {
  count: 'cantidad',
  count_distinct: 'distintos',
  sum: 'suma',
  avg: 'promedio',
  min: 'mínimo',
  max: 'máximo',
};

interface Metric {
  aggregate: CalculationSpec['metrics'][number]['aggregate'];
  field: string | null;
  column: string;
}

function aggregate(rows: Row[], metric: Metric): { value: Cell; skipped: number } {
  if (metric.aggregate === 'count') {
    if (!metric.field) return { value: rows.length, skipped: 0 };
    const present = rows.filter((r) => {
      const v = readField(r, metric.field as string);
      return v !== undefined && v !== null && v !== '';
    });
    return { value: present.length, skipped: rows.length - present.length };
  }
  const values = rows.map((r) => readField(r, metric.field as string));
  if (metric.aggregate === 'count_distinct') {
    const set = new Set(values.filter((v) => v !== undefined && v !== null && v !== '').map((v) => JSON.stringify(v)));
    return { value: set.size, skipped: 0 };
  }
  const nums: number[] = [];
  let skipped = 0;
  for (const v of values) {
    const n = toNumber(v);
    if (n === null) skipped += 1;
    else nums.push(n);
  }
  if (!nums.length) return { value: 'sin dato', skipped };
  switch (metric.aggregate) {
    case 'sum':
      return { value: round(nums.reduce((a, b) => a + b, 0)), skipped };
    case 'avg':
      return { value: round(nums.reduce((a, b) => a + b, 0) / nums.length), skipped };
    case 'min':
      return { value: Math.min(...nums), skipped };
    default:
      return { value: Math.max(...nums), skipped };
  }
}

interface StepData {
  stepId: string;
  label: string;
  operationName: string;
  rows: Row[];
  fields: FieldInfo[];
  callKey?: string;
}

function runCalculation(spec: CalculationSpec, data: StepData[], notes: string[]): ResultTable | null {
  const stepIds = spec.steps.length ? new Set(spec.steps) : null;
  const selected = data.filter((d) => !stepIds || stepIds.has(d.stepId));
  if (!selected.length) {
    notes.push(`"${spec.title}": no hay datos de los pasos indicados; no se calculó.`);
    return null;
  }
  if (spec.compareSteps && selected.length > 1) {
    const keys = new Set(selected.map((d) => d.callKey ?? d.stepId));
    if (keys.size === 1) {
      notes.push(
        `"${spec.title}" no se calculó: los pasos comparados consultaron el mismo endpoint con los mismos parámetros, así que no distinguen periodos ni grupos.`,
      );
      return null;
    }
  }
  const rows: Row[] = selected.flatMap((d) => d.rows.map((r) => ({ ...r, [STEP_FIELD]: d.label })));
  const available = new Set<string>([STEP_FIELD]);
  for (const d of selected) for (const f of d.fields) available.add(f.name);
  for (const r of rows) for (const k of Object.keys(r)) available.add(k);

  const missing: string[] = [];
  const need = (field: string): string | null => {
    const resolved = resolveField(field, available, rows);
    if (!resolved) missing.push(field);
    return resolved;
  };

  const filters = spec.filters.map((f) => ({ ...f, field: need(f.field) }));
  const groupBy = spec.groupBy.map((g) => ({ ...g, field: need(g.field) }));
  const metrics: Metric[] = spec.metrics.map((m) => {
    if (m.aggregate !== 'count' && !m.field) missing.push(`(campo para ${m.aggregate})`);
    const field = m.field ? need(m.field) : null;
    const column =
      m.label?.trim() ||
      (field && m.aggregate !== 'count' ? `${AGG_LABEL[m.aggregate]} de ${field}` : AGG_LABEL[m.aggregate]);
    return { aggregate: m.aggregate, field, column };
  });

  if (missing.length) {
    const known = [...available].filter((f) => f !== STEP_FIELD).slice(0, 30).join(', ');
    notes.push(
      `"${spec.title}" no se calculó: ${missing.map((m) => `"${m}"`).join(', ')} no existe en la respuesta de la fuente. Campos disponibles: ${known || 'ninguno'}.`,
    );
    return null;
  }

  const filtered = rows.filter((r) => filters.every((f) => matchesFilter(r, f.field as string, f.op, f.value)));
  if (rows.length && !filtered.length) {
    // Ayuda a corregir la pregunta: qué valores trae realmente la fuente en los campos filtrados.
    for (const f of filters) {
      if (!['eq', 'in', 'contains'].includes(f.op)) continue;
      const values = [...new Set(rows.map((r) => bucketValue(readField(r, f.field as string))))];
      if (values.length <= 15) {
        notes.push(
          `"${spec.title}": ningún registro cumple ${f.field} ${f.op} ${JSON.stringify(f.value)}. Valores presentes en "${f.field}": ${values.join(', ')}.`,
        );
      }
    }
  }
  const sourceSteps = selected.map((d) => d.stepId);
  const groupCols = groupBy.map((g) => (g.bucket ? `${g.field} (${g.bucket === 'day' ? 'día' : g.bucket === 'month' ? 'mes' : 'año'})` : (g.field as string)));
  const metricCols = metrics.map((m) => m.column);
  const skippedNotes = new Map<string, number>();
  const evalMetrics = (subset: Row[]): Record<string, Cell> => {
    const out: Record<string, Cell> = {};
    for (const m of metrics) {
      const { value, skipped } = aggregate(subset, m);
      out[m.column] = value;
      if (skipped && m.field) skippedNotes.set(m.field, (skippedNotes.get(m.field) ?? 0) + skipped);
    }
    return out;
  };

  let table: ResultTable;
  if (spec.compareSteps) {
    // Una fila por grupo y una columna de métrica por paso, con diferencia y variación.
    const labels = selected.map((d) => d.label);
    const primary = metrics[0];
    const groups = new Map<string, Map<string, Row[]>>();
    for (const r of filtered) {
      const key = JSON.stringify(groupBy.map((g) => bucketValue(readField(r, g.field as string), g.bucket)));
      const byStep = groups.get(key) ?? new Map<string, Row[]>();
      const label = String(r[STEP_FIELD]);
      byStep.set(label, [...(byStep.get(label) ?? []), r]);
      groups.set(key, byStep);
    }
    if (!groupBy.length && !groups.size) groups.set('[]', new Map());
    const out: Array<Record<string, Cell>> = [];
    for (const [key, byStep] of groups) {
      const keyValues = JSON.parse(key) as string[];
      const row: Record<string, Cell> = {};
      groupCols.forEach((c, i) => (row[c] = keyValues[i]));
      for (const label of labels) row[label] = aggregate(byStep.get(label) ?? [], primary).value;
      if (labels.length >= 2) {
        const first = row[labels[0]];
        const last = row[labels[labels.length - 1]];
        if (typeof first === 'number' && typeof last === 'number') {
          row['diferencia'] = round(last - first);
          row['variación %'] = first === 0 ? 'sin base' : round(((last - first) / first) * 100);
        }
      }
      out.push(row);
    }
    const columns = [...groupCols, ...labels, ...(labels.length >= 2 ? ['diferencia', 'variación %'] : [])];
    table = { name: spec.title, columns, rows: out, kind: 'comparison' };
    if (metrics.length > 1) notes.push(`"${spec.title}": la comparación entre pasos usa solo "${primary.column}".`);
  } else if (!groupBy.length) {
    table = { name: spec.title, columns: metricCols, rows: [evalMetrics(filtered)], kind: 'kpi' };
  } else {
    const groups = new Map<string, Row[]>();
    for (const r of filtered) {
      const key = JSON.stringify(groupBy.map((g) => bucketValue(readField(r, g.field as string), g.bucket)));
      groups.set(key, [...(groups.get(key) ?? []), r]);
    }
    const out = [...groups.entries()].map(([key, subset]) => {
      const keyValues = JSON.parse(key) as string[];
      const row: Record<string, Cell> = {};
      groupCols.forEach((c, i) => (row[c] = keyValues[i]));
      return { ...row, ...evalMetrics(subset) };
    });
    const columns = [...groupCols, ...metricCols];
    // Participación sobre el total cuando la primera métrica es aditiva.
    const first = metrics[0];
    if (first.aggregate === 'count' || first.aggregate === 'sum') {
      const total = out.reduce((acc, r) => acc + (typeof r[first.column] === 'number' ? (r[first.column] as number) : 0), 0);
      if (total > 0) {
        for (const r of out) {
          const v = r[first.column];
          r['% del total'] = typeof v === 'number' ? round((v / total) * 100) : 'sin dato';
        }
        columns.push('% del total');
      }
    }
    table = { name: spec.title, columns, rows: out, kind: 'grouped' };
  }

  for (const [field, skipped] of skippedNotes) {
    notes.push(`"${spec.title}": ${skipped} fila(s) sin valor numérico en "${field}" quedaron fuera del cálculo.`);
  }

  // Orden y ranking. "by" puede ser una columna, un campo o el nombre de la agregación ("count", "sum").
  const findSortColumn = (by: string): string | undefined => {
    const b = by.toLowerCase();
    return (
      table.columns.find((c) => c.toLowerCase() === b) ??
      metrics.find((m) => m.aggregate === b || m.field?.toLowerCase() === b)?.column ??
      table.columns.find((c) => c.toLowerCase().includes(b))
    );
  };
  const sortCol = spec.sort
    ? findSortColumn(spec.sort.by) ?? (table.kind === 'grouped' ? metricCols[0] : undefined)
    : table.kind === 'grouped' && !groupBy.some((g) => g.bucket)
      ? metricCols[0]
      : undefined;
  if (sortCol && table.rows.length > 1) {
    const dir = spec.sort?.direction === 'asc' ? 1 : -1;
    table.rows.sort((a, b) => {
      const c = compare(a[sortCol], b[sortCol]) ?? 0;
      return c * dir;
    });
  } else if (table.kind !== 'kpi' && groupBy.some((g) => g.bucket)) {
    table.rows.sort((a, b) => String(a[groupCols[0]]).localeCompare(String(b[groupCols[0]])));
  }
  const cap = Math.min(spec.limit ?? MAX_GROUPS, MAX_GROUPS);
  if (table.rows.length > cap) {
    if (!spec.limit) notes.push(`"${spec.title}": se muestran ${cap} de ${table.rows.length} grupos.`);
    table.rows = table.rows.slice(0, cap);
  }
  table.sourceSteps = sourceSteps;
  table.rowsUsed = filtered.length;
  return table;
}

function detailTable(data: StepData[]): ResultTable | null {
  const rows = data.flatMap((d) => d.rows.map((r) => ({ r, label: d.label })));
  if (!rows.length) return null;
  const order: string[] = [];
  const seen = new Set<string>();
  const push = (k: string) => {
    if (!seen.has(k)) {
      seen.add(k);
      order.push(k);
    }
  };
  // Primero los campos del diccionario, después el resto en el orden en que llegan.
  for (const d of data) for (const f of d.fields) if (rows.some(({ r }) => f.name in r)) push(f.name);
  for (const { r } of rows) for (const [k, v] of Object.entries(r)) if (v === null || typeof v !== 'object') push(k);
  const multi = data.length > 1;
  const columns = [...(multi ? [STEP_FIELD] : []), ...order.slice(0, MAX_DETAIL_COLUMNS)];
  const out = rows.slice(0, MAX_DETAIL_ROWS).map(({ r, label }) => {
    const row: Record<string, Cell> = {};
    for (const c of columns) {
      const v = c === STEP_FIELD ? label : r[c];
      row[c] = typeof v === 'number' ? v : v === undefined || v === null ? '' : String(v);
    }
    return row;
  });
  return {
    name: 'Detalle de registros',
    columns,
    rows: out,
    kind: 'detail',
    sourceSteps: data.map((d) => d.stepId),
    rowsUsed: rows.length,
  };
}

export function normalizeExecution(input: {
  question: string;
  steps: StepOutput[];
  calculations?: CalculationSpec[];
}): NormalizedResult {
  const notes: string[] = [];
  const sourceFailures: Array<{ stepId: string; message: string }> = [];
  const sources: SourceTrace[] = [];
  const data: StepData[] = [];
  let demo = false;
  const usedLabels = new Set<string>();

  for (const step of input.steps) {
    if (step.ignoredArguments?.length) {
      notes.push(
        `${step.operationName} no admite ${step.ignoredArguments.map((a) => `"${a}"`).join(', ')}; ese filtro no se aplicó en la fuente.`,
      );
    }
    if (step.failed) {
      sourceFailures.push({ stepId: step.stepId, message: step.failed });
      notes.push(`No se pudieron obtener datos de ${step.operationName}: ${step.failed}`);
      continue;
    }
    if (isPlainObject(step.payload) && step.payload.demo === true) demo = true;
    const rows = extractRows(step.payload);
    let label = step.label?.trim() || step.operationName;
    if (usedLabels.has(label)) label = `${label} (${step.stepId})`;
    usedLabels.add(label);
    const total = reportedTotal(step.payload);
    sources.push({
      stepId: step.stepId,
      label,
      operationName: step.operationName,
      rowsReceived: rows.length,
      ...(total !== undefined ? { totalReported: total } : {}),
    });
    if (total !== undefined && total > rows.length) {
      notes.push(
        `${label}: la fuente tiene ${total} registros para esta consulta pero entregó solo los primeros ${rows.length} (la paginación aún no está soportada). Las cifras cubren solo esos ${rows.length} registros, no el total.`,
      );
    }
    data.push({
      stepId: step.stepId,
      label,
      operationName: step.operationName,
      rows,
      fields: parseFieldDefinitions(step.fieldDefinitions),
      callKey: step.operationId ? JSON.stringify([step.operationId, step.arguments ?? {}]) : undefined,
    });
  }

  const tables: ResultTable[] = [];
  const specs = input.calculations ?? [];
  for (const spec of specs) {
    const t = runCalculation(spec, data, notes);
    if (t) tables.push(t);
  }
  if (!tables.length && data.length) {
    // Sin cálculo válido: solo el conteo de registros por fuente, que es un hecho.
    tables.push({
      name: 'Registros recibidos',
      columns: ['fuente', 'registros'],
      rows: data.map((d) => ({ fuente: d.label, registros: d.rows.length })),
      kind: data.length === 1 ? 'kpi' : 'grouped',
      sourceSteps: data.map((d) => d.stepId),
      rowsUsed: data.reduce((a, d) => a + d.rows.length, 0),
    });
  }
  const detail = detailTable(data);
  if (detail) {
    if (detail.rowsUsed && detail.rowsUsed > MAX_DETAIL_ROWS) {
      notes.push(`El detalle muestra ${MAX_DETAIL_ROWS} de ${detail.rowsUsed} registros.`);
    }
    tables.push(detail);
  }

  if (demo) {
    notes.push('Los datos proceden de fuentes de demostración, no de sistemas reales.');
  }
  if (data.length && data.every((d) => !d.rows.length)) {
    notes.push('Las fuentes no devolvieron filas para los parámetros solicitados.');
  }

  return { tables, notes, sourceFailures, sources, demo };
}

/** Lo que ve la IA para redactar: tablas ya calculadas y una muestra corta del detalle. */
export function previewForAi(result: NormalizedResult): unknown {
  return redactObject({
    tables: result.tables.map((t) => ({
      name: t.name,
      kind: t.kind,
      columns: t.columns,
      rowsUsed: t.rowsUsed,
      rows: t.rows.slice(0, t.kind === 'detail' ? 8 : 60),
      ...(t.kind === 'detail' && t.rows.length > 8 ? { omittedRows: t.rows.length - 8 } : {}),
    })),
    sources: result.sources,
    notes: result.notes,
    sourceFailures: result.sourceFailures,
    demo: result.demo,
  });
}
