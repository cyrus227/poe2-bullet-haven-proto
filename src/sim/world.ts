/**
 * Fixed-timestep (dt = 1/60) zero-per-tick-allocation Bullet Haven world.
 *
 * Consumes `LoadoutState` / `ComputedSkillStats` from `src/core/`; slot
 * stats are precomputed in `createWorld` / `setWorldLoadout`, never per
 * tick. All entity storage, scratch buffers, and events are preallocated
 * TypedArrays. Deterministic seeded RNG only; no Math.random, no DOM /
 * WebGL / Web Audio dependencies.
 */

import { computeSkillStats, createInitialLoadout } from '../core/gem-engine';
import type { ComputedSkillStats, LoadoutState } from '../core/types';
import {
  BehaviorCode,
  EffectKind,
  EnemyArchetype,
  MAX_ENEMIES,
  PickupKind,
  SimEventKind,
  createEffectPool,
  createEnemyPool,
  createPickupPool,
  createProjectilePool,
  createSimEventQueue,
  despawnEffect,
  despawnEnemy,
  despawnPickup,
  despawnProjectile,
  projectileExcludedUid,
  pushSimEvent,
  recordProjectileHit,
  spawnEffect,
  spawnPickup,
  spawnProjectile,
  type EffectPool,
  type EnemyPool,
  type PickupPool,
  type ProjectilePool,
  type SimEventQueue,
} from './pools';
import { ARENA_HALF_SIZE, SpatialHashGrid } from './spatial-grid';
import { nextWorldRandom, stepWaveDirector } from './wave-director';

export const FIXED_DT = 1 / 60;
export const DEFAULT_AUTO_AIM_RANGE = 900;
const ARC_RANGE = 420;
const ARC_HOP_RADIUS = 260;
const CHAIN_JUMP_RADIUS = 280;
const BLAST_RANGE = 360;
const FORK_ANGLE_RAD = (35 * Math.PI) / 180;
const MAX_ENEMY_RADIUS = 24;

export type AimMode = 'auto' | 'cursor';

export interface PlayerState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  hp: number;
  maxHp: number;
  moveSpeed: number;
  invulnTimer: number;
  pickupRadius: number;
  xp: number;
  level: number;
  xpToNextLevel: number;
  pendingLevelUps: number;
  pendingJewellerDrops: number;
  kills: number;
  aimMode: AimMode;
}

export interface WorldInput {
  moveX: number;
  moveY: number;
  aimWorldX: number;
  aimWorldY: number;
  aimMode?: AimMode;
}

export interface WorldState {
  seed: number;
  rngState: number;
  tick: number;
  elapsedSec: number;
  player: PlayerState;
  loadout: LoadoutState;
  slotStats: (ComputedSkillStats | null)[];
  slotCooldowns: Float32Array;
  autoAimRange: number;
  waveDirectorEnabled: boolean;
  waveSpawnTimer: number;
  eliteSpawnTimer: number;
  projectiles: ProjectilePool;
  enemies: EnemyPool;
  pickups: PickupPool;
  effects: EffectPool;
  events: SimEventQueue;
  grid: SpatialHashGrid;
  /** Preallocated query scratch; never resized in the hot path. */
  scratch: Int32Array;
  arcHitUids: Int32Array;
}

export function createWorld(
  options: {
    seed?: number;
    loadout?: LoadoutState;
    waveDirectorEnabled?: boolean;
    aimMode?: AimMode;
    autoAimRange?: number;
  } = {},
): WorldState {
  const seed = (options.seed ?? 1) >>> 0;
  const world: WorldState = {
    seed,
    rngState: seed,
    tick: 0,
    elapsedSec: 0,
    player: {
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      radius: 12,
      hp: 100,
      maxHp: 100,
      moveSpeed: 190,
      invulnTimer: 0,
      pickupRadius: 72,
      xp: 0,
      level: 1,
      xpToNextLevel: 5,
      pendingLevelUps: 0,
      pendingJewellerDrops: 0,
      kills: 0,
      aimMode: options.aimMode ?? 'auto',
    },
    loadout: options.loadout ?? createInitialLoadout('kinetic_bolt'),
    slotStats: [null, null, null, null],
    slotCooldowns: new Float32Array(4),
    autoAimRange: options.autoAimRange ?? DEFAULT_AUTO_AIM_RANGE,
    waveDirectorEnabled: options.waveDirectorEnabled ?? true,
    waveSpawnTimer: 0,
    eliteSpawnTimer: 0,
    projectiles: createProjectilePool(),
    enemies: createEnemyPool(),
    pickups: createPickupPool(),
    effects: createEffectPool(),
    events: createSimEventQueue(),
    grid: new SpatialHashGrid(),
    scratch: new Int32Array(MAX_ENEMIES),
    arcHitUids: new Int32Array(64),
  };
  setWorldLoadout(world, world.loadout);
  return world;
}

