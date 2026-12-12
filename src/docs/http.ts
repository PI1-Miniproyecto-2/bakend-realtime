import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { messages } from '../sockets/contracts';
import { asyncapi, guide, operations } from './asyncapi';

const openapi = {
  openapi: '3.0.3',
  info: {
    title: 'AulaPro · HTTP de Realtime',
    version: '5.0.0',
    description:
      'Servicio público de diagnóstico. Consulta [Socket.IO y WebRTC](/realtime-docs/) para los eventos.',
  },
  servers: [
    { url: '/', description: 'Origen actual' },
    { url: 'http://localhost:3001', description: 'Local predeterminado' },
    { url: 'https://bakend-realtime.onrender.com', description: 'Producción' },
  ],
  paths: {
    '/health': {
      get: {
        summary: 'Comprobar que el proceso responde',
        description:
          'GET exacto sin parámetros ni autenticación. No prueba Firebase, Firestore, Socket.IO, ICE ni la transmisión multimedia.',
        responses: {
          '200': {
            description: 'Proceso HTTP disponible',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['status'],
                  additionalProperties: false,
                  properties: { status: { type: 'string', enum: ['ok'] } },
                },
                example: { status: 'ok' },
              },
            },
          },
        },
      },
    },
  },
};

function escapeHtml(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}
function json(value: unknown) {
  return '<pre>' + escapeHtml(JSON.stringify(value, null, 2)) + '</pre>';
}
function page(title: string, body: string, head = '') {
  return `<!doctype html><html lang="es"><head><meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)} · AulaPro Realtime</title>${head}
  <style>
    body{margin:auto;max-width:68rem;padding:1rem;font:1.05rem/1.55 system-ui;color:#142844;background:#fff}
    nav,.index{display:flex;gap:.8rem 1.4rem;flex-wrap:wrap}
    a,summary{color:#075597;text-decoration:underline;cursor:pointer}
    :focus-visible,.swagger-ui :focus-visible{outline:3px solid #ba3900!important;outline-offset:3px;box-shadow:0 0 0 3px white}
    article{border-top:2px solid #aac0cd;padding:1rem 0}
    h1,h2,h3,a,dt{overflow-wrap:anywhere}
    pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#edf4fa;padding:1rem;color:#102544}
    dt,summary{font-weight:bold}dd{margin:0 0 .6rem}
    .index a{padding:.4rem;background:#edf4fa}
    .swagger-ui .opblock.opblock-get .opblock-summary-method{background:#075597}
  </style></head><body><a href="#principal">Saltar al contenido principal</a>
  <nav aria-label="Documentación"><a href="/api-docs/">Swagger UI</a><a href="/realtime-docs/">AsyncAPI · Socket.IO</a>
  <a href="/openapi.json">OpenAPI JSON</a><a href="/asyncapi.json">AsyncAPI JSON</a></nav>
  <main id="principal" tabindex="-1"><h1>${escapeHtml(title)}</h1>${body}</main></body></html>`;
}
const initSwagger = "SwaggerUIBundle({url:'/openapi.json',dom_id:'#swagger-ui',validatorUrl:null,queryConfigEnabled:false})";
const scriptHash = createHash('sha256').update(initSwagger).digest('base64');
const policy = [
  "default-src 'none'",
  "base-uri 'none'",
  "object-src 'none'",
  `script-src 'self' 'sha256-${scriptHash}'`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src 'self' http://localhost:3001 https://bakend-realtime.onrender.com",
].join('; ');
const swagger = page(
  'AulaPro · Diagnóstico HTTP',
  `<div id="swagger-ui"></div><script src="/api-docs/swagger-ui-bundle.js"></script>
  <script>${initSwagger}</script>`,
  '<link rel="stylesheet" href="/api-docs/swagger-ui.css">',
);

function realtime() {
  const direction = { receive: 'Cliente → servidor', send: 'Servidor → cliente' };
  const index = Object.entries(direction)
    .map(
      ([action, label]) =>
        `<h3>${escapeHtml(label)}</h3><div class="index">` +
        operations
          .map((op, i) => (op.action === action ? `<a href="#op-${i}">${escapeHtml(op.event)}</a>` : ''))
          .join('') +
        '</div>',
    )
    .join('');
  const articles = operations
    .map(
      (op, i) => `
    <article id="op-${i}" tabindex="-1"><h2>${escapeHtml(op.event)}</h2>
    <strong>${escapeHtml(op.story)} · ${escapeHtml(direction[op.action])}</strong><p>${escapeHtml(op.description)}</p>
    <h3>Mensaje de ejemplo</h3>${json(op.payload.example)}
    <details><summary>Esquema del mensaje</summary>${json(op.payload.schema)}</details>
    ${
      op.ack
        ? `<h3>ACK de éxito y de error</h3>${op.ack.examples.map(json).join('')}
    <details><summary>Esquema del ACK</summary>${json(op.ack)}</details>`
        : ''
    }
    ${
      op.errors.length
        ? '<h3>Errores</h3><dl>' +
          op.errors.map((code) => `<dt>${escapeHtml(code)}</dt><dd>${escapeHtml(messages[code])}</dd>`).join('') +
          '</dl>'
        : ''
    }
    <a href="#indice">Volver al índice</a></article>`,
    )
    .join('');
  return page(
    'AulaPro · AsyncAPI 3 · Socket.IO y WebRTC',
    '<h2 id="indice" tabindex="-1">Operaciones por dirección</h2>' +
      index +
      '<h2>Conexión, permisos y recuperación</h2>' +
      guide.map((p) => '<p>' + escapeHtml(p) + '</p>').join('') +
      '<p>En cada esquema, required enumera los campos obligatorios. Los demás son opcionales.</p>' +
      articles,
  );
}

// Solo rutas fijas. Ningún segmento recibido se usa como ruta del sistema de archivos.
const resources = new Map<string, [string, string | Buffer]>([
  ['/api-docs/', ['text/html', swagger]],
  ['/realtime-docs/', ['text/html', realtime()]],
  ['/openapi.json', ['application/json', JSON.stringify(openapi)]],
  ['/asyncapi.json', ['application/json', JSON.stringify(asyncapi)]],
  ['/api-docs/swagger-ui.css', ['text/css', readFileSync(require.resolve('swagger-ui-dist/swagger-ui.css'))]],
  [
    '/api-docs/swagger-ui-bundle.js',
    ['text/javascript', readFileSync(require.resolve('swagger-ui-dist/swagger-ui-bundle.js'))],
  ],
]);

export function serveDocs(request: IncomingMessage, response: ServerResponse) {
  if (request.method !== 'GET') return false;
  const resource = resources.get(request.url?.split('?')[0] ?? '');
  if (!resource) return false;
  response.writeHead(200, {
    'Content-Type': resource[0] + '; charset=utf-8',
    ...(resource[0] === 'text/html' ? { 'Content-Security-Policy': policy } : {}),
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(resource[1]);
  return true;
}
