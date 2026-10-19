import {
  heuristicPdfPreview,
  looksLikeAuthEndpoint,
  normalizePathTemplate,
  sortOperationsAuthFirst,
} from './pdf-text.util';

describe('heuristicPdfPreview', () => {
  it('detecta rutas GET y autenticación Bearer', () => {
    const text = `
      API Documentación
      Base: https://api.cliente.com/v1
      Authorization: Bearer <token>
      GET /ventas
      GET /pedidos/{sedeId}
      POST /ventas (no prioritario)
    `;
    const preview = heuristicPdfPreview(text, 'api-ventas.pdf');
    expect(preview.suggestedIntegration.baseUrl).toContain('https://api.cliente.com');
    expect(preview.suggestedIntegration.authMethod).toBe('BEARER');
    expect(preview.operations.some((op) => op.path === '/ventas' && op.httpMethod === 'GET')).toBe(true);
    const pedidos = preview.operations.find((op) => op.path.includes('sedeId'));
    expect(pedidos?.parameters.some((p) => p.name === 'sedeId' && p.in === 'path')).toBe(true);
    expect(pedidos?.responseType).toBeTruthy();
  });

  it('lee índice estilo [GET] /ruta y pone auth primero', () => {
    const text = `
      Base URL: http://localhost:3000
      Autenticación: Bearer vía POST /api/auth/login.
      Total de endpoints documentados: 4
      Índice
      1. [GET] /health — Salud del servicio
      2. [POST] /api/auth/login — Autenticación
      3. [GET] /api/sedes — Sedes
      4. [GET] /api/sedes/:id — Sedes
    `;
    const preview = heuristicPdfPreview(text, 'API-Clinica.pdf');
    expect(preview.suggestedIntegration.baseUrl).toContain('localhost');
    expect(preview.operations.length).toBe(4);
    expect(preview.operations[0].kind).toBe('auth');
    expect(preview.operations[0].path).toBe('/api/auth/login');
    expect(preview.operations.some((op) => op.path === '/api/sedes/{id}')).toBe(true);
    expect(preview.operations.some((op) => op.path === '/health')).toBe(true);
  });
});

describe('looksLikeAuthEndpoint / sortOperationsAuthFirst / normalizePathTemplate', () => {
  it('reconoce login/token', () => {
    expect(looksLikeAuthEndpoint('POST', '/auth/token')).toBe(true);
    expect(looksLikeAuthEndpoint('GET', '/ventas')).toBe(false);
  });

  it('ordena auth primero', () => {
    const sorted = sortOperationsAuthFirst([
      { kind: 'data', httpMethod: 'GET', path: '/a', name: 'A' },
      { kind: 'auth', httpMethod: 'POST', path: '/login', name: 'Login' },
    ]);
    expect(sorted[0].path).toBe('/login');
  });

  it('normaliza :id a {id}', () => {
    expect(normalizePathTemplate('/api/sedes/:id')).toBe('/api/sedes/{id}');
  });
});
