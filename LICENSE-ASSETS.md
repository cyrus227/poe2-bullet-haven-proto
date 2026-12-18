# Asset & Intellectual Property License (`LICENSE-ASSETS.md`)

## Split-License Separation

This project separates **software source code** licensing from **artwork, audio, and intellectual property (IP) assets**:

1. **Software Source Code (`LICENSE` — Apache License 2.0)**:
   All engine code, simulation logic, skill-gem math, shaders, audio synthesis engines, tests, and build scripts (`src/`, `tests/`, configuration files) are open source under the **Apache License 2.0**.

2. **Artwork, Audio & Third-Party IP Assets (Excluded from Apache-2.0 — All Rights Reserved / Per-Asset Terms)**:
   - Any non-procedural visual assets (e.g., PNG sprite sheets, tilesets, portraits, logos, UI artwork), non-procedural music/audio files (e.g., `.opus`, `.ogg`, `.wav`, `.xm`, `.mod`, or bespoke tracker scores placed under `public/` or asset directories), and any licensed third-party IP (character names, designs, lore, trademarks, or derivative fan/licensed works) are **NOT** licensed under Apache License 2.0.
   - All rights to third-party intellectual property remain the exclusive property of their respective IP owners and are used solely within the scope of permission granted to this project.
   - **Forks & Redistribution**: If you fork, redistribute, or create derivative works from this repository's source code, you **must remove or replace** all restricted/third-party IP assets unless you have independently obtained written permission from the respective rights holders. The codebase retains procedural placeholder rendering and audio fallbacks (`SpriteAtlas` / `AudioEngine`) so forks remain runnable without proprietary assets.
