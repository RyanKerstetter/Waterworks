# Waterworks

An original multiplayer pipe-laying card game for 2–6 players, written in TypeScript
(Node + Socket.IO server, Vite client). Build a leak-free pipeline from your spigot to your
spout before everyone else. Along the way, put leaks in other players' pipelines and fix your own
with your two wrenches. Works with a mouse or on a phone.

## Running it

You need [Node.js](https://nodejs.org) 20 or newer (on Windows: `winget install OpenJS.NodeJS.LTS`).

```bash
npm install
npm start          # builds the client and serves everything on http://localhost:3000
```

The server prints the address other devices on your network can use, for example
`http://192.168.1.217:3000`. Phones on the same Wi-Fi can open that address.

`npm start` builds the client first. `npm run serve` skips the build. Set `PORT` or `HOST` in the environment to change
where the server listens (default: port 3000 on every network interface).

For development with hot reload: `npm run dev`, then open http://localhost:5173.

## Playing with friends

1. Enter a name, choose the number of players (2–6) and the pipeline length (**Standard** follows the official table), then **Create lobby**.
2. Send friends the address bar link (`http://<host>:3000/?lobby=K7QPM`) or the 5-letter code
   shown next to the title. `localhost` only works on your own computer; to play over the
   internet, forward port 3000 or use a tunnel such as `cloudflared tunnel --url http://localhost:3000`.
3. In the lobby the host can change the number of slots, **Remove** a player to the
   spectators, **Add** a spectator back into a free slot, or kick someone. Everyone can use the chat.
4. The host presses **Start game**. Turn order is random.

People who join after the game has started spectate until the next game.
If you refresh or lose connection, you get your seat back automatically. If a
disconnected player's turn comes up, it is skipped after 20 seconds.

## Hosting

The game runs on [Game Host](https://github.com/RyanKerstetter/Host), which gives it its own HTTPS address. On that server:

```bash
sudo gamehost add waterworks https://github.com/RyanKerstetter/Waterworks
```

- The host runs `npm ci`, `npm run build`, then `node --run start`, which skips `prestart` and so doesn't build again.
- It sets `HOST` and `PORT`, and checks `/health`.
- Every push to `main` goes live within a few minutes. Lobbies are kept in memory, so an update or restart ends any games in progress.

## Rules

Waterworks follows the classic leaky-pipe card game rules, with a few app-specific additions marked *(house rule)*.

**Goal.** Be the first to build a complete, leak-free pipeline from your spigot to your spout.
The pipeline needs a minimum number of pipe cards between spigot and spout (caps don't count):
15 for 2 players, 12 for 3, 10 for 4, 8 for 5 or 6. The host can pick a different length in the lobby.

**The deck (110 cards by default).** Six shapes (straight across, straight up and down, two elbows that bend
opposite ways, T, and cap), each in three kinds:

- **Copper** never leaks.
- **Lead** works like copper but can be leaked on.
- **Leaky** cards are lead pipes that already leak; you play them on opponents.

The number of each card is set in [data/deck.json](data/deck.json) (see [Changing the deck](#changing-the-deck)).

Cards always stay upright. They can be turned end for end and nothing else, so a straight is always
across or always up and down, each elbow keeps its own bend, and a T is upright or upside down.
Pipes must join properly, and no card may be played that makes a pipeline impossible to finish:
for example, leading into a walled-in corner where it can never turn to face the spout, or one too
small for the length needed. This applies to leaks played on opponents too. Only spots that keep a
way to win light up.

**Your turn.** Everyone is dealt 5 cards. At the start of your turn you draw up to 6, then play one card:

| Play | How |
| --- | --- |
| **Lay a pipe** | A copper or lead card on an open end of your own pipeline. |
| **Play a leak** | On an opponent's pipeline: on an open end, or on top of their last card if it is **lead** of exactly the same shape. Never on copper. A pipeline can only have one exposed leak at a time. |
| **Repair a leak** | Lay a copper or lead card of the same shape on top of it, or use a wrench. Everyone starts with 2 wrench pieces on their spigot; using one also needs a discard *(house rule)*. A repaired pipe can never be damaged again. Until your leak is fixed you can't add to your pipeline, except to cap an end of a leaky T. |
| **Cap an open end** | A cap closes every open end pointing into its square. Every T needs one end capped. You can't cap your last open end. |
| **Place the spout** | When you have enough pipe cards in a continuous line, no leaks and no other open ends. The spigot sends water to the right; the spout takes it from the left and pours down. |
| **Discard** | Select a card, then the Discard pile. |

Covered cards stay underneath on the table and never return to the deck.

**Finishing.** When someone places their spout they take the next place on the **Scoreboard** and
keep watching; everyone else keeps playing for the remaining places *(house rule)*. The game ends
when one player is left, or when nobody can add to their pipeline any more because the pipe cards
have run out. The remaining places then go by pipeline length *(house rule)*.

**Controls.** Select a card (or a wrench), then click or tap a highlighted spot. On a phone, tap a spot
to preview it and tap again to place. **Rotate**, **R** or right-click turns a card end for end.
Drag to pan, pinch or scroll to zoom; **Spigot** takes you back to the start of your pipeline.

## Changing the deck

[data/deck.json](data/deck.json) sets how many of each card go into the deck, by material and shape:

```json
{
  "copper": { "straight_h": 8, "straight_v": 8, "elbow_a": 9, "elbow_b": 9, "tee": 3, "cap": 3 },
  "lead":   { "straight_h": 8, "straight_v": 8, "elbow_a": 9, "elbow_b": 9, "tee": 3, "cap": 3 },
  "leaky":  { "straight_h": 6, "straight_v": 6, "elbow_a": 6, "elbow_b": 6, "tee": 3, "cap": 3 }
}
```

| Shape | Card |
| --- | --- |
| `straight_h` | Straight, across |
| `straight_v` | Straight, up and down |
| `elbow_a` | Elbow └ (turns end for end to ┐) |
| `elbow_b` | Elbow ┘ (turns end for end to ┌) |
| `tee` | T ┬ (turns end for end to ┴) |
| `cap` | Cap |

- Counts are whole numbers from 0 to 500. A card left out counts as 0.
- The deck needs at least one copper or lead card.
- The file is read again at the start of every game, so changes apply to the next game without a restart.
- If the file has a mistake (a typo in a name, a negative number, broken JSON), the server refuses to start
  and says what is wrong. If the mistake is made while the server is running, it says so in its console and
  keeps using the last good deck.
- Spouts are not in the deck. Each player has their own.

## Project layout

```
data/         deck.json (how many of each card are in the deck)
src/shared/   rules.ts (board geometry, placement, card list), types.ts
src/server/   game.ts (authoritative engine), deck.ts (reads data/deck.json), lobby.ts (lobbies, chat, socket protocol), app.ts, index.ts
src/client/   main.ts, screens/ (home, lobby, game), art.ts (all SVG art), chat.ts, ui.ts, styles.css
scripts/      bot.ts (simple bot), simulate.ts (bot games against the engine), smoke.ts (end-to-end socket test)
```

`npm run typecheck`, `npm run sim` and `npm run smoke` check the code.
