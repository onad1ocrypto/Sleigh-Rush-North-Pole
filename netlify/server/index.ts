/**
 * Netlify Server Entry Point (https://docs.netlify.com/build/server/)
 *
 * Runs a persistent Node.js HTTP + WebSocket runtime inside Netlify Server.
 * Owns authoritative run state, deterministic seeded obstacle/present generation,
 * strict input/timing/replay validation, collision & life resolution, score
 * calculation, and server-verified Netlify Blobs leaderboard persistence.
 */
import { createGameServer } from '../../src/server/createGameServer';

const { app, attachWebSocket } = createGameServer();

const port = Number(process.env.PORT) || 3000;
const server = app.listen(port, () => {
  console.log(`[sleigh-rush] Netlify Server listening on port ${port}`);
});

attachWebSocket(server);
