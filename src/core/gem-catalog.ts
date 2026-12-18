/**
 * Gem catalog: 5 active archetypes and 9 kiss-curse supports.
 *
 * Level scaling is deterministic:
 * - Active gems gain `damageGrowthPctPerLevel` (+9%) base damage per level
 *   above 1, compounded multiplicatively.
 * - Support percent modifiers improve by +2.5% per level above 1: positive
 *   modifiers grow, negative (curse) modifiers move toward zero. Flat
 *   counts (extra projectiles / chains / pierce) and booleans do not scale.
 */

import type { ActiveGemDef, StatModifiers, SupportGemDef } from './types';

export const ACTIVE_GEMS: Record<string, ActiveGemDef> = {
  kinetic_bolt: {
    id: 'kinetic_bolt',
    name: 'Kinetic Bolt',
    description: 'Fires a single fast projectile.',
    tags: ['Projectile', 'Hit'],
    behavior: 'bolt',
    baseDamage: 12,
    baseCooldownSec: 0.5,
    baseProjectileSpeed: 520,
    baseAoeRadius: 0,
    baseDurationSec: 0,
    baseProjectileCount: 1,
    baseChainCount: 0,
    basePierceCount: 0,
    damageGrowthPctPerLevel: 9,
  },
  chain_arc: {
    id: 'chain_arc',
    name: 'Chain Arc',
    description: 'Arcs to a target and chains to nearby enemies.',
    tags: ['Chain', 'Hit'],
    behavior: 'arc',
    baseDamage: 9,
    baseCooldownSec: 0.65,
    baseProjectileSpeed: 0,
    baseAoeRadius: 0,
    baseDurationSec: 0,
    baseProjectileCount: 1,
    baseChainCount: 3,
    basePierceCount: 0,
    damageGrowthPctPerLevel: 9,
  },
  pulse_blast: {
    id: 'pulse_blast',
    name: 'Pulse Blast',
    description: 'Periodic blast damaging all enemies in radius.',
    tags: ['AoE', 'Hit'],
    behavior: 'blast',
    baseDamage: 18,
    baseCooldownSec: 1.1,
    baseProjectileSpeed: 0,
    baseAoeRadius: 90,
    baseDurationSec: 0,
    baseProjectileCount: 1,
    baseChainCount: 0,
    basePierceCount: 0,
    damageGrowthPctPerLevel: 9,
  },
  vortex_orb: {
    id: 'vortex_orb',
    name: 'Vortex Orb',
    description: 'Slow orbiting orb that damages enemies in radius over time.',
    tags: ['Projectile', 'AoE', 'Duration', 'Hit'],
    behavior: 'orbit',
    baseDamage: 8,
    baseCooldownSec: 1.4,
    baseProjectileSpeed: 180,
    baseAoeRadius: 70,
    baseDurationSec: 3,
    baseProjectileCount: 1,
    baseChainCount: 0,
    basePierceCount: 0,
    damageGrowthPctPerLevel: 9,
  },
  shard_barrage: {
    id: 'shard_barrage',
    name: 'Shard Barrage',
    description: 'Fires a spread of small explosive shards.',
    tags: ['Projectile', 'AoE', 'Hit'],
    behavior: 'barrage',
    baseDamage: 6,
    baseCooldownSec: 0.8,
    baseProjectileSpeed: 480,
    baseAoeRadius: 50,
    baseDurationSec: 0,
    baseProjectileCount: 5,
    baseChainCount: 0,
    basePierceCount: 0,
    damageGrowthPctPerLevel: 9,
  },
};