/** Precomputes per-slot stats; called on loadout change, not per tick. */
export function setWorldLoadout(world: WorldState, loadout: LoadoutState): void {
  world.loadout = loadout;
  for (let i = 0; i < world.slotStats.length; i += 1) {
    const slot = loadout.slots[i];
    world.slotStats[i] = slot ? computeSkillStats(slot) : null;
    if ((world.slotCooldowns[i] ?? 0) < 0) world.slotCooldowns[i] = 0;
  }
}

// ---------------------------------------------------------------------------
// Damage / death / drops
// ---------------------------------------------------------------------------

function spawnPickupAt(
  world: WorldState,
  kind: number,
  x: number,
  y: number,
  value: number,
): void {
  const index = spawnPickup(world.pickups);
  if (index === -1) return;
  world.pickups.kind[index] = kind;
  world.pickups.x[index] = x;
  world.pickups.y[index] = y;
  world.pickups.value[index] = value;
  world.pickups.radius[index] = kind === PickupKind.XP_LARGE ? 11 : 8;
}

function damageEnemy(world: WorldState, index: number, damage: number): void {
  const enemies = world.enemies;
  if (!enemies.alive[index]) return;
  enemies.hp[index] = (enemies.hp[index] ?? 0) - damage;
  enemies.hitFlashTimer[index] = 0.08;
  pushSimEvent(
    world.events,
    SimEventKind.HIT,
    enemies.x[index] ?? 0,
    enemies.y[index] ?? 0,
    damage,
    enemies.uid[index] ?? -1,
    0,
  );
  if ((enemies.hp[index] ?? 0) > 0) return;

  const x = enemies.x[index] ?? 0;
  const y = enemies.y[index] ?? 0;
  const archetype = enemies.archetype[index] ?? 0;
  const xpReward = enemies.xpReward[index] ?? 0;
  despawnEnemy(enemies, index);
  world.player.kills += 1;
  pushSimEvent(world.events, SimEventKind.KILL, x, y, xpReward, archetype, 0);
  if (xpReward > 0) {
    spawnPickupAt(
      world,
      xpReward >= 10 ? PickupKind.XP_LARGE : PickupKind.XP_SMALL,
      x,
      y,
      xpReward,
    );
  }
  if (archetype === EnemyArchetype.ELITE) {
    if (nextWorldRandom(world) < 0.5) {
      spawnPickupAt(world, PickupKind.HEAL_ORB, x + 18, y, 25);
    }
    if (nextWorldRandom(world) < 0.35) {
      spawnPickupAt(world, PickupKind.JEWELLER_DROP, x - 18, y, 1);
    }
  }
}

function spawnEffectAt(
  world: WorldState,
  kind: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  radius: number,
  ttl: number,
  colorCode: number,
): void {
  const index = spawnEffect(world.effects);
  if (index === -1) return;
  const effects = world.effects;
  effects.kind[index] = kind;
  effects.x0[index] = x0;
  effects.y0[index] = y0;
  effects.x1[index] = x1;
  effects.y1[index] = y1;
  effects.radius[index] = radius;
  effects.ttl[index] = ttl;
  effects.maxTtl[index] = ttl;
  effects.colorCode[index] = colorCode;
}

/** Damages every alive enemy within radius of (x, y); returns hit count. */
function damageEnemiesInCircle(
  world: WorldState,
  x: number,
  y: number,
  radius: number,
  damage: number,
  excludeUid: number,
): number {
  const count = world.grid.queryCircle(x, y, radius + MAX_ENEMY_RADIUS, world.scratch);
  let hits = 0;
  for (let i = 0; i < count; i += 1) {
    const index = world.scratch[i] ?? -1;
    if (index < 0 || !world.enemies.alive[index]) continue;
    if ((world.enemies.uid[index] ?? -1) === excludeUid) continue;
    const dx = (world.enemies.x[index] ?? 0) - x;
    const dy = (world.enemies.y[index] ?? 0) - y;
    const reach = radius + (world.enemies.radius[index] ?? 0);
    if (dx * dx + dy * dy <= reach * reach) {
      damageEnemy(world, index, damage);
      hits += 1;
    }
  }
  return hits;
}

