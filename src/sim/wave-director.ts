/**
 * Progressive wave spawning (0..300s curve) plus sandbox helpers.
 *
 * All randomness flows through the world's seeded Mulberry32 PRNG; never
 * `Math.random()`. Hot path allocates nothing: spawns write directly into
 * the preallocated enemy pool.
 */

import {
  EnemyArchetype,
  resetEffectPool,
  resetEnemyPool,
  resetPickupPool,
  resetProjectilePool,
  spawnEnemy,
} from './pools';
import { ARENA_HALF_SIZE } from './spatial-grid';
import type { WorldState } from './world';

/** Deterministic Mulberry32 step; advances `world.rngState`. */
export function nextWorldRandom(world: WorldState): number {
  world.rngState = (world.rngState + 0x6d2b79f5) >>> 0;
  let t = world.rngState;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function clampArena(value: number): number {
  const limit = ARENA_HALF_SIZE - 24;
  if (value < -limit) return -limit;
  if (value > limit) return limit;
  return value;
}

/** Spawns one enemy with archetype stats scaled by elapsed time. */
export function spawnEnemyAt(
  world: WorldState,
  archetype: number,
  x: number,
  y: number,
  hpOverride = 0,
): number {
  const enemies = world.enemies;
  const index = spawnEnemy(enemies);
  if (index === -1) return -1;
  const hpScale = 1 + (world.elapsedSec / 60) * 0.35;
  enemies.archetype[index] = archetype;
  enemies.x[index] = clampArena(x);
  enemies.y[index] = clampArena(y);
  enemies.aiTimer[index] = nextWorldRandom(world) * 2;
  if (archetype === EnemyArchetype.CHARGER) {
    enemies.hp[index] = 22 * hpScale;
    enemies.speed[index] = 82;
    enemies.radius[index] = 13;
    enemies.contactDamage[index] = 12;
    enemies.xpReward[index] = 2;
  } else if (archetype === EnemyArchetype.ELITE) {
    enemies.hp[index] = 260 * hpScale;
    enemies.speed[index] = 55;
    enemies.radius[index] = 24;
    enemies.contactDamage[index] = 25;
    enemies.xpReward[index] = 15;
  } else if (archetype === EnemyArchetype.DUMMY) {
    enemies.hp[index] = hpOverride > 0 ? hpOverride : 1000;
    enemies.speed[index] = 0;
    enemies.radius[index] = 16;
    enemies.contactDamage[index] = 0;
    enemies.xpReward[index] = 0;
  } else {
    enemies.hp[index] = 10 * hpScale;
    enemies.speed[index] = 95;
    enemies.radius[index] = 12;
    enemies.contactDamage[index] = 8;
    enemies.xpReward[index] = 1;
  }
  if (hpOverride > 0 && archetype !== EnemyArchetype.DUMMY) {
    enemies.hp[index] = hpOverride;
  }
  enemies.maxHp[index] = enemies.hp[index] ?? 1;
  return index;
}

function spawnOnRing(world: WorldState, archetype: number): void {
  const angle = nextWorldRandom(world) * Math.PI * 2;
  const distance = 420 + nextWorldRandom(world) * 120;
  spawnEnemyAt(
    world,
    archetype,
    world.player.x + Math.cos(angle) * distance,
    world.player.y + Math.sin(angle) * distance,
  );
}

/**
 * Advances natural wave spawning. Respects `world.waveDirectorEnabled`:
 * when false, no natural spawns occur (sandbox / unit testing).
 */
export function stepWaveDirector(world: WorldState, dt: number): void {
  if (!world.waveDirectorEnabled) return;
  const elapsed = world.elapsedSec;
  const progress = Math.min(1, elapsed / 300);

  world.waveSpawnTimer -= dt;
  if (world.waveSpawnTimer <= 0) {
    // Spawn interval tightens 1.2s -> 0.25s; batch grows 1 -> 6.
    const interval = 1.2 - progress * 0.95;
    world.waveSpawnTimer += interval;
    if (world.waveSpawnTimer < 0) world.waveSpawnTimer = interval;
    const batch = 1 + Math.floor(progress * 5);
    for (let i = 0; i < batch; i += 1) {
      if (world.enemies.activeCount >= 600) break;
      let archetype: number = EnemyArchetype.SWARM;
      if (elapsed >= 45 && nextWorldRandom(world) < 0.18 + progress * 0.15) {
        archetype = EnemyArchetype.CHARGER;
      }
      spawnOnRing(world, archetype);
    }
  }

  if (elapsed >= 90) {
    world.eliteSpawnTimer -= dt;
    if (world.eliteSpawnTimer <= 0) {
      world.eliteSpawnTimer = 30;
      spawnOnRing(world, EnemyArchetype.ELITE);
    }
  }
}

// ---------------------------------------------------------------------------
// Sandbox helpers
// ---------------------------------------------------------------------------

export function spawnSandboxDummy(
  world: WorldState,
  x: number,
  y: number,
  hp = 1000,
): number {
  return spawnEnemyAt(world, EnemyArchetype.DUMMY, x, y, hp);
}

export function spawnSandboxSwarm(
  world: WorldState,
  count: number,
  ringRadius = 360,
): number {
  let spawned = 0;
  for (let i = 0; i < count; i += 1) {
    const angle = (i / Math.max(1, count)) * Math.PI * 2;
    const index = spawnEnemyAt(
      world,
      EnemyArchetype.SWARM,
      world.player.x + Math.cos(angle) * ringRadius,
      world.player.y + Math.sin(angle) * ringRadius,
    );
    if (index !== -1) spawned += 1;
  }
  return spawned;
}

export function clearArenaEntities(world: WorldState): void {
  resetProjectilePool(world.projectiles);
  resetEnemyPool(world.enemies);
  resetPickupPool(world.pickups);
  resetEffectPool(world.effects);
  world.grid.clear();
  world.events.count = 0;
}
