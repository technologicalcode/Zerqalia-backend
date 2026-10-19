# Plantilla ZERQALIA — Documentación de APIs para carga masiva

Entrega este documento (PDF con texto seleccionable, no escaneo) a la empresa.
ZERQALIA lo lee para crear **una fuente por cada endpoint**.

---

## 1. Cabecera (obligatoria)

```
Nombre del sistema: [ej. API Clínica / ERP Ventas]
Base URL: [ej. https://api.empresa.com o http://localhost:3000]
Auth: [NONE | BEARER | API_KEY | BASIC]
Notas de auth: [ej. Authorization: Bearer <token> vía POST /api/auth/login]
Total de endpoints documentados: [N]
```

## 2. Índice (obligatorio)

Lista numerada con método y ruta. Formato exacto recomendado:

```
1. [GET] /health — Salud del servicio
2. [POST] /api/auth/login — Autenticación
3. [GET] /api/sedes — Sedes
4. [GET] /api/sedes/:id — Detalle de sede
```

Reglas del índice:

- Un renglón = un endpoint.
- Método entre corchetes: `[GET]`, `[POST]`, etc.
- Ruta empezando por `/`.
- Params de path como `:id` o `{id}`.
- Tras `—` un título corto de negocio.

## 3. Ficha por endpoint (obligatoria, una por cada ítem del índice)

Repite este bloque por cada ruta:

```
N. [MÉTODO] /ruta
Auth requerida: [Sí (Bearer JWT) | No | API key | Basic]
Contexto
[2–6 frases: qué trae, para qué sirve en el negocio, de dónde sale.]

Tipo de consulta
[ej. Consulta HTTP GET autenticada. Lee tabla sedes.]

Parámetros
Path params
• id (uuid, obligatorio): Identificador de la sede
Query
• from (date, opcional): Fecha inicio
• to (date, opcional): Fecha fin
Body JSON (solo si aplica)
• email (string, obligatorio)
• password (string, obligatorio)
Headers
• Authorization (string, obligatorio): Bearer <token>

Cómo responde (ejemplo)
{
  "success": true,
  "message": "...",
  "data": { }
}

Tipo de respuesta: application/json
```

## 4. Autenticación (si existe)

El endpoint de login/token debe ir **primero o destacado** en el índice:

```
[POST] /api/auth/login — Autenticación
```

En su ficha indica claramente:

- Body: usuario/email y password (o client_id / client_secret).
- Respuesta: dónde viene el token (`data.token`, etc.).
- **No pongas secretos reales de producción** en el PDF; en ZERQALIA se piden al confirmar.

## 5. Qué evitar

- PDFs solo imagen / escaneados sin OCR.
- Mezclar varias bases URL distintas sin decir cuál es la principal.
- Inventar rutas que no existen.
- Omitir el índice (sin índice la extracción falla o queda incompleta).

## 6. Checklist antes de enviar

- [ ] Base URL visible en la cabecera  
- [ ] Índice con todos los endpoints `[MÉTODO] /ruta`  
- [ ] Una ficha por endpoint con **Contexto** y **Parámetros**  
- [ ] Auth documentada (método + ruta de login si aplica)  
- [ ] Ejemplo JSON de respuesta  
- [ ] Texto copiable (no imagen)

---

### Ejemplo mínimo (2 endpoints)

```
Nombre del sistema: API Demo
Base URL: http://localhost:3000
Auth: BEARER
Notas de auth: Token vía POST /api/auth/login
Total de endpoints documentados: 2

Índice
1. [POST] /api/auth/login — Autenticación
2. [GET] /api/sedes — Sedes

1. [POST] /api/auth/login
Auth requerida: No
Contexto
Autentica con email y contraseña. Devuelve JWT Bearer.
Tipo de consulta
POST con body JSON.
Parámetros
Body JSON
• email (string, obligatorio)
• password (string, obligatorio)
Cómo responde (ejemplo)
{ "success": true, "data": { "token": "<JWT>" } }
Tipo de respuesta: application/json

2. [GET] /api/sedes
Auth requerida: Sí (Bearer JWT)
Contexto
Lista las sedes activas de la clínica.
Tipo de consulta
GET autenticada.
Parámetros
Headers
• Authorization (string, obligatorio): Bearer <token>
Cómo responde (ejemplo)
{ "success": true, "data": [ { "id": "uuid", "nombre": "Norte" } ] }
Tipo de respuesta: application/json
```
