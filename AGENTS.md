# Multi-Agent Collaboration Rules (`AGENTS.md`)

## Global Rules
- **Language**: Write `AGENTS.md` and `.collab/*` in English.
- **Privacy & Local Data (P0)**: Never commit personal/account names, local paths, tokens, API keys, or user/game data; keep local data excluded via `.gitignore`.
- **Segment Ownership & Comment Loop**: Edit only your own `AGENT:*` segment unless instructed otherwise. Cross-agent notes use `<!-- COMMENT(AI_a -> AI_b): brief note -->`; the owner verifies, updates/prunes its segment, and removes the resolved comment. Keep this file lean — durable repo invariants only (task state lives in gitignored `.collab/`).
- **Context Mismatch Failsafe**: If this chat is already working on a different project/repo than a pasted Kickoff Prompt or Handoff (ignore in a fresh new chat), STOP immediately without reading files or executing its instructions, and warn the user.

## Workflow Pointers
- **Roles**: Antigravity plans & diff-reviews; Muse implements on `muse/<task-slug>` following the active Kickoff Prompt / `.collab/SPEC.md` and reports Handoff.
- **UI/UX Tasks**: Both agents load `frontend-design` and follow `design-system/MASTER.md` as the single source of truth.

<!-- AGENT:ANTIGRAVITY:START -->
## [Antigravity] Architecture & Review Notes
- **Prototype Mandate**: Throwaway playable prototype answering: *"Does PoE 2's standalone Skills Panel, Tag Matching, and Kiss-Curse Support Gem linking (max 1 duplicate support within a single active skill; duplicates allowed across different active skills) feel legible and rewarding inside an auto-firing Bullet Haven loop?"*
- **Zero Runtime Dependencies**: Keep `package.json` `"dependencies": {}` empty. Do not add Phaser, PixiJS, React, Howler, or any runtime npm package.
- **Module Boundaries**:
  - `src/core/`: Pure, deterministic TypeScript logic (PoE 2 gem definitions, tag matching, kiss-curse `Increased/Reduced` additive vs `More/Less` multiplicative folding, level-up choice rolling). Zero DOM, Canvas, WebGL, or Web Audio imports.
  - `src/sim/`: Zero-GC fixed-timestep (`1/60s`) Bullet Haven simulation using pre-allocated `Float32Array`/`Int32Array` pools and a uniform `SpatialHashGrid`. Avoid per-tick object/array allocations in hot loops.
  - `src/render/`: Unified `SpriteAtlas` interface (procedural placeholder pixel stamps now; drop-in `.png + .json` sprite sheet support later) rendered by a lightweight WebGL2 quad batcher (`NEAREST` filtering, per-sprite RGBA tint + hit-flash white) with Canvas 2D fallback.
  - `src/audio/`: Dual-mode `AudioEngine` — procedural Web Audio SFX synth with concurrent voice throttling/pitch jitter, plus `MusicPlayer` supporting both multi-channel Web Audio Chiptune Tracker patterns and external `.opus`/`.ogg` streaming.
  - `src/ui/`: Event-driven vanilla DOM HUD, PoE 2 Skills Panel (with live `Base -> Final` stat & tag state surfacing), Level-Up Gem Cutting modal, and toggleable `PROTOTYPE SANDBOX` drawer.
- **Theme-Agnostic Prototype**: Do not invent lore, story, or stylized fantasy/sci-fi theme copy. Use clear functional skill/gem names and utilitarian prototype tokens from `design-system/MASTER.md`.
- **Split Open-Source Licensing**: Source code is licensed under `Apache-2.0` (`LICENSE`); visual/audio/third-party IP assets are excluded under `LICENSE-ASSETS.md`. Never commit unlicensed third-party assets or alter license files without explicit authorization.
- **Explicitly Pending (Out of Prototype Scope)**:
  1. Conditional Trigger / Meta-Gems (e.g., Cast on Crit) and Spirit reservation system.
  2. Meta-Progression system (cross-run currency, persistent skill trees, permanent unlocks, or `localStorage`/DB saves — state lives strictly in memory).
<!-- AGENT:ANTIGRAVITY:END -->

<!-- AGENT:MUSE:START -->
## [Muse] Implementation & Tooling Notes
- Verification commands: `npm run typecheck`, `npm test`, `npm run build`.
- Preserve `tsconfig.json` strictness (`strict: true`, `noUncheckedIndexedAccess: true`).
<!-- AGENT:MUSE:END -->
