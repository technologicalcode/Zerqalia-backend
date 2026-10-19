export interface CatalogOperation {
  id: string;
  name: string;
  description: string;
  path: string;
  method: string;
  purpose: string;
  functionalDescription: string;
  argumentSchema: Record<string, unknown>;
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
