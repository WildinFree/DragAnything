// Small loopback-only server for the local documentation playground.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const port = Number(process.env.PORT || 4173);
const mime = {'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.mp4':'video/mp4','.webp':'image/webp','.gif':'image/gif','.md':'text/plain; charset=utf-8'};
http.createServer((request, response) => {
  try {
    const url = new URL(request.url, 'http://127.0.0.1');
    const name = decodeURIComponent(url.pathname === '/' ? '/docs/demo/index.html' : url.pathname);
    const parts = name.split(/[\\/]/);
    if (parts.some(part => part.startsWith('.'))) throw new Error('Hidden path');
    const target = path.resolve(root, '.' + name);
    if (!target.startsWith(root + path.sep)) throw new Error('Outside root');
    const data = fs.readFileSync(target);
    response.writeHead(200, {'Content-Type':mime[path.extname(target)] || 'application/octet-stream','Cache-Control':'no-store'});
    response.end(data);
  } catch {
    response.writeHead(404, {'Content-Type':'text/plain'});
    response.end('Not found');
  }
}).listen(port, '127.0.0.1', () => console.log(`DragAnything playground: http://127.0.0.1:${port}`));
