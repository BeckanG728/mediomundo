/* URL base de la API central para este frontend.
   El backend Node escucha en el mismo servidor, en www.mediomundo.local:3000.
   IIS sirve el frontend en :80 y NO reenvía /api (sin URL Rewrite/ARR). */
window.MUNICIPAL_API_BASE = 'http://www.mediomundo.local:3000';

/* Login único del portal principal. Las áreas no tienen login propio. */
window.MUNICIPAL_PRINCIPAL_URL = 'http://www.mediomundo.local';

/* Las rutas de las áreas se definen en app.js: todas viven en este mismo sitio. */
