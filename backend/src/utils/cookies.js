'use strict';

const SESSION_COOKIE = 'municipal_session';

/** Lee las cookies de la solicitud sin dependencias externas. */
function parseCookies(req) {
  const header = req.headers.cookie;
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    const name = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (!name || out[name] !== undefined) continue;
    try {
      out[name] = decodeURIComponent(value);
    } catch {
      out[name] = value;
    }
  }
  return out;
}

function sessionCookieAttributes({ secure, domain, maxAgeSeconds }) {
  const parts = [`${SESSION_COOKIE}=`, 'Path=/', 'HttpOnly', 'SameSite=Lax'];
  // El valor se antepone al serializar; aquí solo los atributos.
  if (secure) parts.push('Secure');
  if (domain) parts.push(`Domain=${domain}`);
  if (Number.isInteger(maxAgeSeconds)) parts.push(`Max-Age=${maxAgeSeconds}`);
  return parts;
}

/** Serializa la cookie de sesión con el token. */
function serializeSessionCookie(token, { secure, domain, maxAgeSeconds }) {
  const attrs = sessionCookieAttributes({ secure, domain, maxAgeSeconds });
  attrs[0] = `${SESSION_COOKIE}=${encodeURIComponent(token)}`;
  return attrs.join('; ');
}

function clearSessionCookie({ secure, domain }) {
  const attrs = sessionCookieAttributes({ secure, domain, maxAgeSeconds: 0 });
  attrs[0] = `${SESSION_COOKIE}=`;
  // Max-Age=0 más una fecha pasada para clientes antiguos.
  return `${attrs.join('; ')}; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
}

module.exports = { SESSION_COOKIE, parseCookies, serializeSessionCookie, clearSessionCookie };
