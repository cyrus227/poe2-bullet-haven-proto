# PoE 2 Skill Gem System × Bullet Haven (Prototype)

A lightweight, zero-runtime-dependency browser Bullet Haven prototype exploring **Path of Exile 2–style standalone Skill Gem & Kiss-Curse Support Gem linking**.

> **Prototype Status**: Early gameplay & state-model prototype (`SpriteAtlas` WebGL2 pixel batcher + Web Audio multi-channel chiptune synth + `TypedArray` zero-GC simulation). Theme and final artwork are intentionally decoupled during prototyping.

## Development

```bash
npm install
npm run dev        # Start local dev server
npm run typecheck  # Strict TypeScript check
npm test           # Run Vitest unit suite
npm run build      # Production bundle build
```

## Licensing (Split License: Code vs. Assets/IP)

| Scope | License | Details |
| :--- | :--- | :--- |
| **Source Code** (`src/`, `tests/`, configs) | **Apache License 2.0** | See [`LICENSE`](./LICENSE). Includes explicit trademark exclusion (Section 6). |
| **Art, Audio & Licensed IP Assets** (`public/`, external sheets/tracks, IP names/designs) | **Excluded / All Rights Reserved** | See [`LICENSE-ASSETS.md`](./LICENSE-ASSETS.md). Forks and redistributions must not bundle or commercially use restricted/licensed IP assets without separate permission from the rights holders. |

*(Not affiliated with or endorsed by Grinding Gear Games.)*
