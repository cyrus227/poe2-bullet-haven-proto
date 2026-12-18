/**
 * Pure, immutable PoE 2 Skill Gem & Kiss-Curse Stat Engine.
 *
 * Every state function returns a new `LoadoutState` and never mutates its
 * input. Zero DOM / WebGL / Web Audio dependencies.
 *
 * Locked rules:
 * - 4 active slots; each starts with 2 support sockets, expandable to 5 via
 *   Jeweller's Orbs.
 * - At most 1 instance of the same support within a single active skill;
 *   duplicates across different active skills are allowed.
 * - Tag matching uses effective tags (base tags plus `addedTags` from
 *   socketed supports). Unsocketing a tag-granting support automatically
 *   returns any dependent support that becomes invalid to the stash.
 * - Increased/Reduced fold additively (`1 + sum / 100`, clamped >= 0.05);
 *   More/Less fold multiplicatively (`product(1 + pct / 100)`).
 */

import {
  ACTIVE_GEM_LIST,
  SUPPORT_GEM_LIST,
  getActiveGemDef,
  getSupportGemDef,
  scaledActiveDamage,
  scaledSupportModifiers,
} from './gem-catalog';
import {
  INITIAL_SUPPORT_SOCKETS,
  MAX_ACTIVE_SLOTS,
  MAX_SUPPORT_SOCKETS,
  type ComputedSkillStats,
  type ExpandSocketsResult,
  type GemInstance,
  type GemTag,
  type LevelUpChoice,
  type LoadoutState,
  type SkillSlotState,
  type SocketCheckResult,
  type StatDeltaEntry,
  type StatModifiers,
} from './types';

export {
  INITIAL_SUPPORT_SOCKETS,
  MAX_ACTIVE_SLOTS,
  MAX_SUPPORT_SOCKETS,
} from './types';

// ---------------------------------------------------------------------------
// Instances & initial state
// ---------------------------------------------------------------------------

/** Creates a gem instance; kind is inferred from the catalog. */
export function makeGemInstance(
  defId: string,
  options: { level?: number; instanceId?: string } = {},
): GemInstance {
  const kind = getActiveGemDef(defId) ? 'active' : 'support';
  return {
    instanceId: options.instanceId ?? `${defId}#1`,
    defId,
    kind,
    level: Math.max(1, Math.floor(options.level ?? 1)),
  };
}

function emptySlot(slotIndex: number): SkillSlotState {
  return {
    slotIndex,
    activeGem: null,
    unlockedSockets: INITIAL_SUPPORT_SOCKETS,
    supportGems: Array.from({ length: INITIAL_SUPPORT_SOCKETS }, () => null),
  };
}

