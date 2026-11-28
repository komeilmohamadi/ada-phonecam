// Local synthetic-media test only: no camera/microphone permission or external connection.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { createNativeCameraHandler } from '../src/native-camera.mjs';
const native = createNativeCameraHandler();
const reader = native.managedReader();
const routes = new Map([
  ['/', new URL('./browser-smoke/smoke.html', import.meta.url)],
  ['/smoke.js', new URL('./browser-smoke/smoke.js', import.meta.url)],
  ['/playback.js', new URL('../public/playback.js', import.meta.url)],
]);
const server = http.createServer(async (req, res) => {
  try {
    if (req.url === '/result' && req.method === 'POST') {
      let result = '';
      for await (const part of req) {
        result += part;
        if (result.length > 16384) throw Error('Result too large');
      }
      console.log(result);
      res.end('recorded');
      return;
    }
    if (req.url?.startsWith('/api/native-camera/')) {
      // This loopback-only test adapter models the production HTTPS Origin check.
      if (req.headers.origin === 'http://localhost:8787')
        req.headers.origin = 'https://localhost:8787';
      reader.read();
      return await native(req, res, req.url, 8787, (response, status, data, type) => {
        response.writeHead(status, { 'Content-Type': type ?? 'text/plain' });
        response.end(data);
      });
    }
    const file = routes.get(req.url);
    if (!file) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, {
      'Content-Type': req.url === '/' ? 'text/html' : 'text/javascript',
      'Cache-Control': 'no-store',
    });
    res.end(await readFile(file));
  } catch (error) {
    res.writeHead(500);
    res.end(error.message);
  }
});
server.listen(8787, '127.0.0.1', () =>
  console.log('Open http://localhost:8787 for synthetic WebRTC playback tests.'),
);
