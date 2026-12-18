import { describe, expect, it } from 'vitest';
import { ACTIVE_GEMS, SUPPORT_GEMS } from '../src/core/gem-catalog';
import {
  applyLevelUpChoice,
  canSocketSupport,
  computeSkillStats,
  createInitialLoadout,
  expandSlotSockets,
  rollLevelUpChoices,
  socketActiveGem,
  socketSupportGem,
  unsocketActiveGem,
  unsocketSupportGem,
} from '../src/core/gem-engine';
import type { LoadoutState } from '../src/core/types';

function seededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function slot(loadout: LoadoutState, index: number) {
  const found = loadout.slots[index];
  if (!found) throw new Error(`missing slot ${index}`);
  return found;
}

describe('catalog', () => {
  it('defines 5 active archetypes and 9 kiss-curse supports', () => {
    expect(Object.keys(ACTIVE_GEMS)).toHaveLength(5);
    expect(Object.keys(SUPPORT_GEMS)).toHaveLength(9);
    expect(ACTIVE_GEMS['kinetic_bolt']?.tags).toEqual(['Projectile', 'Hit']);
    expect(ACTIVE_GEMS['vortex_orb']?.behavior).toBe('orbit');
    expect(SUPPORT_GEMS['rapid_casting']?.requiredAnyTags).toEqual([]);
  });
});

describe('createInitialLoadout', () => {
  it('creates 4 slots with 2 unlocked support sockets each', () => {
    const loadout = createInitialLoadout();
    expect(loadout.slots).toHaveLength(4);
    for (const [index, s] of loadout.slots.entries()) {
      expect(s.slotIndex).toBe(index);
      expect(s.activeGem).toBeNull();
      expect(s.unlockedSockets).toBe(2);
      expect(s.supportGems).toEqual([null, null]);
    }
    expect(loadout.stash).toEqual([]);
  });

  it('places an optional starter active gem at level 1 in slot 0', () => {
    const loadout = createInitialLoadout('kinetic_bolt');
    expect(slot(loadout, 0).activeGem).toMatchObject({
      defId: 'kinetic_bolt',
      kind: 'active',
      level: 1,
    });
  });
});

describe('canSocketSupport contracts', () => {
  it('rejects a tag mismatch: kinetic_bolt + concentrated_effect', () => {
    const loadout = createInitialLoadout('kinetic_bolt');
    expect(canSocketSupport(slot(loadout, 0), 'concentrated_effect')).toEqual({
      ok: false,
      reason: 'TAG_MISMATCH',
    });
  });

  it('rejects socketing into an empty active slot', () => {
    const loadout = createInitialLoadout();
    expect(canSocketSupport(slot(loadout, 0), 'rapid_casting')).toEqual({
      ok: false,
      reason: 'EMPTY_ACTIVE_SLOT',
    });
  });

  it('allows an empty-requiredAnyTags support on any active skill', () => {
    const loadout = createInitialLoadout('pulse_blast');
    expect(canSocketSupport(slot(loadout, 0), 'rapid_casting')).toEqual({ ok: true });
  });

  it('enforces intra-skill uniqueness but allows cross-skill duplicates', () => {
    let loadout = createInitialLoadout('kinetic_bolt');
    loadout = socketActiveGem(loadout, 1, 'vortex_orb');
    loadout = socketSupportGem(loadout, 0, 'scattershot');

    expect(canSocketSupport(slot(loadout, 0), 'scattershot')).toEqual({
      ok: false,
      reason: 'DUPLICATE_IN_SKILL',
    });
    expect(canSocketSupport(slot(loadout, 1), 'scattershot')).toEqual({ ok: true });

    loadout = socketSupportGem(loadout, 1, 'scattershot');
    const stats0 = computeSkillStats(slot(loadout, 0));
    const stats1 = computeSkillStats(slot(loadout, 1));
    // Both base projectile counts are 1; each independently gains +2.
    expect(stats0?.projectileCount).toBe(3);
    expect(stats1?.projectileCount).toBe(3);
    expect(stats0?.breakdown.projectileCount).toEqual({ base: 1, final: 3, deltaPct: 200 });
  });

  it('rejects a 3rd support when only 2 sockets are unlocked', () => {
    let loadout = createInitialLoadout('kinetic_bolt');
    loadout = socketSupportGem(loadout, 0, 'scattershot');
    loadout = socketSupportGem(loadout, 0, 'pierce');
    expect(canSocketSupport(slot(loadout, 0), 'fork')).toEqual({
      ok: false,
      reason: 'NO_FREE_SOCKET',
    });
  });
});

