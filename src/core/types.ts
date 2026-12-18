/**
 * Pure PoE 2 Skill Gem & Kiss-Curse Stat Engine types.
 *
 * Zero DOM / WebGL / Web Audio dependencies: this module is shared by the
 * Bullet Haven simulation and the live Skills Panel state inspection.
 */

export const MAX_ACTIVE_SLOTS = 4;
export const INITIAL_SUPPORT_SOCKETS = 2;
export const MAX_SUPPORT_SOCKETS = 5;

export type GemTag = 'Projectile' | 'AoE' | 'Chain' | 'Duration' | 'Hit';

export type SkillBehavior = 'bolt' | 'arc' | 'blast' | 'orbit' | 'barrage';

/**
 * Kiss-curse modifiers contributed by a support gem.
 *
 * `*IncreasedPct` fields are additive: they are summed together and folded
 * as `1 + sum / 100` (clamped to >= 0.05). `*MorePct` fields are
 * multiplicative: each folds sequentially as `product(1 + pct / 100)`.
 * Negative values express the curse side (Reduced / Less).
 */
export interface StatModifiers {
  damageIncreasedPct?: number;
  damageMorePct?: number;
  rateIncreasedPct?: number;
  rateMorePct?: number;
  projectileSpeedIncreasedPct?: number;
  aoeRadiusIncreasedPct?: number;
  aoeRadiusMorePct?: number;
  durationIncreasedPct?: number;
  extraProjectiles?: number;
  extraChains?: number;
  extraPierce?: number;
  forkOnHit?: boolean;
  fireInNova?: boolean;
}

export interface ActiveGemDef {
  id: string;
  name: string;
  description: string;
  tags: GemTag[];
  behavior: SkillBehavior;
  baseDamage: number;
  baseCooldownSec: number;
  baseProjectileSpeed: number;
  baseAoeRadius: number;
  baseDurationSec: number;
  baseProjectileCount: number;
  baseChainCount: number;
  basePierceCount: number;
  /** Multiplicative base-damage growth per level above 1, in percent. */
  damageGrowthPctPerLevel: number;
}

export interface SupportGemDef {
  id: string;
  name: string;
  description: string;
  /**
   * The support can socket iff at least one of these tags is present in the
   * active skill's effective tags (base tags plus `addedTags` from already
   * socketed supports). Empty means it supports any active skill.
   */
  requiredAnyTags: GemTag[];
  /** Tags this support grants to the skill while socketed. */
  addedTags: GemTag[];
  modifiers: StatModifiers;
}

export interface GemInstance {
  instanceId: string;
  defId: string;
  kind: 'active' | 'support';
  level: number;
}

export interface SkillSlotState {
  slotIndex: number;
  activeGem: GemInstance | null;
  unlockedSockets: number;
  /** Length always matches `unlockedSockets`. */
  supportGems: (GemInstance | null)[];
}

export interface LoadoutState {
  slots: SkillSlotState[];
  stash: GemInstance[];
}

export type SocketCheckResult =
  | { ok: true }
  | {
      ok: false;
      reason: 'EMPTY_ACTIVE_SLOT' | 'NO_FREE_SOCKET' | 'TAG_MISMATCH' | 'DUPLICATE_IN_SKILL';
    };

export type ExpandSocketsResult =
  | { ok: true; loadout: LoadoutState }
  | { ok: false; reason: 'MAX_SOCKETS_REACHED'; loadout: LoadoutState };

export interface StatDeltaEntry {
  base: number;
  final: number;
  deltaPct: number;
}

export interface ComputedSkillStats {
  /** Effective tags: base tags plus `addedTags` from socketed supports. */
  tags: GemTag[];
  behavior: SkillBehavior;
  damage: number;
  castsPerSec: number;
  cooldownSec: number;
  projectileSpeed: number;
  aoeRadius: number;
  durationSec: number;
  projectileCount: number;
  chainCount: number;
  pierceCount: number;
  forkOnHit: boolean;
  fireInNova: boolean;
  /** Base -> Final surfacing for the Skills Panel / prototype UI. */
  breakdown: Record<
    'damage' | 'castsPerSec' | 'aoeRadius' | 'durationSec' | 'projectileCount',
    StatDeltaEntry
  >;
}

/**
 * A level-up offer. `type` is the discriminant; `kind` mirrors it for UI
 * code that prefers that field name. Both always carry the same value.
 */
export type LevelUpChoice =
  | { type: 'cut_active'; kind: 'cut_active'; defId: string; slotIndex: number }
  | { type: 'cut_support'; kind: 'cut_support'; defId: string; slotIndex: number }
  | {
      type: 'level_up_gem';
      kind: 'level_up_gem';
      instanceId: string;
      defId: string;
      slotIndex: number;
      /** Support socket index; omitted for the active gem. */
      socketIndex?: number;
    }
  | { type: 'jeweller_orb'; kind: 'jeweller_orb'; slotIndex: number };
