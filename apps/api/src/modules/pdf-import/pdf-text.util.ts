import { PDFParse } from 'pdf-parse';

const MAX_CHARS = 80_000;

const AUTH_PATH_RE =
  /\/(auth|login|token|oauth|signin|sign-in|session|authenticate|jwt)(\/|$)/i;

const METHOD_PATH_RE =
  /(?:\[)?\b(GET|POST|PUT|PATCH|DELETE)\b(?:\])?\s+(\/[A-Za-z0-9_\-./:{}]+)/gi;

export async function extractPdfText(buffer: Buffer): Promise<{ text: string; pages: number }> {
  const parser = new PDFParse({ data: buffer });
  try {
    const parsed = await parser.getText();
    const text = String(parsed?.text ?? '').replace(/\u0000/g, '').trim();
    const pages = Number(parsed?.total ?? 0) || 0;
    return {
      text: text.slice(0, MAX_CHARS),
      pages,
    };
  } finally {
    await parser.destroy().catch(() => undefined);
  }
}

export function looksLikeAuthEndpoint(method: string, path: string, name = ''): boolean {
  const hay = `${method} ${path} ${name}`.toLowerCase();
  if (AUTH_PATH_RE.test(path)) return true;
  if (/\b(login|auth|token|oauth|signin|jwt|authenticate)\b/.test(hay)) return true;
  if (method !== 'GET' && /password|client_secret|api[_-]?key|refresh/.test(hay)) return true;
  return false;
}

export function sortOperationsAuthFirst<
  T extends { kind?: string; path: string; httpMethod: string; name?: string },
>(operations: T[]): T[] {
  return [...operations].sort((a, b) => {
    const aAuth = a.kind === 'auth' || looksLikeAuthEndpoint(a.httpMethod, a.path, a.name);
    const bAuth = b.kind === 'auth' || looksLikeAuthEndpoint(b.httpMethod, b.path, b.name);
    if (aAuth === bAuth) return 0;
    return aAuth ? -1 : 1;
  });
}

/** Normaliza /api/sedes/:id → /api/sedes/{id} para el contrato interno. */
export function normalizePathTemplate(path: string): string {
  return path
    .replace(/\/:([A-Za-z_][A-Za-z0-9_]*)/g, '/{$1}')
    .replace(/[.,;]+$/, '');
}

function extractPathParams(path: string) {
  return [...path.matchAll(/\{([a-zA-Z_][a-zA-Z0-9_]*)\}/g)].map((m) => ({
    name: m[1],
    type: 'string' as const,
    required: true,
    example: '',
    in: 'path' as const,
  }));
}

function snippetAround(text: string, needle: string, radius = 500): string {
  const idx = text.toLowerCase().indexOf(needle.toLowerCase());
  if (idx < 0) return '';
  return text.slice(Math.max(0, idx - 80), Math.min(text.length, idx + radius));
}

function extractContext(snippet: string, fallback: string): string {
  const match = snippet.match(/Contexto\s+([\s\S]{20,400}?)(?:\nTipo de consulta|\nParámetros|\nCómo responde|$)/i);
  if (match?.[1]) return match[1].replace(/\s+/g, ' ').trim().slice(0, 500);
  return fallback;
}

function extractResponseType(snippet: string, isAuth: boolean): string {
  if (/application\/json/i.test(snippet) || /"success"\s*:/.test(snippet)) {
    return isAuth ? 'application/json (token)' : 'application/json';
  }
  return isAuth ? 'application/json (token)' : 'application/json';
}

