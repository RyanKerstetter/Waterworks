// HTTP + Socket.IO server for Spillway.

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

  app.get('/api/info', (_req, res) => {
    res.json({ lan: lanAddresses(), lobbies: lobbies.lobbyCount });
  });

  if (fs.existsSync(path.join(clientDir, 'index.html'))) {
    app.use(express.static(clientDir, { index: 'index.html', maxAge: '1h' }));
    // Any other path (e.g. a shared invite link) gets the app.
    app.use((req, res, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/socket.io')) return next();
      res.sendFile(path.join(clientDir, 'index.html'));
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
