import { Atencion } from '../demo/demo-data';
import { redactObject } from '../../common/redaction';

export interface ResultTable {
  name: string;
  columns: string[];
  rows: Array<Record<string, string | number>>;
}

export interface NormalizedResult {
  tables: ResultTable[];
  notes: string[];
  sourceFailures: Array<{ stepId: string; message: string }>;
  demo: boolean;
}

function extractRows(payload: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(payload)) return payload as Array<Record<string, unknown>>;
  if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    if (Array.isArray(obj.items)) return obj.items as Array<Record<string, unknown>>;
    if (Array.isArray(obj.data)) return obj.data as Array<Record<string, unknown>>;
    if (Array.isArray(obj.atenciones)) return obj.atenciones as Array<Record<string, unknown>>;
  }
  return [];
}

export function normalizeExecution(input: {
  question: string;
  steps: Array<{ stepId: string; operationName: string; payload?: unknown; failed?: string }>;
}): NormalizedResult {
  const notes: string[] = [];
  const sourceFailures: Array<{ stepId: string; message: string }> = [];
  const all: Atencion[] = [];
  let demo = false;

  for (const step of input.steps) {
    if (step.failed) {
      sourceFailures.push({ stepId: step.stepId, message: step.failed });
      notes.push(`No se pudieron obtener datos de ${step.operationName}: ${step.failed}`);
      continue;
    }
    const rows = extractRows(step.payload);
    if ((step.payload as { demo?: boolean } | null)?.demo) demo = true;
    for (const row of rows) {
      if (typeof row.fecha === 'string') {
        all.push({
          id: String(row.id ?? ''),
          fecha: String(row.fecha),
          especialidad: String(row.especialidad ?? ''),
          medico: String(row.medico ?? ''),
          estado: (row.estado as Atencion['estado']) ?? 'programada',
          duracionMinutos: Number(row.duracionMinutos ?? 0),
          fuente: (row.fuente as Atencion['fuente']) ?? 'norte',
        });
      }
    }
  }

  const byFuente = countBy(all, (r) => r.fuente);
  const byEspecialidad = countBy(all, (r) => r.especialidad);
  const months = countBy(all, (r) => r.fecha.slice(0, 7));

  const comparison: ResultTable = {
    name: 'Comparación de atenciones',
    columns: ['dimension', 'valor', 'cantidad'],
    rows: [
      ...Object.entries(months).map(([valor, cantidad]) => ({
        dimension: 'mes',
        valor,
        cantidad,
      })),
      ...Object.entries(byFuente).map(([valor, cantidad]) => ({
        dimension: 'fuente',
        valor,
        cantidad,
      })),
      ...Object.entries(byEspecialidad).map(([valor, cantidad]) => ({
        dimension: 'especialidad',
        valor,
        cantidad,
      })),
    ],
  };

  const detail: ResultTable = {
    name: 'Atenciones consultadas',
    columns: ['id', 'fecha', 'especialidad', 'medico', 'estado', 'fuente'],
    rows: all.map((r) => ({
      id: r.id,
      fecha: r.fecha,
      especialidad: r.especialidad,
      medico: r.medico,
      estado: r.estado,
      fuente: r.fuente,
    })),
  };

  if (demo) {
    notes.push('Los datos proceden de fuentes de demostración, no de sistemas clínicos reales.');
  }
  if (!all.length && !sourceFailures.length) {
    notes.push('Las fuentes no devolvieron filas para los parámetros solicitados.');
  }

  return {
    tables: [comparison, detail],
    notes,
    sourceFailures,
    demo,
  };
}

function countBy<T>(rows: T[], key: (row: T) => string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const row of rows) {
    const k = key(row) || 'sin dato';
    out[k] = (out[k] ?? 0) + 1;
  }
  return out;
}

export function previewForAi(result: NormalizedResult): unknown {
  return redactObject({
    tables: result.tables.map((t) => ({
      name: t.name,
      columns: t.columns,
      rows: t.rows.slice(0, 40),
    })),
    notes: result.notes,
    sourceFailures: result.sourceFailures,
    demo: result.demo,
  });
}
