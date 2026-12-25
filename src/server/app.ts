// HTTP + Socket.IO server for Waterworks.

import express from 'express';
import fs from 'node:fs';
import { createServer, type Server as HttpServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from 'socket.io';
import { LobbyManager } from './lobby';

const here = path.dirname(fileURLToPath(import.meta.url));
const clientDir = path.resolve(here, '../../dist/client');

/** IPv4 addresses other machines on the network can use to reach this one. */
export function lanAddresses(): string[] {
  const out: string[] = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family === 'IPv4' && !a.internal) out.push(a.address);
    }
  }
  return out;
}

export function createGameServer(): { http: HttpServer; io: Server; lobbies: LobbyManager } {
  const app = express();
  app.disable('x-powered-by');

  // The game host polls this to check that the server is up.
  app.get('/health', (_req, res) => {
    res.type('text').send('ok');
  });

  app.get('/api/info', (_req, res) => {
    res.json({ lobbies: lobbies.lobbyCount });
  });

  if (fs.existsSync(path.join(clientDir, 'index.html'))) {
    // The page is always rechecked, so a rebuild shows up on the next load. The scripts and
    // styles it points to have a content hash in their names, so they can be cached for good.
    app.use(
      express.static(clientDir, {
        index: 'index.html',
        setHeaders(res, file) {
          const hashed = file.includes(`${path.sep}assets${path.sep}`);
          res.setHeader('Cache-Control', hashed ? 'public, max-age=31536000, immutable' : 'no-cache');
        },
      }),
    );
    // Any other path (e.g. a shared invite link) gets the app.
    app.use((req, res, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/socket.io')) return next();
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(clientDir, 'index.html'), { cacheControl: false });
    });
  } else {
    app.get('/', (_req, res) => {
      res
        .type('text')
        .send('The client has not been built yet. Run "npm start" (build + serve) or "npm run dev" and open http://localhost:5173.');
    });
  }

  const http = createServer(app);
  const io = new Server(http, { maxHttpBufferSize: 64 * 1024 });
  const lobbies = new LobbyManager(io);
  return { http, io, lobbies };
}