// ---------------------------------------------------------------------------
// Firing
// ---------------------------------------------------------------------------

function behaviorCodeOf(behavior: ComputedSkillStats['behavior']): number {
  if (behavior === 'arc') return BehaviorCode.ARC;
  if (behavior === 'blast') return BehaviorCode.BLAST;
  if (behavior === 'orbit') return BehaviorCode.ORBIT;
  if (behavior === 'barrage') return BehaviorCode.BARRAGE;
  return BehaviorCode.BOLT;
}

function fireLinearProjectiles(
  world: WorldState,
  slotIndex: number,
  stats: ComputedSkillStats,
  aimAngle: number,
): void {
  const count = Math.max(1, Math.floor(stats.projectileCount));
  const isBarrage = stats.behavior === 'barrage';
  const speed = stats.projectileSpeed > 0 ? stats.projectileSpeed : 480;
  const ttl = isBarrage ? 0.55 : Math.max(1.2, stats.durationSec);
  const spreadStep = isBarrage ? 0.18 : 0.12;
  const maxSpread = isBarrage ? 1.4 : 0.9;
  const totalSpread = Math.min(maxSpread, spreadStep * (count - 1));
  for (let i = 0; i < count; i += 1) {
    let angle: number;
    if (stats.fireInNova) {
      angle = aimAngle + (i / count) * Math.PI * 2;
    } else if (count === 1) {
      angle = aimAngle;
    } else {
      angle = aimAngle - totalSpread / 2 + (totalSpread * i) / (count - 1);
    }
    const index = spawnProjectile(world.projectiles);
    if (index === -1) return;
    const pool = world.projectiles;
    pool.x[index] = world.player.x;
    pool.y[index] = world.player.y;
    pool.vx[index] = Math.cos(angle) * speed;
    pool.vy[index] = Math.sin(angle) * speed;
    pool.radius[index] = isBarrage ? 7 : 6;
    pool.damage[index] = stats.damage;
    pool.ttl[index] = ttl;
    pool.behaviorCode[index] = behaviorCodeOf(stats.behavior);
    pool.aoeRadius[index] = stats.aoeRadius;
    pool.pierceLeft[index] = stats.pierceCount;
    pool.chainLeft[index] = stats.chainCount;
    pool.forkLeft[index] = stats.forkOnHit ? 1 : 0;
    pool.sourceSlot[index] = slotIndex;
  }
}

function fireArc(
  world: WorldState,
  slotIndex: number,
  stats: ComputedSkillStats,
  aimAngle: number,
): void {
  const enemies = world.enemies;
  const aimDx = Math.cos(aimAngle);
  const aimDy = Math.sin(aimAngle);
  // Primary: alive enemy within ARC_RANGE ahead of the aim ray, minimizing
  // perpendicular distance to the ray (then distance along it).
  let primary = -1;
  let bestScore = Number.POSITIVE_INFINITY;
  const candidates = world.grid.queryCircle(
    world.player.x,
    world.player.y,
    ARC_RANGE,
    world.scratch,
  );
  for (let i = 0; i < candidates; i += 1) {
    const index = world.scratch[i] ?? -1;
    if (index < 0 || !enemies.alive[index]) continue;
    const dx = (enemies.x[index] ?? 0) - world.player.x;
    const dy = (enemies.y[index] ?? 0) - world.player.y;
    const along = dx * aimDx + dy * aimDy;
    if (along <= 0) continue;
    const perp = Math.abs(dx * aimDy - dy * aimDx);
    const score = perp + along * 0.01;
    if (score < bestScore) {
      bestScore = score;
      primary = index;
    }
  }
  if (primary === -1) return;

  const hitUids = world.arcHitUids;
  hitUids.fill(-1);
  let hitCount = 0;
  let fromX = world.player.x;
  let fromY = world.player.y;
  let current = primary;
  const maxHits = 1 + Math.max(0, stats.chainCount);
  while (current !== -1 && hitCount < maxHits && hitCount < hitUids.length) {
    const uid = enemies.uid[current] ?? -1;
    hitUids[hitCount] = uid;
    hitCount += 1;
    const tx = enemies.x[current] ?? 0;
    const ty = enemies.y[current] ?? 0;
    spawnEffectAt(world, EffectKind.ARC_BEAM, fromX, fromY, tx, ty, 0, 0.18, slotIndex);
    damageEnemy(world, current, stats.damage);
    fromX = tx;
    fromY = ty;
    if (hitCount >= maxHits) break;
    // Next hop: nearest alive enemy not already hit on this cast.
    let next = -1;
    let bestDistSq = Number.POSITIVE_INFINITY;
    const hopCandidates = world.grid.queryCircle(tx, ty, ARC_HOP_RADIUS, world.scratch);
    for (let i = 0; i < hopCandidates; i += 1) {
      const index = world.scratch[i] ?? -1;
      if (index < 0 || !enemies.alive[index]) continue;
      const candidateUid = enemies.uid[index] ?? -1;
      let excluded = false;
      for (let h = 0; h < hitCount; h += 1) {
        if (hitUids[h] === candidateUid) {
          excluded = true;
          break;
        }
      }
      if (excluded) continue;
      const dx = (enemies.x[index] ?? 0) - tx;
      const dy = (enemies.y[index] ?? 0) - ty;
      const distSq = dx * dx + dy * dy;
      if (distSq < bestDistSq) {
        bestDistSq = distSq;
        next = index;
      }
    }
    current = next;
  }
}