describe('expandSlotSockets (Jeweller\u2019s Orb)', () => {
  it('expands 2 -> 3 -> 4 -> 5 and rejects at 5', () => {
    let loadout = createInitialLoadout('kinetic_bolt');
    for (const expected of [3, 4, 5]) {
      const result = expandSlotSockets(loadout, 0);
      expect(result.ok).toBe(true);
      if (!result.ok) throw new Error('expected expansion to succeed');
      loadout = result.loadout;
      expect(slot(loadout, 0).unlockedSockets).toBe(expected);
      expect(slot(loadout, 0).supportGems).toHaveLength(expected);
    }
    const capped = expandSlotSockets(loadout, 0);
    expect(capped).toMatchObject({ ok: false, reason: 'MAX_SOCKETS_REACHED' });
    expect(slot(capped.loadout, 0).unlockedSockets).toBe(5);
  });
});

describe('computeSkillStats kiss-curse folding', () => {
  it('folds More/Less multiplicatively, not additively', () => {
    let loadout = createInitialLoadout('vortex_orb');
    const base = computeSkillStats(slot(loadout, 0));
    if (!base) throw new Error('expected stats');

    loadout = socketSupportGem(loadout, 0, 'scattershot');
    loadout = socketSupportGem(loadout, 0, 'concentrated_effect');
    const stats = computeSkillStats(slot(loadout, 0));
    if (!stats) throw new Error('expected stats');

    // -20% More and +40% More: 0.80 * 1.40 = 1.12, not 1.20.
    expect(Math.abs(stats.damage - base.damage * 1.12)).toBeLessThan(1e-6);
    expect(stats.castsPerSec).toBeCloseTo(base.castsPerSec * 0.85, 10);
    expect(stats.cooldownSec).toBeCloseTo(1 / stats.castsPerSec, 10);
    expect(stats.breakdown.damage.deltaPct).toBeCloseTo(12, 6);
  });

  it('folds Increased additively before More multipliers', () => {
    let loadout = createInitialLoadout('vortex_orb');
    const base = computeSkillStats(slot(loadout, 0));
    if (!base) throw new Error('expected stats');

    loadout = socketSupportGem(loadout, 0, 'magnified_effect');
    loadout = socketSupportGem(loadout, 0, 'concentrated_effect');
    const stats = computeSkillStats(slot(loadout, 0));
    if (!stats) throw new Error('expected stats');

    // +40% Increased AoE radius, then -30% More: base * 1.40 * 0.70.
    expect(stats.aoeRadius).toBeCloseTo(base.aoeRadius * 1.4 * 0.7, 10);
  });

  it('returns null for an empty active slot', () => {
    const loadout = createInitialLoadout();
    expect(computeSkillStats(slot(loadout, 0))).toBeNull();
  });

  it('scales active damage and support modifiers deterministically by level', () => {
    const level1 = createInitialLoadout('kinetic_bolt');
    let level2 = applyLevelUpChoice(level1, {
      type: 'level_up_gem',
      kind: 'level_up_gem',
      instanceId: slot(level1, 0).activeGem?.instanceId ?? '',
      defId: 'kinetic_bolt',
      slotIndex: 0,
    });
    const damage1 = computeSkillStats(slot(level1, 0))?.damage ?? 0;
    const damage2 = computeSkillStats(slot(level2, 0))?.damage ?? 0;
    expect(damage2).toBeGreaterThan(damage1);
    expect(damage2 / damage1).toBeCloseTo(1.09, 10);

    level2 = socketSupportGem(level2, 0, 'scattershot');
    const support = slot(level2, 0).supportGems[0];
    if (!support) throw new Error('expected support');
    const levelled = applyLevelUpChoice(level2, {
      type: 'level_up_gem',
      kind: 'level_up_gem',
      instanceId: support.instanceId,
      defId: 'scattershot',
      slotIndex: 0,
      socketIndex: 0,
    });
    const before = computeSkillStats(slot(level2, 0))?.damage ?? 0;
    const after = computeSkillStats(slot(levelled, 0))?.damage ?? 0;
    // Levelling a kiss-curse support softens its damage penalty.
    expect(after).toBeGreaterThan(before);
  });
});

