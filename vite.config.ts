import { defineConfig } from 'vite';

// The client lives in src/client; the game server (src/server) runs on port 3000.
// In dev, Vite serves the client on 5173 and proxies Socket.IO traffic to the server.
export default defineConfig({
  root: 'src/client',
  build: {
    outDir: '../../dist/client',
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    host: true,
    proxy: {
      '/socket.io': { target: 'http://localhost:3000', ws: true },
      '/api': { target: 'http://localhost:3000' },
    },
  },
});
