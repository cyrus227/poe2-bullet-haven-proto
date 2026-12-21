import { describe, expect, it } from 'vitest';

import {
  createInitialLoadout,
  makeGemInstance,
  socketActiveGem,
  socketSupportGem,
} from '../src/core/gem-engine';
import type { LoadoutState } from '../src/core/types';
import {
  computeRunOutcome,
  createRollingDpsTracker,
  isSimPaused,
  moveActiveGemSlot,
} from '../src/main';
import { previewSupportSocket } from '../src/ui/gem-panel';

function totalGems(loadout: LoadoutState): number {
  let total = loadout.stash.length;
  for (const slot of loadout.slots) {
    if (slot.activeGem) total += 1;
    total += slot.supportGems.filter((gem) => gem !== null).length;
  }
  return total;
}

function allInstanceIds(loadout: LoadoutState): string[] {
  const ids = loadout.stash.map((gem) => gem.instanceId);
  for (const slot of loadout.slots) {
    if (slot.activeGem) ids.push(slot.activeGem.instanceId);
    for (const gem of slot.supportGems) if (gem) ids.push(gem.instanceId);
  }
  return ids;
}

/** Starter kinetic_bolt in slot 0 with one linked scattershot support. */
function starterWithSupport(): LoadoutState {
  let loadout = createInitialLoadout('kinetic_bolt');
  loadout = socketSupportGem(loadout, 0, makeGemInstance('scattershot'));
  return loadout;
}

describe('rolling DPS tracker', () => {
  it('averages hits inside the window and expires old hits', () => {
    const tracker = createRollingDpsTracker();
    expect(tracker.getDps(0, 3)).toBe(0);
    tracker.recordHit(100, 1.0);
    tracker.recordHit(50, 2.0);
    expect(tracker.getDps(2.5, 3.0)).toBe(50);
    expect(tracker.getDps(5.5, 3.0)).toBe(0);
  });

  it('resets to zero', () => {
    const tracker = createRollingDpsTracker(4);
    tracker.recordHit(90, 1);
    tracker.reset();
    expect(tracker.getDps(1, 3)).toBe(0);
  });
});

describe('safe active slot move', () => {
  it('moves to an empty slot without losing or duplicating gems', () => {
    const loadout = starterWithSupport();
    const before = totalGems(loadout);
    const moved = moveActiveGemSlot(loadout, 0, 1);
    expect(moved.slots[0]?.activeGem).toBeNull();
    expect(moved.slots[1]?.activeGem?.defId).toBe('kinetic_bolt');
    expect(totalGems(moved)).toBe(before);
    expect(new Set(allInstanceIds(moved)).size).toBe(before);
    // The linked support returns to the stash via the unsocket-first step.
    expect(moved.stash.some((gem) => gem.defId === 'scattershot')).toBe(true);
  });

  it('moves onto an occupied slot and stashes the displaced gems', () => {
    let loadout = starterWithSupport();
    loadout = socketActiveGem(loadout, 1, makeGemInstance('pulse_blast'));
    loadout = socketSupportGem(loadout, 1, makeGemInstance('magnified_effect'));
    const before = totalGems(loadout);
    const moved = moveActiveGemSlot(loadout, 0, 1);
    expect(moved.slots[0]?.activeGem).toBeNull();
    expect(moved.slots[1]?.activeGem?.defId).toBe('kinetic_bolt');
    expect(totalGems(moved)).toBe(before);
    expect(new Set(allInstanceIds(moved)).size).toBe(before);
    const stashDefIds = moved.stash.map((gem) => gem.defId);
    expect(stashDefIds).toContain('pulse_blast');
    expect(stashDefIds).toContain('magnified_effect');
    expect(stashDefIds).toContain('scattershot');
  });

  it('is a no-op for same-slot and empty-source moves', () => {
    const loadout = starterWithSupport();
    expect(moveActiveGemSlot(loadout, 0, 0)).toBe(loadout);
    expect(moveActiveGemSlot(loadout, 2, 3)).toBe(loadout);
  });
});

describe('support eligibility and preview delta', () => {
  it('previews scattershot kiss-curse on kinetic_bolt', () => {
    const loadout = createInitialLoadout('kinetic_bolt');
    const slot = loadout.slots[0];
    if (!slot) throw new Error('missing slot');
    const preview = previewSupportSocket(slot, makeGemInstance('scattershot'));
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    expect(preview.projectileDelta).toBeGreaterThan(0);
    expect(preview.damageDeltaPct).toBeLessThan(0);
    expect(preview.preview.projectileCount).toBe(preview.current.projectileCount + 2);
  });

  it('rejects a duplicate support in the same skill', () => {
    const loadout = starterWithSupport();
    const slot = loadout.slots[0];
    if (!slot) throw new Error('missing slot');
    const preview = previewSupportSocket(slot, makeGemInstance('scattershot'));
    expect(preview.ok).toBe(false);
    if (preview.ok) return;
    expect(preview.reason).toBe('DUPLICATE_IN_SKILL');
  });

  it('rejects concentrated_effect on a non-AoE kinetic_bolt slot', () => {
    const loadout = createInitialLoadout('kinetic_bolt');
    const slot = loadout.slots[0];
    if (!slot) throw new Error('missing slot');
    const preview = previewSupportSocket(slot, makeGemInstance('concentrated_effect'));
    expect(preview.ok).toBe(false);
    if (preview.ok) return;
    expect(preview.reason).toBe('TAG_MISMATCH');
  });
});

describe('pause and run outcome logic', () => {
  it('pauses while the skills panel is open', () => {
    expect(
      isSimPaused({
        manualPause: false,
        skillsPanelOpen: true,
        levelUpModalOpen: false,
        runOutcome: 'playing',
      }),
    ).toBe(true);
    expect(
      isSimPaused({
        manualPause: false,
        skillsPanelOpen: false,
        levelUpModalOpen: false,
        runOutcome: 'playing',
      }),
    ).toBe(false);
  });

  it('victory at 300s and defeat at 0 hp both pause', () => {
    expect(computeRunOutcome(300, 50)).toBe('victory');
    expect(computeRunOutcome(42, 0)).toBe('defeat');
    expect(computeRunOutcome(42, 50)).toBe('playing');
    for (const runOutcome of ['victory', 'defeat'] as const) {
      expect(
        isSimPaused({
          manualPause: false,
          skillsPanelOpen: false,
          levelUpModalOpen: false,
          runOutcome,
        }),
      ).toBe(true);
    }
  });
});