export function heuristicPdfPreview(text: string, filename: string) {
  const baseUrlMatch = text.match(/https?:\/\/[^\s)\]}'"]+/i);
  const baseUrl = baseUrlMatch?.[0]?.replace(/[.,;]+$/, '') ?? undefined;

  let authMethod: 'NONE' | 'API_KEY' | 'BEARER' | 'BASIC' = 'NONE';
  let authNotes = '';
  if (/bearer|authorization:\s*bearer/i.test(text)) {
    authMethod = 'BEARER';
    authNotes = 'El documento menciona autenticación Bearer.';
  } else if (/api[_ -]?key|x-api-key/i.test(text)) {
    authMethod = 'API_KEY';
    authNotes = 'El documento menciona API key.';
  } else if (/basic auth|usuario.+contraseña|username.+password/i.test(text)) {
    authMethod = 'BASIC';
    authNotes = 'El documento menciona autenticación básica.';
  }

  const credentialsFromDocument = Boolean(
    text.match(/(?:api[_ -]?key|bearer|token|password|secret)\s*[:=]\s*['"]?[A-Za-z0-9_\-.]{8,}/i),
  );

  const seen = new Set<string>();
  const operations: Array<{
    selected: boolean;
    kind: 'auth' | 'data';
    name: string;
    httpMethod: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    path: string;
    description: string;
    purpose: string;
    functionalDescription: string;
    parameters: Array<{
      name: string;
      type: 'string' | 'number' | 'boolean' | 'date';
      required: boolean;
      example: string;
      in: 'query' | 'path' | 'body' | 'header';
    }>;
    responseType: string;
    fieldDefinitions: Record<string, string>;
    restrictions: string;
    authorizedRoles: string[];
    permissionsNotes: string;
    credentialsFromDocument: boolean;
    credentials: {
      apiKey: string;
      bearerToken: string;
      username: string;
      password: string;
    };
  }> = [];

  // Preferir índice numerado: "2. [POST] /api/auth/login — Autenticación"
  const indexRe =
    /^\s*\d+\.\s*\[(GET|POST|PUT|PATCH|DELETE)\]\s+(\/[A-Za-z0-9_\-./:{}]+)\s*(?:—|-)?\s*(.*)$/gim;
  let indexMatch: RegExpExecArray | null;
  while ((indexMatch = indexRe.exec(text)) && operations.length < 40) {
    pushOperation(
      indexMatch[1].toUpperCase() as 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
      indexMatch[2],
      indexMatch[3]?.trim() || '',
    );
  }

  // Respaldo: cualquier [METHOD] /path o METHOD /path en el documento
  if (operations.length < 2) {
    let match: RegExpExecArray | null;
    METHOD_PATH_RE.lastIndex = 0;
    while ((match = METHOD_PATH_RE.exec(text)) && operations.length < 40) {
      pushOperation(
        match[1].toUpperCase() as 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
        match[2],
        '',
      );
    }
  }

  function pushOperation(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    rawPath: string,
    label: string,
  ) {
    const path = normalizePathTemplate(rawPath);
    const key = `${method} ${path}`;
    if (seen.has(key)) return;
    seen.add(key);

    const isAuth = looksLikeAuthEndpoint(method, path, label);
    // /api/auth/me es perfil, no login: trátarlo como data salvo que sea login/token
    const kind: 'auth' | 'data' =
      isAuth && /login|token|oauth|signin|authenticate/i.test(path) ? 'auth' : isAuth && method !== 'GET' ? 'auth' : 'data';
    const authKind = kind === 'auth';

    const snippet = snippetAround(text, rawPath) || snippetAround(text, path);
    const context = extractContext(
      snippet,
      authKind
        ? `Endpoint de autenticación ${method} ${path}.`
        : label
          ? `${label}: operación ${method} ${path}.`
          : `Operación ${method} ${path} documentada en el PDF.`,
    );

    const pathParams = extractPathParams(path);
    const bodyParams =
      authKind && method !== 'GET'
        ? [
            {
              name: /email/i.test(snippet) ? 'email' : 'username',
              type: 'string' as const,
              required: true,
              example: '',
              in: 'body' as const,
            },
            {
              name: 'password',
              type: 'string' as const,
              required: true,
              example: '',
              in: 'body' as const,
            },
          ]
        : [];

    operations.push({
      selected: authKind || method === 'GET',
      kind: authKind ? 'auth' : 'data',
      name: authKind
        ? `Autenticación ${path}`
        : label
          ? `${label} (${method} ${path})`.slice(0, 120)
          : `${method} ${path}`,
      httpMethod: method,
      path,
      description: `Detectado desde ${filename}`,
      purpose: authKind
        ? `Obtener credenciales/token vía ${path}`
        : label
          ? label.slice(0, 500)
          : `Consultar ${path}`,
      functionalDescription: context.length >= 10 ? context : `${context} Revisar antes de habilitar.`,
      parameters: authKind ? [...pathParams, ...bodyParams] : pathParams,
      responseType: extractResponseType(snippet, authKind),
      fieldDefinitions: {},
      restrictions: authKind
        ? 'Endpoint de autenticación: guarda credenciales de forma segura.'
        : method === 'GET'
          ? 'Solo lectura (recomendado en V1).'
          : 'En V1 solo se habilitan operaciones GET de datos.',
      authorizedRoles: ['OWNER', 'ADMIN', 'ANALYST'],
      permissionsNotes: authNotes || 'Revisar autenticación requerida en el documento.',
      credentialsFromDocument: authKind ? credentialsFromDocument : false,
      credentials: { apiKey: '', bearerToken: '', username: '', password: '' },
    });
  }

  if (!operations.length) {
    operations.push({
      selected: true,
      kind: 'data',
      name: 'Consulta principal',
      httpMethod: 'GET',
      path: '/api',
      description: 'No se detectaron rutas explícitas; completa path y contexto a mano.',
      purpose: 'Consultar datos del sistema documentado',
      functionalDescription:
        'El PDF no contenía rutas HTTP claras. Ajusta path, parámetros y descripción funcional antes de cargar.',
      parameters: [
        { name: 'from', type: 'date', required: true, example: '2026-01-01', in: 'query' },
        { name: 'to', type: 'date', required: true, example: '2026-01-31', in: 'query' },
      ],
      responseType: 'application/json',
      fieldDefinitions: {},
      restrictions: 'Requiere revisión manual del administrador.',
      authorizedRoles: ['OWNER', 'ADMIN', 'ANALYST'],
      permissionsNotes: authNotes || 'Confirmar autenticación con el proveedor de la API.',
      credentialsFromDocument: false,
      credentials: { apiKey: '', bearerToken: '', username: '', password: '' },
    });
  }

  if (operations.some((op) => op.kind === 'auth') && authMethod === 'NONE') {
    authMethod = 'BEARER';
    authNotes = authNotes || 'Se detectó un endpoint de autenticación; se asume token Bearer.';
  }

  return {
    version: 1 as const,
    suggestedIntegration: {
      name: filename.replace(/\.pdf$/i, '').slice(0, 120) || undefined,
      baseUrl,
      authMethod,
      authNotes,
    },
    operations: sortOperationsAuthFirst(operations),
    notes: [
      `Previsualización heurística: ${operations.length} endpoint(s) detectado(s). Revisa cada carta antes de cargar.`,
      'El endpoint de autenticación aparece primero cuando se detecta.',
      'Solo las operaciones GET de datos seleccionadas podrán habilitarse en V1.',
    ],
  };
}
