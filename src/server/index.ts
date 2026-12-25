import { createGameServer, lanAddresses } from './app';
import { DECK_FILE, deckSize, loadDeck, type DeckCounts } from './deck';

// Check data/deck.json before accepting players.
let deck: DeckCounts;
try {
  deck = loadDeck();
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}

// The game host sets HOST and PORT. The default HOST lets other devices on the network join.
const HOST = process.env.HOST || '0.0.0.0';
const PORT = Number(process.env.PORT) || 3000;
const { http } = createGameServer();

http.listen(PORT, HOST, () => {
  const lines = [
    '',
    '  Waterworks server running',
    '',
    `  On this computer:   http://localhost:${PORT}`,
    ...(HOST === '0.0.0.0' ? lanAddresses() : []).map((ip) => `  On your network:    http://${ip}:${PORT}`),
    '',
    `  Deck: ${deckSize(deck)} cards from ${DECK_FILE}`,
    '',
    '  Create a lobby, then send your friends the address bar link or the lobby code.',
    '',
  ];
  console.log(lines.join('\n'));
});
