# 004 — Proveedores de IA intercambiables

ZERQALIA no se fija a un único modelo. El orquestador habla con `AIProvider`; detrás hay clientes OpenAI-compatibles.

Orden (igual que BBS): el valor de `IA_PROVIDER` / `AI_PROVIDER` va primero; si falla o no hay clave, se prueba el siguiente configurado: OpenAI → Groq → DeepSeek (o el orden que corresponda al preferido).

Si no hay ninguna API key, el proceso arranca con el proveedor `mock` para poder probar el resto del producto.

Las claves viven solo en `.env` local. No se commitean ni se envían al frontend.
