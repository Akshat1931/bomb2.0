# Bomb 2.0 — Tactical Companion

A modern, responsive, multiplayer-ready companion web application for Keep Talking and Nobody Explains (KTaNE) featuring **34 module solvers**, client-side screenshot/GIF vision OCR, dual navigation modes, and real-time collaborative rooms.

---

## Key Features

### 1. Unified Design System & Customization
- **Themes:** Instant Dark (Obsidian Tactical) and Light (Crisp Slate) themes persisted in `localStorage`.
- **Display Density:** Switch between **Cozy** (comfortable) and **Compact** spacing.
- **Distraction-Free (Zen) Mode:** Press `Alt+Z` or click `⛶` to hide navigation chrome and focus solely on active solver panels.
- **Tactical Dropzones & Paste:** Unified dashed dropzones and page-wide `Ctrl+V` paste support for screenshots, GIFs, videos, and Discord CDN links.

### 2. Dual Navigation Modes (State Preserved)
- **Mode A — Individual Module View (`Single`):** Focus on one module at a time with Back/Forward history navigation (`←` / `→`).
- **Mode B — Continuous Workspace View (`Workspace`):** Append multiple modules vertically into one workspace without losing state.
  - Per-panel controls: Reorder (`↑` / `↓`), Collapse/Expand (`▾` / `▸`), Solo (`⤢`), Close (`✕`), and an active `⚡ PASTE TARGET` indicator showing which panel receives `Ctrl+V` pastes.
  - Workspace Dock: Jump between open panels, Collapse/Expand All, or Clear All with confirmation.
  - Duplicate protection: Selecting an already-open module scrolls to and focuses it.

### 3. Fast Discovery & Quality-of-Life Tools
- **Collapsible Sidebar:** Search modules, filter by category (`Wires & Circuits`, `Words & Text`, `Signals & Audio`, `Visual & Grids`, `Manual & Info`), pin Favorites (`★`), and track Recently Opened modules.
- **Command Palette (`Ctrl+K`):** Fuzzy search across all 34 modules, aliases (`wof`, `cw`, `nq`, `gif`, `bsod`), and quick actions. Press `Shift+Enter` to append a module directly to Workspace Mode.
- **Persistent Notes & Edgework Drawer (`Ctrl+.`):** Quick edgework fields (Batteries, Parallel Port, Indicators), Personal Scratchpad, and Room Shared Notes.
- **Global Bomb Serial Bar:** Type the serial once in the topbar; synced automatically to The Button, Complex Wires, Simon Says, Laundry, and teammates in a Multiplayer Room.
- **Auto State Persistence & Undo/Redo:** Module inputs, layout mode, open panels, preferences, and customizable keyboard shortcuts survive page reloads (`Ctrl+Z` / `Ctrl+Y`).

### 4. Multiplayer Collaboration Rooms
- Create a 6-character room code or join via shareable invite link (`?room=XXXXXX`) with a lightweight display name.
- Real-time synchronization of bomb serial number, edgework checklist, shared room notes, and dynamic per-game manuals (`Knobs`, `Wire Sequences`, `Simple Wires`, `Circuit`, `Astrology`, `Hangman`, `The Button`, `Who's on First`, `Laundry`, `Battleship`, `Word Search`, `Memory`, `Echo`, `Piano`).
- Host controls: Lock/Unlock shared manual edits, Transfer Host, Remove participant, or Close Room.
- Automatic reconnection with exponential backoff plus local `BroadcastChannel` multi-tab sync fallback when running offline/statically.

---

## Architecture

```
bomb2.0/
├── solver.html                 # Main application shell & module containers
├── index.html                  # Entry redirect to solver.html
├── styles/
│   └── design-system.css       # Theme tokens, dual workspace layout, modals, module overrides
├── core/
│   ├── modules-registry.js     # Canonical metadata & fuzzy search aliases for all 34 modules
│   ├── state-manager.js        # Persistence, undo/redo, toast notifications, error boundary
│   ├── room-client.js          # Multiplayer room client, auto-sync, BroadcastChannel fallback
│   ├── bomb-scanner.js         # Full bomb overview OCR, timer & 30s needy reminder
│   ├── app-shell.js            # Sidebar, topbar, Mode A/B controller, Command Palette, modals
│   ├── bomb-logic.js           # Consolidated client-side readers & solvers (window.BombLogic)
│   ├── logic-solver.js         # Propositional boolean evaluator
│   ├── module-kit.js           # Shared UI & picture-input utilities for modular solvers
│   ├── dragdrop-helper.js      # Global drag-and-drop & Discord link routing
│   └── serial-bar.js           # Shared bomb serial bar
├── modules/                    # All 34 game module controllers (*-module.js)
├── api/
│   ├── rooms.js                # Vercel Serverless room API (Supabase + in-memory fallback)
│   ├── reports.js              # User bug reports submission & retrieval
│   ├── admin.js                # Admin approval & bug report dashboard
│   ├── imgproxy.js             # CORS proxy for Discord CDN game screenshots
│   ├── stockfish.js            # Chess engine proxy
│   └── auth/                   # Discord OAuth & session endpoints
├── lib/
│   ├── session.js              # HMAC-SHA256 token signing/verification
│   ├── reports-store.js        # Bug reports persistence (Supabase + memory)
│   └── supabase.js             # Zero-dependency Supabase REST client
├── supabase/
│   └── schema.sql              # SQL migration for the `bomb_rooms` table
└── scripts/
    ├── build.js                # Production bundler (Terser, Obfuscator, Gzip + AES-256-GCM)
    ├── dev-server.js           # Local dev server with static files + /api/rooms
    ├── test-app.js             # Registry, Rooms API, Solvers, and UI contract tests
    └── tools/                  # Legacy Python template extraction utilities
```

---

## Setup & Commands

### Prerequisites
- Node.js `>= 18`

### Install & Run Locally
```bash
npm install
npm run dev
```
Then open `http://127.0.0.1:3456/solver.html` (serves both static files and `/api/rooms` locally).

### Run Automated Tests
```bash
npm test
```

### Production Build (Vercel)
```bash
npm run build
```
Outputs hashed, minified, and obfuscated assets into `dist/`.

### Supabase Multiplayer Persistence (Optional for Production)
To persist multiplayer rooms across serverless function invocations on Vercel:
1. Run `supabase/schema.sql` in your Supabase SQL Editor to create `public.bomb_rooms`.
2. Ensure `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, and `SESSION_SECRET` are configured in your Vercel environment variables.
If `bomb_rooms` is not provisioned, `api/rooms.js` falls back gracefully to an in-memory TTL store (and local browser tabs sync via `BroadcastChannel`).

---

## Known Limitations
- **In-memory room fallback:** Without Supabase's `bomb_rooms` table provisioned, serverless instances on Vercel do not share RAM across cold starts; provisioning `supabase/schema.sql` is recommended for production multi-user rooms.
- **Client-side canvas/GIF state:** Form inputs, workspace layout, notes, and manuals persist automatically across refreshes, whereas transient uploaded pixel canvases (e.g., Maze walls image, Minesweeper screenshot) require re-pasting after a hard refresh.
- **Browser verification note:** Automated Node tests cover registry integrity, room API authorization/locking/sync, and core state/workspace logic; live Chrome DevTools inspection requires Chrome remote debugging (`chrome://inspect/#remote-debugging`) to be enabled locally.
