# Spillway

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

For development with hot reload: `npm run dev`, then open http://localhost:5173.

## Playing with friends

1. Enter a name, choose the number of players (2–6) and the pipeline length, then **Create lobby**.
2. Send friends the address bar link (`http://<host>:3000/?lobby=K7QPM`) or the 5-letter code
   shown next to the title. `localhost` only works on your own computer; to play over the
   internet, forward port 3000 or use a tunnel such as `cloudflared tunnel --url http://localhost:3000`.
3. In the lobby the host can change the number of slots, **Remove** a player to the
   spectators, **Add** a spectator back into a free slot, or kick someone. Everyone can use the chat.
4. The host presses **Start game**. Turn order is random.

People who join after the game has started spectate until the next game.
If you refresh or lose connection, you get your seat back automatically. If a
disconnected player's turn comes up, it is skipped after 20 seconds.

## Rules

At the start of your turn you draw a card. Then do **one** of these:

| Action | How |
| --- | --- |
| **Lay a pipe** (Straight, Elbow, T, Cross) | Select it, then tap a highlighted spot on your board. It must connect to an open end and line up with every pipe it touches. |
| **Play a leak** (Leaky Straight / Elbow / T) | Select it, then tap a highlighted spot on another player's board: either on an open end or on top of one of their pipes. Nothing can connect past a leak until it's fixed. |
| **Use a wrench** | Everyone starts with two wrench pieces sitting on their spigot. Select one and tap a leak in your pipeline. You still discard a card to end your turn. |
| **Remove a pipe** | Tap the bolt on one of your pipes. Anything cut off from the spigot comes off too. |
| **Place the spout** | Your pipeline must be leak-free and the main line must be at least the chosen length. The spout takes water from the left, so the end it attaches to must point right. |
| **Discard** | Select a card, then tap the Discard pile. |

The spigot always pushes water to the right. Rotate a selected piece with **Rotate** (on a phone),
**R**, right-click, or the mouse wheel over a spot. Press Esc or tap empty board to deselect.
Drag the board to pan and pinch or scroll to zoom. Each board remembers where you left it, and
**Spigot** brings you back to the start of the pipeline.

When someone places their spout they take the next place on the **Scoreboard** and keep
watching. The game ends when only one player is still building.

## Project layout

```
src/shared/   rules.ts (board geometry, placement, deck), types.ts
src/server/   game.ts (authoritative engine), lobby.ts (lobbies, chat, socket protocol), app.ts, index.ts
src/client/   main.ts, screens/ (home, lobby, game), art.ts (all SVG art), chat.ts, ui.ts, styles.css
scripts/      simulate.ts (bot games against the engine), smoke.ts (end-to-end socket test)
```

`npm run typecheck`, `npm run sim` and `npm run smoke` check the code.
