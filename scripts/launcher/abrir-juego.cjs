const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');

const root = __dirname;
const port = Number(process.env.IMPACT_PORT ?? __PORT__);
const host = '127.0.0.1';
const url = 'http://' + host + ':' + port + '/';
const mime = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.glb': 'model/gltf-binary', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.webp': 'image/webp', '.wav': 'audio/wav', '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg', '.txt': 'text/plain; charset=utf-8'
};

const server = http.createServer((request, response) => {
  const error = (code) => { response.writeHead(code).end(); };
  if (request.method !== 'GET' && request.method !== 'HEAD') return error(405);
  let pathname;
  try { pathname = decodeURIComponent(new URL(request.url, url).pathname); }
  catch { return error(400); }
  if (pathname.includes('\0')) return error(400);
  const file = path.resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
  if (!file.startsWith(root + path.sep)) return error(403);
  fs.stat(file, (failure, stat) => {
    if (failure || !stat.isFile()) return error(404);
    response.writeHead(200, {
      'Content-Type': mime[path.extname(file)] ?? 'application/octet-stream',
      'Content-Length': stat.size,
      'X-Content-Type-Options': 'nosniff'
    });
    if (request.method === 'HEAD') { response.end(); return; }
    fs.createReadStream(file).on('error', () => response.destroy()).pipe(response);
  });
});
server.on('error', (error) => {
  console.error(error.code === 'EADDRINUSE' ? 'El puerto ' + port + ' esta ocupado. Puedes cambiarlo con IMPACT_PORT.' : error.message);
  process.exitCode = 1;
});
server.listen(port, host, () => {
  console.log('IMPACT: BEYOND __VERSION__   ' + url);
  console.log('Deja esta ventana abierta mientras juegas. Ctrl+C cierra el juego.');
  if (process.platform === 'win32' && !process.argv.includes('--no-open')) {
    execFile('rundll32.exe', ['url.dll,FileProtocolHandler', url]);
  }
});
