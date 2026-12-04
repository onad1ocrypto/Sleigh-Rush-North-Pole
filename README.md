# Sleigh Rush: North Pole

A fast-paced, third-person 3D North Pole endless sleigh runner built with **Three.js**, **React**, **TypeScript**, and an authoritative **Netlify Server** backend over same-origin **WebSockets**.

Santa rides a sleigh pulled by a galloping reindeer down a snowy North Pole village road. Switch lanes, jump snow piles and icy gaps, duck under snow-laden fallen pine logs, build gift combos, grab golden presents, and sprint to the North Pole Toy Depot finish gate in 60 seconds!

---

## Controls

### Desktop (Keyboard)
- **Switch Lanes**: `Left` / `Right` Arrow or `A` / `D`
- **Jump** (clear snow piles & icy gaps): `Space`, `Up` Arrow, or `W`
- **Duck** (slide under overhead fallen pine logs): `Down` Arrow or `S`
- **Pause / Resume**: `P` or `Escape`
- **Restart Run**: `R`
- **Mute / Unmute Audio**: `M`

### Mobile (Touch)
- **Swipe** left/right to switch lanes, up to jump, down to duck anywhere on the viewport.
- **Corner Touch Buttons**: Bottom-left (`Left` / `Right`) and bottom-right (`Duck` / `Jump`) controls positioned cleanly out of the central sightline.

---

## How Netlify Server Powers Core Gameplay

`Sleigh Rush: North Pole` uses **Netlify Server** (`netlify/server/index.ts`, configured via `netlify.toml`) as a persistent Node.js HTTP + WebSocket runtime (`/ws` and `/api/*`)—not a static site and not stateless Netlify Functions.

### Authoritative Server Responsibilities
1. **Run Creation & Deterministic Seeded Course (`src/shared/gameCore.ts`, `src/server/runEngine.ts`)**
   - When a run begins (`start_run`), Netlify Server creates a unique `runId`, a cryptographic `sessionToken`, and a deterministic `seed`, then builds the canonical 60-second course of gifts, golden presents, snow piles, fallen logs, and icy gaps.
2. **Strict Input, Sequence, Timing & Rate-Limit Validation**
   - The browser only renders 3D graphics and sends timestamped player intents (`left`, `right`, `jump`, `duck`).
   - The server validates `runId`, `sessionToken` (`timingSafeEqual`), action allowlist, strictly monotonic `seq` numbers (rejecting duplicate/out-of-order replays), client timestamp drift bounds (rejecting future/stale timestamps), and per-action rate limits.
3. **Authoritative Physics, Collisions, Lives & Scoring**
   - The server steps the sleigh's forward distance, lane, jump, duck, and invulnerability timers in `<= 50ms` substeps, resolves pickups and hazard hits, computes combo multipliers and completion bonuses, and pushes authoritative state updates at 10Hz over `/ws`.
   - **Clients can never submit final scores.** There is no score-submission endpoint.
4. **Server-Verified Leaderboard (`src/server/leaderboard.ts`)**
   - Only when a server-owned run finishes (`completed` or `failed`) does the server write the verified result to **Netlify Blobs** (`@netlify/blobs`, with automatic in-memory fallback in local dev). Players may optionally attach a sanitized display name to their own finished `runId` using their `sessionToken`.

### Honest Anti-Cheat Limits
- Server-authoritative simulation blocks direct score tampering, forged payloads, replayed packets, impossible input speeds, and wall-clock time warping.
- Because the deterministic course sequence is sent to the browser for smooth 3D rendering, a sufficiently determined user running an automated browser bot could still read upcoming obstacles and emit valid human-paced inputs; server-side validation ensures every recorded score still obeys the game's exact physics, timing, and rules.

---

## 3D Models & Asset Licensing

Only the three supplied GLB models in `public/models/` are loaded via `GLTFLoader` (with no silent fallback placeholders):

| File | Meshes | Triangles | Embedded Animations / Skins | Runtime Animation |
| --- | --- | --- | --- | --- |
| `public/models/santa.glb` | 5 | 4,124 | 0 animations / 0 skins | Procedural lean, duck crouch, arm cheer (`Arm_L`, `Arm_R`, `Head`) |
| `public/models/reindeer.glb` | 40 | 3,712 | 0 animations / 0 skins | Procedural 4-leg articulated gallop via reparented leg/hoof pivots, head bob, tail wag |
| `public/models/sleigh.glb` | 87 | 4,508 | 0 animations / 0 skins | Procedural runner bank, suspension pitch, warm lantern glow |

**License Reference:**
The three supplied Shuriken Studio 3D models (`santa.glb`, `reindeer.glb`, `sleigh.glb`) are licensed for use inside a game or project (including commercial projects) at no charge and without attribution, and are not distributed as a standalone model pack. License source: https://shuriken.studio/legal/models

All remaining environment geometry (snowy road, sled tracks, snowbanks, fences, village cottages, selectively lit Christmas trees, pine trees, presents, snow piles, overhead fallen logs, icy gaps, finish arch, aurora sky dome, and particle effects) and Web Audio sound effects are generated procedurally in code.

---

## Install, Run, Build & Test

```bash
# 1. Install dependencies
npm install

# 2. Run locally (Express + Vite + WebSocket authoritative server on port 3000)
npm run dev

# 3. Run unit & WebSocket server tests
npm test

# 4. Type-check and build production bundle
npm run lint
npm run build
```

For local Netlify Server emulation with Netlify CLI (v27.17.0+):
```bash
netlify dev
```