function fireBlast(
  world: WorldState,
  slotIndex: number,
  stats: ComputedSkillStats,
  centerX: number,
  centerY: number,
): void {
  const count = Math.max(1, Math.floor(stats.projectileCount));
  const radius = stats.aoeRadius > 0 ? stats.aoeRadius : 60;
  for (let i = 0; i < count; i += 1) {
    let x = centerX;
    let y = centerY;
    if (count > 1) {
      const angle = (i / count) * Math.PI * 2;
      const offset = stats.fireInNova ? 110 : 40;
      x += Math.cos(angle) * offset;
      y += Math.sin(angle) * offset;
    }
    spawnEffectAt(world, EffectKind.BLAST_RING, x, y, x, y, radius, 0.28, slotIndex);
    damageEnemiesInCircle(world, x, y, radius, stats.damage, -1);
  }
}

function fireOrbit(
  world: WorldState,
  slotIndex: number,
  stats: ComputedSkillStats,
): void {
  const count = Math.max(1, Math.floor(stats.projectileCount));
  const ttl = stats.durationSec > 0 ? stats.durationSec : 3;
  for (let i = 0; i < count; i += 1) {
    const index = spawnProjectile(world.projectiles);
    if (index === -1) return;
    const pool = world.projectiles;
    const phase = (i / count) * Math.PI * 2;
    pool.orbitAngle[index] = phase;
    pool.orbitAngularSpeed[index] = 2.4;
    pool.orbitDistance[index] = 84;
    pool.orbitHitCooldown[index] = 0;
    pool.x[index] = world.player.x + Math.cos(phase) * 84;
    pool.y[index] = world.player.y + Math.sin(phase) * 84;
    pool.radius[index] = 12;
    pool.damage[index] = stats.damage;
    pool.ttl[index] = ttl;
    pool.behaviorCode[index] = BehaviorCode.ORBIT;
    pool.aoeRadius[index] = stats.aoeRadius;
    pool.sourceSlot[index] = slotIndex;
  }
}

function fireSlot(
  world: WorldState,
  slotIndex: number,
  stats: ComputedSkillStats,
  aimAngle: number,
  targetX: number,
  targetY: number,
): void {
  pushSimEvent(
    world.events,
    SimEventKind.FIRE,
    world.player.x,
    world.player.y,
    stats.damage,
    slotIndex,
    behaviorCodeOf(stats.behavior),
  );
  if (stats.behavior === 'arc') fireArc(world, slotIndex, stats, aimAngle);
  else if (stats.behavior === 'blast') fireBlast(world, slotIndex, stats, targetX, targetY);
  else if (stats.behavior === 'orbit') fireOrbit(world, slotIndex, stats);
  else fireLinearProjectiles(world, slotIndex, stats, aimAngle);
}

