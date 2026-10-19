import { z } from 'zod';

export const PdfImportParamSchema = z.object({
  name: z.string().min(1).max(80),
  type: z.enum(['string', 'number', 'boolean', 'date']).default('string'),
  required: z.boolean().default(false),
  example: z.string().max(200).optional().default(''),
  in: z.enum(['query', 'path', 'body', 'header']).default('query'),
});

export const PdfImportCredentialsSchema = z.object({
  apiKey: z.string().max(500).optional().default(''),
  bearerToken: z.string().max(2000).optional().default(''),
  username: z.string().max(200).optional().default(''),
  password: z.string().max(500).optional().default(''),
});

export const PdfImportOperationSchema = z.object({
  selected: z.boolean().default(true),
  kind: z.enum(['auth', 'data']).default('data'),
  name: z.string().min(2).max(120),
  httpMethod: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']).default('GET'),
  path: z.string().min(1).max(500),
  description: z.string().max(2000).default(''),
  purpose: z.string().min(5).max(500),
  functionalDescription: z.string().min(10).max(4000),
  parameters: z.array(PdfImportParamSchema).max(40).default([]),
  responseType: z.string().min(1).max(200).default('application/json'),
  fieldDefinitions: z.record(z.string()).default({}),
  restrictions: z.string().max(2000).default(''),
  authorizedRoles: z.array(z.string()).default(['OWNER', 'ADMIN', 'ANALYST']),
  permissionsNotes: z.string().max(2000).default(''),
  /** True si el PDF ya traía valores de credencial (no pedir al usuario). */
  credentialsFromDocument: z.boolean().default(false),
  /** Credenciales rellenadas en la UI o extraídas del PDF (solo en endpoints auth). */
  credentials: PdfImportCredentialsSchema.default({}),
});

export const PdfImportPreviewSchema = z.object({
  version: z.literal(1),
  suggestedIntegration: z.object({
    name: z.string().max(120).optional(),
    baseUrl: z.string().max(500).optional(),
    authMethod: z.enum(['NONE', 'API_KEY', 'BEARER', 'BASIC']).default('NONE'),
    authNotes: z.string().max(2000).default(''),
  }),
  operations: z.array(PdfImportOperationSchema).min(1).max(40),
  notes: z.array(z.string()).default([]),
});

export type PdfImportPreview = z.infer<typeof PdfImportPreviewSchema>;
export type PdfImportOperation = z.infer<typeof PdfImportOperationSchema>;
export type PdfImportCredentials = z.infer<typeof PdfImportCredentialsSchema>;
