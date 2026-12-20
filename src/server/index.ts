import { createGameServer, lanAddresses } from './app';

const PORT = Number(process.env.PORT) || 3000;
const { http } = createGameServer();

http.listen(PORT, '0.0.0.0', () => {
  const lines = [
    '',
    '  Spillway server running',
    '',
    `  On this computer:   http://localhost:${PORT}`,
    ...lanAddresses().map((ip) => `  On your network:    http://${ip}:${PORT}`),
    '',
    '  Create a lobby, then send your friends the address bar link or the lobby code.',
    '',
  ];
  console.log(lines.join('\n'));
});