function stepFiring(world: WorldState, input: WorldInput, dt: number): void {
  const player = world.player;
  for (let slotIndex = 0; slotIndex < world.slotStats.length; slotIndex += 1) {
    const stats = world.slotStats[slotIndex];
    if (!stats) continue;
    world.slotCooldowns[slotIndex] = (world.slotCooldowns[slotIndex] ?? 0) - dt;
    if ((world.slotCooldowns[slotIndex] ?? 0) > 0) continue;

    let aimAngle = 0;
    let targetX = input.aimWorldX;
    let targetY = input.aimWorldY;
    if (player.aimMode === 'auto') {
      const range =
        stats.behavior === 'arc' ? Math.min(world.autoAimRange, ARC_RANGE) : world.autoAimRange;
      const nearest = world.grid.findNearestEnemy(
        world.enemies,
        player.x,
        player.y,
        stats.behavior === 'orbit' || stats.fireInNova ? 0 : range,
      );
      const needsTarget = stats.behavior !== 'orbit' && !stats.fireInNova;
      if (needsTarget && nearest === -1) {
        // Hold cooldown at 0: fire immediately when an enemy enters range.
        world.slotCooldowns[slotIndex] = 0;
        continue;
      }
      if (nearest !== -1) {
        targetX = world.enemies.x[nearest] ?? player.x;
        targetY = world.enemies.y[nearest] ?? player.y;
      } else {
        targetX = player.x;
        targetY = player.y;
      }
      aimAngle = Math.atan2(targetY - player.y, targetX - player.x);
    } else {
      const dx = input.aimWorldX - player.x;
      const dy = input.aimWorldY - player.y;
      aimAngle = dx === 0 && dy === 0 ? 0 : Math.atan2(dy, dx);
      if (stats.behavior === 'blast' && !stats.fireInNova) {
        const dist = Math.hypot(dx, dy);
        if (dist > BLAST_RANGE) {
          targetX = player.x + (dx / dist) * BLAST_RANGE;
          targetY = player.y + (dy / dist) * BLAST_RANGE;
        }
      }
    }
    if (stats.behavior === 'blast') {
      if (stats.fireInNova) {
        targetX = player.x;
        targetY = player.y;
      } else if (player.aimMode === 'auto') {
        const dx = targetX - player.x;
        const dy = targetY - player.y;
        const dist = Math.hypot(dx, dy);
        if (dist > BLAST_RANGE) {
          targetX = player.x + (dx / dist) * BLAST_RANGE;
          targetY = player.y + (dy / dist) * BLAST_RANGE;
        }
      }
    }

    fireSlot(world, slotIndex, stats, aimAngle, targetX, targetY);
    world.slotCooldowns[slotIndex] =
      (world.slotCooldowns[slotIndex] ?? 0) + stats.cooldownSec;
    if ((world.slotCooldowns[slotIndex] ?? 0) < 0) {
      world.slotCooldowns[slotIndex] = stats.cooldownSec;
    }
  }
}

// ---------------------------------------------------------------------------
// Projectile updates & hit continuation (Pierce -> Fork -> Chain)
// ---------------------------------------------------------------------------

