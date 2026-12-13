import type { NormalizedResult, ResultTable } from '../execution/result-normalizer';

/**
 * Filas por tabla que el historial devuelve. El chat muestra 12; el resto del
 * resultado sigue en la ejecución (Excel/PDF lo leen de ahí), así que reabrir
 * una conversación larga no reenvía cientos de filas por mensaje.
 */
export const HISTORY_TABLE_ROWS = 25;

export interface HistoryTable {
  name: string;
  columns: string[];
  rows: ResultTable['rows'];
  kind?: ResultTable['kind'];
  /** Filas que tenía la tabla antes de recortarla para el historial. */
  totalRows: number;
}

export interface HistoryResultSummary {
  tables: HistoryTable[];
  notes: string[];
  sourceFailures: Array<{ stepId: string; message: string }>;
  demo: boolean;
}

export interface HistoryExecution {
  id: string;
  status: string;
  explanation: string | null;
  errorMessage: string | null;
  resultSummary: HistoryResultSummary | null;
}

interface RunRow {
  id: string;
  status: string;
  explanation: string | null;
  errorMessage: string | null;
  resultSummary: unknown;
}

/**
 * Proyección del resultado de una ejecución para el historial del chat: solo
 * lo que la respuesta ya mostraba (tablas, notas, avisos de fuentes, demo).
 * Deja fuera el plan, los pasos con su vista previa cruda y la traza de fuentes.
 */
export function toHistoryExecution(run: RunRow): HistoryExecution {
  const summary = run.resultSummary as Partial<NormalizedResult> | null | undefined;
  return {
    id: run.id,
    status: run.status,
    explanation: run.explanation,
    errorMessage: run.errorMessage,
    resultSummary: summary
      ? {
          tables: (summary.tables ?? []).map((table) => ({
            name: table.name,
            columns: table.columns,
            rows: (table.rows ?? []).slice(0, HISTORY_TABLE_ROWS),
            kind: table.kind,
            totalRows: table.rows?.length ?? 0,
          })),
          notes: summary.notes ?? [],
          sourceFailures: (summary.sourceFailures ?? []).map((f) => ({ stepId: f.stepId, message: f.message })),
          demo: Boolean(summary.demo),
        }
      : null,
  };
}