export function createInitialLoadout(starterActiveId?: string): LoadoutState {
  const slots = Array.from({ length: MAX_ACTIVE_SLOTS }, (_, index) => emptySlot(index));
  if (starterActiveId && getActiveGemDef(starterActiveId)) {
    const first = slots[0];
    if (first) first.activeGem = makeGemInstance(starterActiveId);
  }
  return { slots, stash: [] };
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function cloneSlot(slot: SkillSlotState): SkillSlotState {
  return {
    ...slot,
    activeGem: slot.activeGem ? { ...slot.activeGem } : null,
    supportGems: slot.supportGems.map((gem) => (gem ? { ...gem } : null)),
  };
}

function cloneLoadout(loadout: LoadoutState): LoadoutState {
  return {
    slots: loadout.slots.map(cloneSlot),
    stash: loadout.stash.map((gem) => ({ ...gem })),
  };
}

function allInstances(loadout: LoadoutState): GemInstance[] {
  const instances: GemInstance[] = [...loadout.stash];
  for (const slot of loadout.slots) {
    if (slot.activeGem) instances.push(slot.activeGem);
    for (const gem of slot.supportGems) if (gem) instances.push(gem);
  }
  return instances;
}

/** Deterministic unique instance id for a newly cut gem. */
function nextInstanceId(loadout: LoadoutState, defId: string): string {
  const taken = new Set(allInstances(loadout).map((gem) => gem.instanceId));
  let suffix = 1;
  while (taken.has(`${defId}#${suffix}`)) suffix += 1;
  return `${defId}#${suffix}`;
}

function resolveInstance(
  loadout: LoadoutState,
  gem: GemInstance | string,
): GemInstance {
  if (typeof gem !== 'string') return { ...gem };
  return makeGemInstance(gem, { instanceId: nextInstanceId(loadout, gem) });
}

function removeFromStash(loadout: LoadoutState, instanceId: string): void {
  loadout.stash = loadout.stash.filter((gem) => gem.instanceId !== instanceId);
}

function pushToStash(loadout: LoadoutState, gem: GemInstance): void {
  if (!loadout.stash.some((entry) => entry.instanceId === gem.instanceId)) {
    loadout.stash.push({ ...gem });
  }
}

/** Effective tags of a slot: base tags plus socketed supports' addedTags. */
export function getEffectiveTags(slot: SkillSlotState): GemTag[] {
  if (!slot.activeGem) return [];
  const def = getActiveGemDef(slot.activeGem.defId);
  if (!def) return [];
  const tags: GemTag[] = [...def.tags];
  for (const gem of slot.supportGems) {
    if (!gem) continue;
    const supportDef = getSupportGemDef(gem.defId);
    if (!supportDef) continue;
    for (const tag of supportDef.addedTags) {
      if (!tags.includes(tag)) tags.push(tag);
    }
  }
  return tags;
}

function tagsSatisfy(requiredAnyTags: GemTag[], effectiveTags: GemTag[]): boolean {
  return (
    requiredAnyTags.length === 0 ||
    requiredAnyTags.some((tag) => effectiveTags.includes(tag))
  );
}

/**
 * Re-validates socketed supports after a removal. Any support whose tag
 * requirement is no longer met by the remaining supports is returned to
 * the stash; repeats until stable so chained dependencies unwind fully.
 */
function pruneInvalidSupports(loadout: LoadoutState, slot: SkillSlotState): void {
  let changed = true;
  while (changed) {
    changed = false;
    const effectiveTags = getEffectiveTags(slot);
    slot.supportGems = slot.supportGems.map((gem) => {
      if (!gem) return null;
      const def = getSupportGemDef(gem.defId);
      if (def && !tagsSatisfy(def.requiredAnyTags, effectiveTags)) {
        pushToStash(loadout, gem);
        changed = true;
        return null;
      }
      return gem;
    });
  }
}

// ---------------------------------------------------------------------------
// Socket checks & transitions
// ---------------------------------------------------------------------------

export function canSocketSupport(
  slot: SkillSlotState,
  supportDefId: string,
): SocketCheckResult {
  if (!slot.activeGem) return { ok: false, reason: 'EMPTY_ACTIVE_SLOT' };
  if (!slot.supportGems.some((gem) => gem === null)) {
    return { ok: false, reason: 'NO_FREE_SOCKET' };
  }
  const def = getSupportGemDef(supportDefId);
  if (!def || !tagsSatisfy(def.requiredAnyTags, getEffectiveTags(slot))) {
    return { ok: false, reason: 'TAG_MISMATCH' };
  }
  if (slot.supportGems.some((gem) => gem?.defId === supportDefId)) {
    return { ok: false, reason: 'DUPLICATE_IN_SKILL' };
  }
  return { ok: true };
}

/**
 * Sockets an active gem (instance or defId) into a slot. Any displaced
 * active gem and its supports return cleanly to the stash.
 */
export function socketActiveGem(
  loadout: LoadoutState,
  slotIndex: number,
  gem: GemInstance | string,
): LoadoutState {
  const next = cloneLoadout(loadout);
  const slot = next.slots[slotIndex];
  if (!slot) return next;
  const instance = resolveInstance(next, gem);
  if (!getActiveGemDef(instance.defId)) return next;
  removeFromStash(next, instance.instanceId);
  if (slot.activeGem && slot.activeGem.instanceId !== instance.instanceId) {
    pushToStash(next, slot.activeGem);
  }
  for (const support of slot.supportGems) {
    if (support) pushToStash(next, support);
  }
  slot.activeGem = { ...instance, kind: 'active' };
  slot.supportGems = Array.from({ length: slot.unlockedSockets }, () => null);
  return next;
}

/** Unsockets the active gem; it and its supports return to the stash. */
export function unsocketActiveGem(
  loadout: LoadoutState,
  slotIndex: number,
): LoadoutState {
  const next = cloneLoadout(loadout);
  const slot = next.slots[slotIndex];
  if (!slot || !slot.activeGem) return next;
  pushToStash(next, slot.activeGem);
  for (const support of slot.supportGems) {
    if (support) pushToStash(next, support);
  }
  slot.activeGem = null;
  slot.supportGems = Array.from({ length: slot.unlockedSockets }, () => null);
  return next;
}

/**
 * Sockets a support gem (instance or defId) into the first free socket.
 * Returns the loadout unchanged when `canSocketSupport` rejects it.
 */
export function socketSupportGem(
  loadout: LoadoutState,
  slotIndex: number,
  gem: GemInstance | string,
): LoadoutState {
  const next = cloneLoadout(loadout);
  const slot = next.slots[slotIndex];
  if (!slot) return next;
  const instance = resolveInstance(next, gem);
  if (!canSocketSupport(slot, instance.defId).ok) return next;
  const freeIndex = slot.supportGems.findIndex((entry) => entry === null);
  if (freeIndex === -1) return next;
  removeFromStash(next, instance.instanceId);
  slot.supportGems[freeIndex] = { ...instance, kind: 'support' };
  return next;
}

/**
 * Unsockets a support by socket index or instanceId, returning it to the
 * stash. Dependents invalidated by losing a granted tag follow it.
 */
export function unsocketSupportGem(
  loadout: LoadoutState,
  slotIndex: number,
  socketIndexOrInstanceId: number | string,
): LoadoutState {
  const next = cloneLoadout(loadout);
  const slot = next.slots[slotIndex];
  if (!slot) return next;
  const socketIndex =
    typeof socketIndexOrInstanceId === 'number'
      ? socketIndexOrInstanceId
      : slot.supportGems.findIndex((gem) => gem?.instanceId === socketIndexOrInstanceId);
  const gem = slot.supportGems[socketIndex];
  if (!gem) return next;
  slot.supportGems[socketIndex] = null;
  pushToStash(next, gem);
  pruneInvalidSupports(next, slot);
  return next;
}

/** Jeweller's Orb: unlocks one more support socket, up to 5. */
export function expandSlotSockets(
  loadout: LoadoutState,
  slotIndex: number,
): ExpandSocketsResult {
  const next = cloneLoadout(loadout);
  const slot = next.slots[slotIndex];
  if (!slot || slot.unlockedSockets >= MAX_SUPPORT_SOCKETS) {
    return { ok: false, reason: 'MAX_SOCKETS_REACHED', loadout: next };
  }
  slot.unlockedSockets += 1;
  while (slot.supportGems.length < slot.unlockedSockets) slot.supportGems.push(null);
  return { ok: true, loadout: next };
}

// ---------------------------------------------------------------------------
// Stat computation
// ---------------------------------------------------------------------------

function additiveFactor(sumIncreasedPct: number): number {
  return Math.max(0.05, 1 + sumIncreasedPct / 100);
}

function multiplicativeFactor(morePcts: number[]): number {
  return morePcts.reduce((product, pct) => product * (1 + pct / 100), 1);
}

function deltaEntry(base: number, final: number): StatDeltaEntry {
  return {
    base,
    final,
    deltaPct: base === 0 ? (final === 0 ? 0 : 100) : (final / base - 1) * 100,
  };
}

export function computeSkillStats(slot: SkillSlotState): ComputedSkillStats | null {
  if (!slot.activeGem) return null;
  const def = getActiveGemDef(slot.activeGem.defId);
  if (!def) return null;

  const modifiers: StatModifiers[] = [];
  for (const gem of slot.supportGems) {
    if (!gem) continue;
    const supportDef = getSupportGemDef(gem.defId);
    if (supportDef) modifiers.push(scaledSupportModifiers(supportDef, gem.level));
  }
  const sum = (key: keyof StatModifiers): number =>
    modifiers.reduce((total, entry) => total + (Number(entry[key]) || 0), 0);
  const morePcts = (key: keyof StatModifiers): number[] =>
    modifiers
      .map((entry) => entry[key])
      .filter((value): value is number => typeof value === 'number');

  const baseDamage = scaledActiveDamage(def, slot.activeGem.level);
  const damage =
    baseDamage *
    additiveFactor(sum('damageIncreasedPct')) *
    multiplicativeFactor(morePcts('damageMorePct'));

  const baseCastsPerSec = 1 / def.baseCooldownSec;
  const castsPerSec =
    baseCastsPerSec *
    additiveFactor(sum('rateIncreasedPct')) *
    multiplicativeFactor(morePcts('rateMorePct'));

  const projectileSpeed =
    def.baseProjectileSpeed * additiveFactor(sum('projectileSpeedIncreasedPct'));
  const aoeRadius =
    def.baseAoeRadius *
    additiveFactor(sum('aoeRadiusIncreasedPct')) *
    multiplicativeFactor(morePcts('aoeRadiusMorePct'));
  const durationSec =
    def.baseDurationSec * additiveFactor(sum('durationIncreasedPct'));

  const projectileCount = Math.max(0, def.baseProjectileCount + sum('extraProjectiles'));
  const chainCount = Math.max(0, def.baseChainCount + sum('extraChains'));
  const pierceCount = Math.max(0, def.basePierceCount + sum('extraPierce'));

  return {
    tags: getEffectiveTags(slot),
    behavior: def.behavior,
    damage,
    castsPerSec,
    cooldownSec: 1 / castsPerSec,
    projectileSpeed,
    aoeRadius,
    durationSec,
    projectileCount,
    chainCount,
    pierceCount,
    forkOnHit: modifiers.some((entry) => entry.forkOnHit === true),
    fireInNova: modifiers.some((entry) => entry.fireInNova === true),
    breakdown: {
      damage: deltaEntry(baseDamage, damage),
      castsPerSec: deltaEntry(baseCastsPerSec, castsPerSec),
      aoeRadius: deltaEntry(def.baseAoeRadius, aoeRadius),
      durationSec: deltaEntry(def.baseDurationSec, durationSec),
      projectileCount: deltaEntry(def.baseProjectileCount, projectileCount),
    },
  };
}

// ---------------------------------------------------------------------------
// Level-up choices
// ---------------------------------------------------------------------------

export function rollLevelUpChoices(
  loadout: LoadoutState,
  rng: () => number,
  count = 3,
): LevelUpChoice[] {
  const pool: LevelUpChoice[] = [];

  for (const slot of loadout.slots) {
    if (!slot.activeGem) {
      for (const def of ACTIVE_GEM_LIST) {
        pool.push({
          type: 'cut_active',
          kind: 'cut_active',
          defId: def.id,
          slotIndex: slot.slotIndex,
        });
      }
      continue;
    }
    pool.push({
      type: 'level_up_gem',
      kind: 'level_up_gem',
      instanceId: slot.activeGem.instanceId,
      defId: slot.activeGem.defId,
      slotIndex: slot.slotIndex,
    });
    slot.supportGems.forEach((gem, socketIndex) => {
      if (!gem) return;
      pool.push({
        type: 'level_up_gem',
        kind: 'level_up_gem',
        instanceId: gem.instanceId,
        defId: gem.defId,
        slotIndex: slot.slotIndex,
        socketIndex,
      });
    });
    for (const def of SUPPORT_GEM_LIST) {
      if (canSocketSupport(slot, def.id).ok) {
        pool.push({
          type: 'cut_support',
          kind: 'cut_support',
          defId: def.id,
          slotIndex: slot.slotIndex,
        });
      }
    }
    // Jeweller's Orb is never offered on empty or maxed slots; other
    // choices always exist, so no fallback offer is needed.
    if (slot.unlockedSockets < MAX_SUPPORT_SOCKETS) {
      pool.push({
        type: 'jeweller_orb',
        kind: 'jeweller_orb',
        slotIndex: slot.slotIndex,
      });
    }
  }

  // Deterministic Fisher-Yates shuffle driven by the caller's rng.
  const shuffled = [...pool];
  for (let i = shuffled.length - 1; i > 0; i -= 1) {
    const roll = Math.min(0.999999, Math.max(0, rng()));
    const j = Math.floor(roll * (i + 1));
    const a = shuffled[i];
    const b = shuffled[j];
    if (a && b) {
      shuffled[i] = b;
      shuffled[j] = a;
    }
  }

  // Prefer distinct choice types first, then fill from the remainder.
  const picked: LevelUpChoice[] = [];
  const seenTypes = new Set<string>();
  for (const choice of shuffled) {
    if (picked.length >= count) break;
    if (seenTypes.has(choice.type)) continue;
    seenTypes.add(choice.type);
    picked.push(choice);
  }
  for (const choice of shuffled) {
    if (picked.length >= count) break;
    if (!picked.includes(choice)) picked.push(choice);
  }
  return picked;
}

export function applyLevelUpChoice(
  loadout: LoadoutState,
  choice: LevelUpChoice,
): LoadoutState {
  switch (choice.type) {
    case 'cut_active': {
      const slot = loadout.slots[choice.slotIndex];
      if (slot && !slot.activeGem) {
        return socketActiveGem(loadout, choice.slotIndex, choice.defId);
      }
      const next = cloneLoadout(loadout);
      pushToStash(
        next,
        makeGemInstance(choice.defId, {
          instanceId: nextInstanceId(next, choice.defId),
        }),
      );
      return next;
    }
    case 'cut_support': {
      const slot = loadout.slots[choice.slotIndex];
      if (slot && canSocketSupport(slot, choice.defId).ok) {
        return socketSupportGem(loadout, choice.slotIndex, choice.defId);
      }
      const next = cloneLoadout(loadout);
      pushToStash(
        next,
        makeGemInstance(choice.defId, {
          instanceId: nextInstanceId(next, choice.defId),
        }),
      );
      return next;
    }
    case 'level_up_gem': {
      const next = cloneLoadout(loadout);
      for (const gem of allInstances(next)) {
        if (gem.instanceId === choice.instanceId) gem.level += 1;
      }
      return next;
    }
    case 'jeweller_orb':
      return expandSlotSockets(loadout, choice.slotIndex).loadout;
  }
}
