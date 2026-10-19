# 002 — Solo operaciones GET ejecutables en V1

ZERQALIA consulta, no muta. Solo se habilitan y ejecutan operaciones HTTP GET. POST/PUT/PATCH/DELETE pueden importarse desde OpenAPI, pero permanecen inhabilitadas. Eso también hace seguros los reintentos del worker.
