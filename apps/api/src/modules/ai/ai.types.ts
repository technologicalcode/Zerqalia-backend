export interface CatalogOperation {
  id: string;
  name: string;
  description: string;
  path: string;
  method: string;
  purpose: string;
  functionalDescription: string;
  argumentSchema: Record<string, unknown>;
  /** Significado y rol (fecha/medida/dimensión) de los campos que devuelve esta operación. */
  fieldDefinitions: Record<string, unknown>;
  /** Campos vistos en la última respuesta real del endpoint (solo nombres). */
  observedFields?: string[];
  /** Filas de ejemplo guardadas al aprobar el contexto. */
  examples: Record<string, unknown>;
  integrationName: string;
}

export interface ConversationTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface PlanRequest {
  question: string;
  operations: CatalogOperation[];
  history?: ConversationTurn[];
  /** Fecha actual para resolver expresiones relativas ("este mes", "ayer"). */
  today?: { date: string; weekday: string; timeZone: string };
}

export interface ExplainRequest {
  question: string;
  normalized: unknown;
  history?: ConversationTurn[];
}

export interface AIProvider {
  readonly name: string;
  readonly usedName?: string;
  plan(input: PlanRequest): Promise<unknown>;
  explain(input: ExplainRequest): Promise<unknown>;
}
