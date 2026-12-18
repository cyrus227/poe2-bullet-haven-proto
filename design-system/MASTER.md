# Design System Master (`design-system/MASTER.md`)

> Single source of truth for UI/UX across Antigravity and Muse. Both agents MUST load their `frontend-design` skill and follow this file for all frontend/UI tasks. Keep concise and token-driven.

## 1. Aesthetic Direction
- **Tone / Style**: Utilitarian Pixel Telemetry HUD (Theme-Agnostic Prototype). Do NOT invent fantasy/sci-fi lore, ornate frames, or decorative themes during prototyping.
- **Target Audience & Purpose**: Game design prototype HUD and PoE 2 Skill Gem socket inspector built for instant state legibility over a dark crisp-pixel Bullet Haven arena.
- **Signature Visual Detail**: Instant Kiss-Curse Stat Delta Inspector — every support gem hover or socket change surfaces crisp tabular `Base -> Final (±Delta)` numbers and active `[Tag]` pills with high-contrast semantic coloring.

## 2. Color Tokens (CSS Variables / Theme)
| Token | Value | Usage |
| :--- | :--- | :--- |
| `--bg-arena` | `#0B0D12` | Arena backdrop / canvas clear color |
| `--bg-panel` | `rgba(17, 20, 28, 0.94)` | Skills panel, level-up modal, sandbox drawer |
| `--bg-slot` | `#1A1F2B` | Socket slot & gem card resting surface |
| `--bg-slot-hover` | `#252C3D` | Interactive hover / valid drop target surface |
| `--text-primary` | `#F3F4F6` | Primary labels & stat values (WCAG AA+) |
| `--text-muted` | `#9CA3AF` | Secondary hints, base values, shortcut keys |
| `--border-hairline` | `#2E374B` | 1px crisp structural borders (sharp `2px` max radius) |
| `--accent-active` | `#38BDF8` | Active skill highlight, focus-visible ring, selected gem |
| `--delta-buff` | `#34D399` | Positive stat delta / valid tag match (`More` / `+Proj`) |
| `--delta-curse` | `#F87171` | Kiss-curse penalty / invalid socket reason (`Less` / mismatch) |
| `--accent-xp` | `#FBBF24` | Level-up choice highlight / Jeweller socket expansion |

## 3. Typography
- **Headings & HUD Labels**: `'JetBrains Mono', 'Cascadia Mono', 'Consolas', ui-monospace, monospace` (`600–700`, tight uppercase tracking `0.04em` for section headers and `[PROTOTYPE]` badge).
- **Body & Descriptions**: `'IBM Plex Sans', 'Segoe UI', system-ui, sans-serif` (`13px–14px`, line-height `1.45`).
- **Numeric Telemetry & Stat Deltas**: Monospace with `font-variant-numeric: tabular-nums` (`12px–14px`) so live DPS/cooldown/projectile deltas never jitter horizontally.

## 4. Layout, Spacing & Motion
- **Canvas Scaling**: Pixel-crisp arena canvas (`image-rendering: pixelated`) filling viewport behind non-blocking corner HUD bars; `Skills Panel [G]` and `PROTOTYPE SANDBOX [~]` dock cleanly without overflowing `1280x720` or narrower viewports.
- **Spacing Rhythm**: Strict `4px` / `8px` grid; sharp tactical corners (`border-radius: 2px`), zero bloated padding.
- **Motion Rules**: Instant or `<= 120ms` crisp state transitions; zero sluggish bounce animations; honor `@media (prefers-reduced-motion: reduce)`.

## 5. Required Component States & Anti-Patterns
- **Required States**: `default`, `hover`, `focus-visible` (`2px solid var(--accent-active)`), `active`, `disabled` (explicitly show *why* a support gem cannot be socketed: `TAG MISMATCH` or `DUPLICATE IN SKILL`), `empty` (empty socket / empty stash placeholder).
- **Forbidden (Anti-AI-Slop & Prototype Guardrails)**:
  - No hardcoded off-palette colors, purple SaaS gradients, glassmorphism blur lag, or pill-rounded generic cards.
  - No per-frame (`60Hz`) DOM innerHTML re-rendering during combat; update DOM nodes only on state/gem events or throttled telemetry ticks (`4Hz`).
  - No lore/theme flavor text; keep every label in clear domain mechanics language.