describe('socket / unsocket state transitions', () => {
  it('is immutable: socketing does not mutate the input loadout', () => {
    const before = createInitialLoadout('kinetic_bolt');
    const after = socketSupportGem(before, 0, 'scattershot');
    expect(slot(before, 0).supportGems).toEqual([null, null]);
    expect(slot(after, 0).supportGems[0]).toMatchObject({ defId: 'scattershot' });
  });

  it('returns displaced active and supports to stash on unsocketActiveGem', () => {
    let loadout = createInitialLoadout('kinetic_bolt');
    loadout = socketSupportGem(loadout, 0, 'scattershot');
    loadout = unsocketActiveGem(loadout, 0);
    expect(slot(loadout, 0).activeGem).toBeNull();
    expect(slot(loadout, 0).supportGems).toEqual([null, null]);
    expect(loadout.stash.map((gem) => gem.defId).sort()).toEqual([
      'kinetic_bolt',
      'scattershot',
    ]);
  });

  it('moves a dependent support to stash when its tag-granting support is unsocketed', () => {
    let loadout = createInitialLoadout('kinetic_bolt');
    // nova requires Projectile and grants AoE, which concentrated_effect needs.
    loadout = socketSupportGem(loadout, 0, 'nova');
    expect(canSocketSupport(slot(loadout, 0), 'concentrated_effect')).toEqual({ ok: true });
    loadout = socketSupportGem(loadout, 0, 'concentrated_effect');
    expect(computeSkillStats(slot(loadout, 0))?.tags).toContain('AoE');

    loadout = unsocketSupportGem(loadout, 0, 0);
    expect(slot(loadout, 0).supportGems).toEqual([null, null]);
    expect(loadout.stash.map((gem) => gem.defId).sort()).toEqual([
      'concentrated_effect',
      'nova',
    ]);
  });
});

describe('level-up choices', () => {
  it('is deterministic for a seeded rng', () => {
    const loadout = createInitialLoadout('kinetic_bolt');
    const first = rollLevelUpChoices(loadout, seededRng(42), 3);
    const second = rollLevelUpChoices(loadout, seededRng(42), 3);
    expect(first).toEqual(second);
    expect(first).toHaveLength(3);
  });

  it('never offers jeweller_orb for empty or maxed slots', () => {
    let loadout = createInitialLoadout('kinetic_bolt');
    for (let i = 0; i < 3; i += 1) {
      const result = expandSlotSockets(loadout, 0);
      if (!result.ok) throw new Error('expected expansion to succeed');
      loadout = result.loadout;
    }
    for (let seed = 0; seed < 50; seed += 1) {
      const choices = rollLevelUpChoices(loadout, seededRng(seed), 3);
      expect(choices.some((choice) => choice.type === 'jeweller_orb')).toBe(false);
    }
  });

  it('applies cut_support, jeweller_orb, and cut_active choices', () => {
    let loadout = createInitialLoadout('kinetic_bolt');
    loadout = applyLevelUpChoice(loadout, {
      type: 'cut_support',
      kind: 'cut_support',
      defId: 'pierce',
      slotIndex: 0,
    });
    expect(slot(loadout, 0).supportGems[0]).toMatchObject({ defId: 'pierce', level: 1 });

    loadout = applyLevelUpChoice(loadout, {
      type: 'jeweller_orb',
      kind: 'jeweller_orb',
      slotIndex: 0,
    });
    expect(slot(loadout, 0).unlockedSockets).toBe(3);

    loadout = applyLevelUpChoice(loadout, {
      type: 'cut_active',
      kind: 'cut_active',
      defId: 'chain_arc',
      slotIndex: 1,
    });
    expect(slot(loadout, 1).activeGem).toMatchObject({ defId: 'chain_arc', level: 1 });
  });
});