export const SUPPORT_GEMS: Record<string, SupportGemDef> = {
  scattershot: {
    id: 'scattershot',
    name: 'Scattershot',
    description: '+2 projectiles, 20% less damage, 15% less cast rate.',
    requiredAnyTags: ['Projectile'],
    addedTags: [],
    modifiers: { extraProjectiles: 2, damageMorePct: -20, rateMorePct: -15 },
  },
  chain: {
    id: 'chain',
    name: 'Chain',
    description: '+2 chains, 25% less damage. Grants the Chain tag.',
    requiredAnyTags: ['Projectile', 'Chain'],
    addedTags: ['Chain'],
    modifiers: { extraChains: 2, damageMorePct: -25 },
  },
  pierce: {
    id: 'pierce',
    name: 'Pierce',
    description: '+2 pierce, 10% less damage.',
    requiredAnyTags: ['Projectile'],
    addedTags: [],
    modifiers: { extraPierce: 2, damageMorePct: -10 },
  },
  fork: {
    id: 'fork',
    name: 'Fork',
    description: 'Projectiles fork on hit, 20% less damage.',
    requiredAnyTags: ['Projectile'],
    addedTags: [],
    modifiers: { forkOnHit: true, damageMorePct: -20 },
  },
  nova: {
    id: 'nova',
    name: 'Nova',
    description: 'Fires in a nova, +4 projectiles, 35% less damage. Grants the AoE tag.',
    requiredAnyTags: ['Projectile'],
    addedTags: ['AoE'],
    modifiers: { fireInNova: true, extraProjectiles: 4, damageMorePct: -35 },
  },
  magnified_effect: {
    id: 'magnified_effect',
    name: 'Magnified Effect',
    description: '40% increased AoE radius, 10% less cast rate.',
    requiredAnyTags: ['AoE'],
    addedTags: [],
    modifiers: { aoeRadiusIncreasedPct: 40, rateMorePct: -10 },
  },
  concentrated_effect: {
    id: 'concentrated_effect',
    name: 'Concentrated Effect',
    description: '30% less AoE radius, 40% more damage.',
    requiredAnyTags: ['AoE'],
    addedTags: [],
    modifiers: { aoeRadiusMorePct: -30, damageMorePct: 40 },
  },
  persistence: {
    id: 'persistence',
    name: 'Persistence',
    description: '60% increased duration.',
    requiredAnyTags: ['Duration'],
    addedTags: [],
    modifiers: { durationIncreasedPct: 60 },
  },
  rapid_casting: {
    id: 'rapid_casting',
    name: 'Rapid Casting',
    description: '25% more cast rate, 10% less damage. Supports any skill.',
    requiredAnyTags: [],
    addedTags: [],
    modifiers: { rateMorePct: 25, damageMorePct: -10 },
  },
};

export const ACTIVE_GEM_LIST: ActiveGemDef[] = Object.values(ACTIVE_GEMS);
export const SUPPORT_GEM_LIST: SupportGemDef[] = Object.values(SUPPORT_GEMS);

export function getActiveGemDef(defId: string): ActiveGemDef | undefined {
  return ACTIVE_GEMS[defId];
}

export function getSupportGemDef(defId: string): SupportGemDef | undefined {
  return SUPPORT_GEMS[defId];
}

function clampLevel(level: number): number {
  return Math.max(1, Math.floor(level));
}

/** Level-scaled base damage of an active gem (level >= 1). */
export function scaledActiveDamage(def: ActiveGemDef, level: number): number {
  const levelsAboveOne = clampLevel(level) - 1;
  return def.baseDamage * Math.pow(1 + def.damageGrowthPctPerLevel / 100, levelsAboveOne);
}

const PERCENT_MODIFIER_KEYS = [
  'damageIncreasedPct',
  'damageMorePct',
  'rateIncreasedPct',
  'rateMorePct',
  'projectileSpeedIncreasedPct',
  'aoeRadiusIncreasedPct',
  'aoeRadiusMorePct',
  'durationIncreasedPct',
] as const;

/**
 * Level-scaled modifiers of a support gem (level >= 1). Each percent
 * modifier improves by 2.5% per level above 1: positive values grow,
 * negative values shrink toward zero.
 */
export function scaledSupportModifiers(def: SupportGemDef, level: number): StatModifiers {
  const levelsAboveOne = clampLevel(level) - 1;
  if (levelsAboveOne === 0) return { ...def.modifiers };
  const scaled: StatModifiers = { ...def.modifiers };
  for (const key of PERCENT_MODIFIER_KEYS) {
    const value = scaled[key];
    if (value === undefined || value === 0) continue;
    scaled[key] =
      value > 0
        ? value * (1 + 0.025 * levelsAboveOne)
        : value * Math.max(0, 1 - 0.025 * levelsAboveOne);
  }
  return scaled;
}