function resolveProjectileHit(
  world: WorldState,
  projIndex: number,
  enemyIndex: number,
): void {
  const pool = world.projectiles;
  const enemies = world.enemies;
  const struckUid = enemies.uid[enemyIndex] ?? -1;
  const hitX = enemies.x[enemyIndex] ?? 0;
  const hitY = enemies.y[enemyIndex] ?? 0;
  recordProjectileHit(pool, projIndex, struckUid);
  damageEnemy(world, enemyIndex, pool.damage[projIndex] ?? 0);

  if (
    pool.behaviorCode[projIndex] === BehaviorCode.BARRAGE &&
    (pool.aoeRadius[projIndex] ?? 0) > 0
  ) {
    spawnEffectAt(
      world,
      EffectKind.BLAST_RING,
      hitX,
      hitY,
      hitX,
      hitY,
      pool.aoeRadius[projIndex] ?? 0,
      0.22,
      pool.sourceSlot[projIndex] ?? 0,
    );
    damageEnemiesInCircle(
      world,
      hitX,
      hitY,
      pool.aoeRadius[projIndex] ?? 0,
      pool.damage[projIndex] ?? 0,
      struckUid,
    );
  }

  // 1. Pierce: continue straight.
  if ((pool.pierceLeft[projIndex] ?? 0) > 0) {
    pool.pierceLeft[projIndex] = (pool.pierceLeft[projIndex] ?? 0) - 1;
    return;
  }

  // 2. Fork: two children at +/-35 degrees inheriting state + exclusions.
  if ((pool.forkLeft[projIndex] ?? 0) > 0) {
    const parentAngle = Math.atan2(pool.vy[projIndex] ?? 0, pool.vx[projIndex] ?? 0);
    const speed = Math.hypot(pool.vx[projIndex] ?? 0, pool.vy[projIndex] ?? 0);
    for (let side = -1; side <= 1; side += 2) {
      const child = spawnProjectile(pool);
      if (child === -1) break;
      const angle = parentAngle + side * FORK_ANGLE_RAD;
      pool.x[child] = pool.x[projIndex] ?? 0;
      pool.y[child] = pool.y[projIndex] ?? 0;
      pool.vx[child] = Math.cos(angle) * speed;
      pool.vy[child] = Math.sin(angle) * speed;
      pool.radius[child] = pool.radius[projIndex] ?? 6;
      pool.damage[child] = pool.damage[projIndex] ?? 0;
      pool.ttl[child] = pool.ttl[projIndex] ?? 0;
      pool.behaviorCode[child] = pool.behaviorCode[projIndex] ?? BehaviorCode.BOLT;
      pool.aoeRadius[child] = pool.aoeRadius[projIndex] ?? 0;
      pool.chainLeft[child] = pool.chainLeft[projIndex] ?? 0;
      pool.pierceLeft[child] = 0;
      pool.forkLeft[child] = 0;
      pool.sourceSlot[child] = pool.sourceSlot[projIndex] ?? -1;
      pool.hitUid0[child] = pool.hitUid0[projIndex] ?? -1;
      pool.hitUid1[child] = pool.hitUid1[projIndex] ?? -1;
      pool.hitUid2[child] = pool.hitUid2[projIndex] ?? -1;
      pool.hitUid3[child] = pool.hitUid3[projIndex] ?? -1;
      pool.hitUidCursor[child] = pool.hitUidCursor[projIndex] ?? 0;
    }
    despawnProjectile(pool, projIndex);
    return;
  }

  // 3. Chain: redirect to nearest non-excluded enemy within jump radius.
  if ((pool.chainLeft[projIndex] ?? 0) > 0) {
    const next = world.grid.findNearestEnemy(
      enemies,
      pool.x[projIndex] ?? 0,
      pool.y[projIndex] ?? 0,
      CHAIN_JUMP_RADIUS,
      pool.hitUid0[projIndex] ?? -1,
      pool.hitUid1[projIndex] ?? -1,
      pool.hitUid2[projIndex] ?? -1,
      pool.hitUid3[projIndex] ?? -1,
    );
    if (next !== -1) {
      pool.chainLeft[projIndex] = (pool.chainLeft[projIndex] ?? 0) - 1;
      const dx = (enemies.x[next] ?? 0) - (pool.x[projIndex] ?? 0);
      const dy = (enemies.y[next] ?? 0) - (pool.y[projIndex] ?? 0);
      const dist = Math.max(1, Math.hypot(dx, dy));
      const speed = Math.max(
        1,
        Math.hypot(pool.vx[projIndex] ?? 0, pool.vy[projIndex] ?? 0),
      );
      pool.vx[projIndex] = (dx / dist) * speed;
      pool.vy[projIndex] = (dy / dist) * speed;
      const neededTtl = dist / speed + 0.05;
      if ((pool.ttl[projIndex] ?? 0) < neededTtl) pool.ttl[projIndex] = neededTtl;
      return;
    }
  }

  // 4. Otherwise despawn.
  despawnProjectile(pool, projIndex);
}

