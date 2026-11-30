'use strict';

const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const config = require('./config');
const routes = require('./routes');
const { loadAuth } = require('./middlewares/auth');
const { originCheck, csrfProtection } = require('./middlewares/csrf');
const { notFoundHandler, errorHandler } = require('./middlewares/errorHandler');
const { requestLogger } = require('./middlewares/requestLogger');

function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);

  // Registro de accesos de todas las peticiones (método, ruta, estado, duración, IP).
  app.use(requestLogger);

  // Sin HSTS: la red local opera solo en HTTP (mediomundo.local). Emitir
  // Strict-Transport-Security haría que los navegadores reescribieran todo a
  // https por su cuenta. El resto de cabeceras de helmet se conserva.
  app.use(helmet({ hsts: false }));

  // CORS explícito: solo los orígenes configurados. Un origen no listado no recibe
  // cabeceras CORS (el navegador bloquea la lectura de la respuesta).
  const allowed = new Set(config.corsOrigins);
  app.use(
    cors({
      origin: (origin, callback) => callback(null, !origin || allowed.has(origin)),
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
      allowedHeaders: ['Content-Type', 'X-CSRF-Token'],
      maxAge: 600,
    }),
  );

  app.use(express.json({ limit: '100kb' }));

  // La autorización nunca depende del subdominio: solo de la sesión y los permisos.
  // originCheck rechaza estados cambiantes desde orígenes no configurados (incluido /auth/login).
  app.use(originCheck);
  app.use(loadAuth);
  app.use(csrfProtection);

  app.use('/api', routes);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

module.exports = { createApp };
