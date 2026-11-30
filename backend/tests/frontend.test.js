'use strict';

// Sitio único: `frontend/www/` es la raíz que se copia tal cual al servidor.
// El portal y los recursos compartidos (config.js, api.js, auth.js, ui.js,
// styles.css, catalog-admin.js, record-detail.js) viven en esa raíz; cada área
// conserva solo su index.html y su app.js. No requiere base de datos.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', 'frontend', 'www');

const AREAS = [
  'secretaria',
  'administracion',
  'desarrollo-urb-rural',
  'desarrollo-humano',
  'seguridad-ciudadana',
  'alcaldia',
  'gestion-ti',
];

function files(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...files(full));
    else out.push(full);
  }
  return out;
}

// Solo los archivos de ese nivel: el portal vive junto a las subcarpetas de área.
function filesShallow(dir) {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(dir, entry.name));
}

const SHARED = ['config.js', 'api.js', 'auth.js', 'ui.js', 'styles.css', 'catalog-admin.js', 'record-detail.js', 'login.js'];

test('existen los 8 frontends con su estructura mínima', () => {
  // El portal (login único) y los recursos compartidos viven en la raíz.
  for (const file of ['index.html', 'login.html', 'app.js', ...SHARED]) {
    assert.ok(fs.existsSync(path.join(ROOT, file)), `falta frontend/www/${file}`);
  }
  for (const area of AREAS) {
    const dir = path.join(ROOT, area);
    assert.ok(fs.statSync(dir).isDirectory(), `falta frontend/www/${area}`);
    // Cada área conserva solo su entrada y su lógica; el resto se comparte.
    const filesArea = fs.readdirSync(dir);
    assert.deepEqual(filesArea.sort(), ['app.js', 'index.html'], `${area} debe contener solo index.html y app.js`);
    assert.ok(!fs.existsSync(path.join(dir, 'login.html')), `frontend/www/${area} no debe tener login propio`);
  }
});

test('ningún frontend depende de la página de otra área', () => {
  const sitios = [
    { nombre: 'portal', lista: filesShallow(ROOT) },
    ...AREAS.map((area) => ({ nombre: area, lista: files(path.join(ROOT, area)) })),
  ];
  for (const sitio of sitios) {
    for (const file of sitio.lista) {
      const content = fs.readFileSync(file, 'utf8');
      for (const otro of AREAS) {
        assert.ok(
          !content.includes(`../${otro}/`),
          `${sitio.nombre}/${path.basename(file)} referencia al frontend ${otro}`,
        );
      }
      // Solo archivos locales o recursos compartidos de la raíz (../nombre).
      const refs = [...content.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]);
      for (const ref of refs) {
        if (/^(https?:|#|data:)/.test(ref)) continue;
        const shared = ref.startsWith('../') && SHARED.includes(ref.slice(3));
        assert.ok(
          !ref.includes('/') || shared,
          `${sitio.nombre}/${path.basename(file)} carga ${ref}`,
        );
      }
    }
  }
});

test('los JS de frontends tienen llaves balanceadas (sin errores de sintaxis gruesos)', () => {
  for (const file of files(ROOT)) {
    if (!file.endsWith('.js')) continue;
    const content = fs.readFileSync(file, 'utf8');
    const stripped = content
      .replace(/'(?:[^'\\]|\\.)*'/g, "''")
      .replace(/"(?:[^"\\]|\\.)*"/g, '""')
      .replace(/`(?:[^`\\]|\\.)*`/g, '``')
      .replace(/\/\/[^\n]*/g, '')
      .replace(/\/\*[\s\S]*?\*\//g, '');
    const opens = (stripped.match(/{/g) || []).length;
    const closes = (stripped.match(/}/g) || []).length;
    assert.equal(opens, closes, `${path.relative(ROOT, file)}: llaves desbalanceadas`);
  }
});

test('la lógica no fija dominios de laboratorio; solo config.js los menciona', () => {
  for (const file of files(ROOT)) {
    if (path.basename(file) === 'config.js') continue;
    const content = fs.readFileSync(file, 'utf8');
    assert.ok(
      !content.includes('municipalidad.test'),
      `${path.relative(ROOT, file)} fija un dominio de laboratorio`,
    );
  }
  // La configuración compartida define la API y el portal principal.
  const config = fs.readFileSync(path.join(ROOT, 'config.js'), 'utf8');
  assert.ok(config.includes('MUNICIPAL_API_BASE'), 'config.js no define la URL del API');
  assert.ok(config.includes('MUNICIPAL_PRINCIPAL_URL'), 'config.js no define el portal principal');
  const portalApp = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
  assert.ok(portalApp.includes('AREA_PATHS'), 'portal/app.js no define las rutas por área');
  for (const area of AREAS) {
    const index = fs.readFileSync(path.join(ROOT, area, 'index.html'), 'utf8');
    for (const file of ['config.js', 'api.js', 'auth.js', 'ui.js', 'styles.css']) {
      assert.ok(index.includes(`../${file}`), `${area}/index.html no carga el recurso compartido ${file}`);
    }
    const app = fs.readFileSync(path.join(ROOT, area, 'app.js'), 'utf8');
    assert.ok(app.includes('guardArea'), `${area}/app.js no usa la guardia de sesión del portal`);
  }
  // Detalle del expediente (ficha, anexos, historial) en las áreas operativas y Alcaldía.
  for (const area of ['desarrollo-urb-rural', 'desarrollo-humano', 'administracion', 'alcaldia']) {
    const index = fs.readFileSync(path.join(ROOT, area, 'index.html'), 'utf8');
    assert.ok(index.includes('../record-detail.js'), `${area}/index.html no carga el detalle compartido`);
  }
});