function stepProjectiles(world: WorldState, dt: number): void {
  const pool = world.projectiles;
  const enemies = world.enemies;
  for (let i = 0; i < pool.capacity; i += 1) {
    if (!pool.alive[i]) continue;
    pool.ttl[i] = (pool.ttl[i] ?? 0) - dt;
    if ((pool.ttl[i] ?? 0) <= 0) {
      despawnProjectile(pool, i);
      continue;
    }

    if (pool.behaviorCode[i] === BehaviorCode.ORBIT) {
      pool.orbitAngle[i] =
        (pool.orbitAngle[i] ?? 0) + (pool.orbitAngularSpeed[i] ?? 0) * dt;
      const angle = pool.orbitAngle[i] ?? 0;
      const distance = pool.orbitDistance[i] ?? 0;
      pool.x[i] = world.player.x + Math.cos(angle) * distance;
      pool.y[i] = world.player.y + Math.sin(angle) * distance;
      pool.orbitHitCooldown[i] = (pool.orbitHitCooldown[i] ?? 0) - dt;
      if ((pool.orbitHitCooldown[i] ?? 0) <= 0) {
        const reach = (pool.radius[i] ?? 0) + (pool.aoeRadius[i] ?? 0);
        const hits = damageEnemiesInCircle(
          world,
          pool.x[i] ?? 0,
          pool.y[i] ?? 0,
          reach,
          pool.damage[i] ?? 0,
          -1,
        );
        if (hits > 0) pool.orbitHitCooldown[i] = 0.25;
      }
      continue;
    }

    pool.x[i] = (pool.x[i] ?? 0) + (pool.vx[i] ?? 0) * dt;
    pool.y[i] = (pool.y[i] ?? 0) + (pool.vy[i] ?? 0) * dt;
    if (
      Math.abs(pool.x[i] ?? 0) > ARENA_HALF_SIZE + 64 ||
      Math.abs(pool.y[i] ?? 0) > ARENA_HALF_SIZE + 64
    ) {
      despawnProjectile(pool, i);
      continue;
    }

    // Nearest colliding, non-excluded enemy.
    const queryRadius = (pool.radius[i] ?? 0) + MAX_ENEMY_RADIUS;
    const candidates = world.grid.queryCircle(
      pool.x[i] ?? 0,
      pool.y[i] ?? 0,
      queryRadius,
      world.scratch,
    );
    let bestEnemy = -1;
    let bestDistSq = Number.POSITIVE_INFINITY;
    for (let c = 0; c < candidates; c += 1) {
      const enemyIndex = world.scratch[c] ?? -1;
      if (enemyIndex < 0 || !enemies.alive[enemyIndex]) continue;
      if (projectileExcludedUid(pool, i, enemies.uid[enemyIndex] ?? -1)) continue;
      const dx = (enemies.x[enemyIndex] ?? 0) - (pool.x[i] ?? 0);
      const dy = (enemies.y[enemyIndex] ?? 0) - (pool.y[i] ?? 0);
      const reach = (pool.radius[i] ?? 0) + (enemies.radius[enemyIndex] ?? 0);
      const distSq = dx * dx + dy * dy;
      if (distSq <= reach * reach && distSq < bestDistSq) {
        bestDistSq = distSq;
        bestEnemy = enemyIndex;
      }
    }
    if (bestEnemy !== -1) resolveProjectileHit(world, i, bestEnemy);
  }
}

// ---------------------------------------------------------------------------
// Enemies, pickups, effects
// ---------------------------------------------------------------------------

function stepEnemies(world: WorldState, dt: number): void {
  const enemies = world.enemies;
  const player = world.player;
  for (let i = 0; i < enemies.capacity; i += 1) {
    if (!enemies.alive[i]) continue;
    if ((enemies.hitFlashTimer[i] ?? 0) > 0) {
      enemies.hitFlashTimer[i] = (enemies.hitFlashTimer[i] ?? 0) - dt;
    }
    const archetype = enemies.archetype[i] ?? 0;
    if (archetype === EnemyArchetype.DUMMY) {
      enemies.vx[i] = 0;
      enemies.vy[i] = 0;
      continue;
    }
    const dx = player.x - (enemies.x[i] ?? 0);
    const dy = player.y - (enemies.y[i] ?? 0);
    const dist = Math.max(1, Math.hypot(dx, dy));
    let speed = enemies.speed[i] ?? 0;
    if (archetype === EnemyArchetype.CHARGER) {
      enemies.aiTimer[i] = (enemies.aiTimer[i] ?? 0) + dt;
      // Periodic burst: 0.6s at 2.2x speed every 2.4s.
      if ((enemies.aiTimer[i] ?? 0) % 2.4 < 0.6) speed *= 2.2;
    }
    enemies.vx[i] = (dx / dist) * speed;
    enemies.vy[i] = (dy / dist) * speed;
    enemies.x[i] = (enemies.x[i] ?? 0) + (enemies.vx[i] ?? 0) * dt;
    enemies.y[i] = (enemies.y[i] ?? 0) + (enemies.vy[i] ?? 0) * dt;

    const contactReach = player.radius + (enemies.radius[i] ?? 0);
    if (
      dist <= contactReach &&
      player.invulnTimer <= 0 &&
      (enemies.contactDamage[i] ?? 0) > 0
    ) {
      player.hp = Math.max(0, player.hp - (enemies.contactDamage[i] ?? 0));
      player.invulnTimer = 0.4;
      pushSimEvent(
        world.events,
        SimEventKind.PLAYER_HURT,
        player.x,
        player.y,
        enemies.contactDamage[i] ?? 0,
        enemies.uid[i] ?? -1,
        0,
      );
    }
  }
}

function gainXp(world: WorldState, amount: number): void {
  const player = world.player;
  player.xp += amount;
  while (player.xp >= player.xpToNextLevel) {
    player.xp -= player.xpToNextLevel;
    player.level += 1;
    player.pendingLevelUps += 1;
    player.xpToNextLevel = Math.round(5 + Math.pow(player.level, 1.6) * 4);
    pushSimEvent(
      world.events,
      SimEventKind.LEVEL_UP,
      player.x,
      player.y,
      player.level,
      player.pendingLevelUps,
      0,
    );
  }
}

function stepPickups(world: WorldState, dt: number): void {
  const pickups = world.pickups;
  const player = world.player;
  for (let i = 0; i < pickups.capacity; i += 1) {
    if (!pickups.alive[i]) continue;
    pickups.ttl[i] = (pickups.ttl[i] ?? 0) - dt;
    if ((pickups.ttl[i] ?? 0) <= 0) {
      despawnPickup(pickups, i);
      continue;
    }
    const dx = player.x - (pickups.x[i] ?? 0);
    const dy = player.y - (pickups.y[i] ?? 0);
    const dist = Math.hypot(dx, dy);
    if (dist <= player.pickupRadius && dist > 0.001) {
      const pull = 420;
      pickups.vx[i] = (dx / dist) * pull;
      pickups.vy[i] = (dy / dist) * pull;
      pickups.x[i] = (pickups.x[i] ?? 0) + (pickups.vx[i] ?? 0) * dt;
      pickups.y[i] = (pickups.y[i] ?? 0) + (pickups.vy[i] ?? 0) * dt;
    }
    const collectReach = player.radius + (pickups.radius[i] ?? 0) + 4;
    if (dist <= collectReach) {
      const kind = pickups.kind[i] ?? 0;
      const value = pickups.value[i] ?? 0;
      despawnPickup(pickups, i);
      pushSimEvent(world.events, SimEventKind.PICKUP, player.x, player.y, value, kind, 0);
      if (kind === PickupKind.XP_SMALL || kind === PickupKind.XP_LARGE) {
        gainXp(world, value);
      } else if (kind === PickupKind.HEAL_ORB) {
        player.hp = Math.min(player.maxHp, player.hp + value);
      } else if (kind === PickupKind.JEWELLER_DROP) {
        player.pendingJewellerDrops += 1;
      }
    }
  }
}

function stepEffects(world: WorldState, dt: number): void {
  const effects = world.effects;
  for (let i = 0; i < effects.capacity; i += 1) {
    if (!effects.alive[i]) continue;
    effects.ttl[i] = (effects.ttl[i] ?? 0) - dt;
    if ((effects.ttl[i] ?? 0) <= 0) despawnEffect(effects, i);
  }
}

// ---------------------------------------------------------------------------
// Main step
// ---------------------------------------------------------------------------

export function stepWorld(
  world: WorldState,
  input: WorldInput,
  dt: number = FIXED_DT,
): void {
  world.events.count = 0;
  world.tick += 1;
  world.elapsedSec += dt;
  const player = world.player;
  if (input.aimMode) player.aimMode = input.aimMode;
  if (player.invulnTimer > 0) player.invulnTimer -= dt;

  // Player movement (normalized, arena-clamped).
  const moveLength = Math.hypot(input.moveX, input.moveY);
  if (moveLength > 0.001) {
    player.vx = (input.moveX / moveLength) * player.moveSpeed;
    player.vy = (input.moveY / moveLength) * player.moveSpeed;
  } else {
    player.vx = 0;
    player.vy = 0;
  }
  const limit = ARENA_HALF_SIZE - player.radius;
  player.x = Math.max(-limit, Math.min(limit, player.x + player.vx * dt));
  player.y = Math.max(-limit, Math.min(limit, player.y + player.vy * dt));

  stepWaveDirector(world, dt);
  stepEnemies(world, dt);
  world.grid.rebuildFromEnemies(world.enemies);
  stepFiring(world, input, dt);
  stepProjectiles(world, dt);
  stepPickups(world, dt);
  stepEffects(world, dt);
}
