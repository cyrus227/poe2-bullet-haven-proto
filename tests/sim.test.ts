import { describe, expect, it } from 'vitest';
import {
  createInitialLoadout,
  socketActiveGem,
  socketSupportGem,
} from '../src/core/gem-engine';
import type { LoadoutState } from '../src/core/types';
import {
  EffectKind,
  MAX_ENEMIES,
  MAX_PROJECTILES,
  createEnemyPool,
  createProjectilePool,
  despawnEnemy,
  despawnProjectile,
  spawnEnemy,
  spawnProjectile,
} from '../src/sim/pools';
import { SpatialHashGrid } from '../src/sim/spatial-grid';
import {
  clearArenaEntities,
  spawnSandboxDummy,
  spawnSandboxSwarm,
} from '../src/sim/wave-director';
import { createWorld, stepWorld, type WorldState } from '../src/sim/world';

const DT = 1 / 60;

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

function loadoutWith(activeId: string, supports: string[] = []): LoadoutState {
  let loadout = createInitialLoadout(activeId);
  for (const support of supports) loadout = socketSupportGem(loadout, 0, support);
  return loadout;
}

function sandboxWorld(loadout: LoadoutState, aimMode: 'auto' | 'cursor' = 'cursor'): WorldState {
  const world = createWorld({ seed: 1234, loadout, waveDirectorEnabled: false });
  world.player.aimMode = aimMode;
  return world;
}

function aliveProjectiles(world: WorldState): number[] {
  const indices: number[] = [];
  for (let i = 0; i < MAX_PROJECTILES; i += 1) {
    if (world.projectiles.alive[i]) indices.push(i);
  }
  return indices;
}

describe('pool saturation & slot recycling', () => {
  it('fills ProjectilePool and EnemyPool, overflowing cleanly with -1', () => {
    const projectiles = createProjectilePool();
    for (let i = 0; i < MAX_PROJECTILES; i += 1) {
      expect(spawnProjectile(projectiles)).toBeGreaterThanOrEqual(0);
    }
    expect(projectiles.activeCount).toBe(MAX_PROJECTILES);
    expect(spawnProjectile(projectiles)).toBe(-1);

    const enemies = createEnemyPool();
    for (let i = 0; i < MAX_ENEMIES; i += 1) {
      expect(spawnEnemy(enemies)).toBeGreaterThanOrEqual(0);
    }
    expect(enemies.activeCount).toBe(MAX_ENEMIES);
    expect(spawnEnemy(enemies)).toBe(-1);
  });

  it('recycles slots across 5,000 spawn/despawn cycles', () => {
    const projectiles = createProjectilePool();
    for (let cycle = 0; cycle < 5000; cycle += 1) {
      const index = spawnProjectile(projectiles);
      expect(index).toBeGreaterThanOrEqual(0);
      despawnProjectile(projectiles, index);
    }
    expect(projectiles.activeCount).toBe(0);

    const enemies = createEnemyPool();
    const uids = new Set<number>();
    for (let cycle = 0; cycle < 5000; cycle += 1) {
      const index = spawnEnemy(enemies);
      expect(index).toBeGreaterThanOrEqual(0);
      uids.add(enemies.uid[index] ?? -1);
      despawnEnemy(enemies, index);
    }
    expect(enemies.activeCount).toBe(0);
    // Enemy uids are monotonic and never reused, even when slots recycle.
    expect(uids.size).toBe(5000);
  });

  it('clearArenaEntities resets active counts to 0', () => {
    const world = sandboxWorld(loadoutWith('kinetic_bolt'));
    spawnSandboxSwarm(world, 50, 300);
    stepWorld(world, { moveX: 0, moveY: 0, aimWorldX: 300, aimWorldY: 0 }, DT);
    expect(world.enemies.activeCount).toBeGreaterThan(0);
    clearArenaEntities(world);
    expect(world.enemies.activeCount).toBe(0);
    expect(world.projectiles.activeCount).toBe(0);
    expect(world.pickups.activeCount).toBe(0);
    expect(world.effects.activeCount).toBe(0);
  });
});

describe('SpatialHashGrid exactness vs brute force', () => {
  it('matches brute-force nearest and circle queries across all quadrants', () => {
    const enemies = createEnemyPool();
    const rng = seededRng(99);
    const positions: { x: number; y: number }[] = [];
    for (let i = 0; i < 300; i += 1) {
      const index = spawnEnemy(enemies);
      // Scatter across all 4 quadrants, some beyond the arena boundary.
      const x = (rng() * 2 - 1) * 1350;
      const y = (rng() * 2 - 1) * 1350;
      enemies.x[index] = x;
      enemies.y[index] = y;
      positions.push({ x, y });
    }
    const grid = new SpatialHashGrid();
    grid.rebuildFromEnemies(enemies);

    const scratch = new Int32Array(MAX_ENEMIES);
    for (let q = 0; q < 40; q += 1) {
      const qx = (rng() * 2 - 1) * 1100;
      const qy = (rng() * 2 - 1) * 1100;
      const radius = 80 + rng() * 420;

      // queryCircle: exact set equality with brute force.
      const count = grid.queryCircle(qx, qy, radius, scratch);
      const found = new Set<number>();
      for (let i = 0; i < count; i += 1) found.add(scratch[i] ?? -1);
      const expected = new Set<number>();
      positions.forEach((pos, index) => {
        if (Math.hypot(pos.x - qx, pos.y - qy) <= radius) expected.add(index);
      });
      expect(found).toEqual(expected);

      // findNearestEnemy: same index as brute force (ties -> lowest index).
      let bestIndex = -1;
      let bestDist = Number.POSITIVE_INFINITY;
      positions.forEach((pos, index) => {
        const dist = Math.hypot(pos.x - qx, pos.y - qy);
        if (dist <= radius && dist < bestDist) {
          bestDist = dist;
          bestIndex = index;
        }
      });
      expect(grid.findNearestEnemy(enemies, qx, qy, radius)).toBe(bestIndex);
    }
  });

  it('findNearestEnemy respects hit-exclusion uids', () => {
    const enemies = createEnemyPool();
    const a = spawnEnemy(enemies);
    enemies.x[a] = 100;
    enemies.y[a] = 0;
    const b = spawnEnemy(enemies);
    enemies.x[b] = 200;
    enemies.y[b] = 0;
    const grid = new SpatialHashGrid();
    grid.rebuildFromEnemies(enemies);
    expect(grid.findNearestEnemy(enemies, 0, 0, 900)).toBe(a);
    expect(grid.findNearestEnemy(enemies, 0, 0, 900, enemies.uid[a])).toBe(b);
    expect(
      grid.findNearestEnemy(enemies, 0, 0, 900, enemies.uid[a], enemies.uid[b]),
    ).toBe(-1);
  });
});

describe('skill behaviors & projectile continuation', () => {
  it('kinetic_bolt + scattershot spawns 3 projectiles in a symmetric fan', () => {
    const world = sandboxWorld(loadoutWith('kinetic_bolt', ['scattershot']));
    stepWorld(world, { moveX: 0, moveY: 0, aimWorldX: 300, aimWorldY: 0 }, DT);
    const indices = aliveProjectiles(world);
    expect(indices).toHaveLength(3);
    const angles = indices
      .map((i) => Math.atan2(world.projectiles.vy[i] ?? 0, world.projectiles.vx[i] ?? 0))
      .sort((a, b) => a - b);
    expect(angles[1]).toBeCloseTo(0, 6);
    expect(angles[0]).toBeLessThan(0);
    expect(angles[2]).toBeGreaterThan(0);
    expect(Math.abs((angles[0] ?? 0) + (angles[2] ?? 0))).toBeLessThan(1e-6);
  });

  it('kinetic_bolt + nova distributes projectiles across 360 degrees', () => {
    const world = sandboxWorld(loadoutWith('kinetic_bolt', ['nova']));
    stepWorld(world, { moveX: 0, moveY: 0, aimWorldX: 300, aimWorldY: 0 }, DT);
    const indices = aliveProjectiles(world);
    // 1 base + 4 from nova.
    expect(indices).toHaveLength(5);
    const angles = indices
      .map((i) => Math.atan2(world.projectiles.vy[i] ?? 0, world.projectiles.vx[i] ?? 0))
      .sort((a, b) => a - b);
    for (let i = 0; i < angles.length; i += 1) {
      const current = angles[i] ?? 0;
      const next = angles[(i + 1) % angles.length] ?? 0;
      let gap = next - current;
      if (gap <= 0) gap += Math.PI * 2;
      expect(gap).toBeCloseTo((Math.PI * 2) / 5, 3);
    }
  });

  it('fork splits into 2 children at +/-35 degrees excluding the struck enemy', () => {
    const world = sandboxWorld(loadoutWith('kinetic_bolt', ['fork']));
    const dummy = spawnSandboxDummy(world, 120, 0, 100000);
    const dummyUid = world.enemies.uid[dummy];

    let children: number[] = [];
    for (let tick = 0; tick < 29; tick += 1) {
      stepWorld(world, { moveX: 0, moveY: 0, aimWorldX: 300, aimWorldY: 0 }, DT);
      children = aliveProjectiles(world);
      if (children.length === 2) break;
    }
    expect(children).toHaveLength(2);
    const angles = children
      .map((i) => Math.atan2(world.projectiles.vy[i] ?? 0, world.projectiles.vx[i] ?? 0))
      .sort((a, b) => a - b);
    expect(Math.abs((angles[0] ?? 0) + 0.610865)).toBeLessThan(1e-3);
    expect(Math.abs((angles[1] ?? 0) - 0.610865)).toBeLessThan(1e-3);
    for (const child of children) {
      const exclusions = [
        world.projectiles.hitUid0[child],
        world.projectiles.hitUid1[child],
        world.projectiles.hitUid2[child],
        world.projectiles.hitUid3[child],
      ];
      expect(exclusions).toContain(dummyUid);
      expect(world.projectiles.forkLeft[child]).toBe(0);
    }
    // Children do not immediately re-hit the dummy on the following ticks.
    const hpAfterFork = world.enemies.hp[dummy] ?? 0;
    for (let tick = 0; tick < 5; tick += 1) {
      stepWorld(world, { moveX: 0, moveY: 0, aimWorldX: 300, aimWorldY: 0 }, DT);
    }
    expect(world.enemies.hp[dummy]).toBe(hpAfterFork);
  });

  it('chain_arc jumps A -> B -> C without bouncing back, emitting ARC_BEAM effects', () => {
    const world = sandboxWorld(loadoutWith('chain_arc'));
    const a = spawnSandboxDummy(world, 150, 0, 1000);
    const b = spawnSandboxDummy(world, 320, 40, 1000);
    const c = spawnSandboxDummy(world, 480, -30, 1000);
    stepWorld(world, { moveX: 0, moveY: 0, aimWorldX: 300, aimWorldY: 0 }, DT);
    // Each dummy is hit exactly once for the arc's base damage of 9.
    expect(world.enemies.hp[a]).toBeCloseTo(991, 4);
    expect(world.enemies.hp[b]).toBeCloseTo(991, 4);
    expect(world.enemies.hp[c]).toBeCloseTo(991, 4);
    let beams = 0;
    for (let i = 0; i < world.effects.alive.length; i += 1) {
      if (world.effects.alive[i] && world.effects.kind[i] === EffectKind.ARC_BEAM) {
        beams += 1;
      }
    }
    expect(beams).toBeGreaterThanOrEqual(3);
  });

  it('kinetic_bolt + chain redirects to a distinct nearby enemy', () => {
    const world = sandboxWorld(loadoutWith('kinetic_bolt', ['chain']));
    const a = spawnSandboxDummy(world, 120, 0, 100000);
    const b = spawnSandboxDummy(world, 120, 160, 100000);
    let chained = false;
    for (let tick = 0; tick < 29; tick += 1) {
      stepWorld(world, { moveX: 0, moveY: 0, aimWorldX: 300, aimWorldY: 0 }, DT);
      const indices = aliveProjectiles(world);
      const only = indices[0];
      if (
        indices.length === 1 &&
        only !== undefined &&
        (world.projectiles.chainLeft[only] ?? 0) < 2
      ) {
        chained = true;
        // Redirected toward B (north-east of A): vy must be positive.
        expect(world.projectiles.vy[only]).toBeGreaterThan(0);
        break;
      }
    }
    expect(chained).toBe(true);
    expect(world.enemies.hp[a]).toBeLessThan(100000);
    // Let it travel: B eventually takes damage, A is not hit again.
    const hpA = world.enemies.hp[a] ?? 0;
    for (let tick = 0; tick < 40 && (world.enemies.hp[b] ?? 0) >= 100000; tick += 1) {
      stepWorld(world, { moveX: 0, moveY: 0, aimWorldX: 300, aimWorldY: 0 }, DT);
    }
    expect(world.enemies.hp[b]).toBeLessThan(100000);
    expect(world.enemies.hp[a]).toBe(hpA);
  });

  it('orbit, blast, and barrage behaviors produce their entities/effects', () => {
    const orbitWorld = sandboxWorld(loadoutWith('vortex_orb'));
    stepWorld(orbitWorld, { moveX: 0, moveY: 0, aimWorldX: 300, aimWorldY: 0 }, DT);
    expect(aliveProjectiles(orbitWorld)).toHaveLength(1);

    const blastWorld = sandboxWorld(loadoutWith('pulse_blast'));
    const dummy = spawnSandboxDummy(blastWorld, 200, 0, 1000);
    stepWorld(blastWorld, { moveX: 0, moveY: 0, aimWorldX: 200, aimWorldY: 0 }, DT);
    expect(blastWorld.enemies.hp[dummy]).toBeLessThan(1000);
    let rings = 0;
    for (let i = 0; i < blastWorld.effects.alive.length; i += 1) {
      if (blastWorld.effects.alive[i] && blastWorld.effects.kind[i] === EffectKind.BLAST_RING) {
        rings += 1;
      }
    }
    expect(rings).toBeGreaterThanOrEqual(1);

    const barrageWorld = sandboxWorld(loadoutWith('shard_barrage'));
    stepWorld(barrageWorld, { moveX: 0, moveY: 0, aimWorldX: 300, aimWorldY: 0 }, DT);
    expect(aliveProjectiles(barrageWorld)).toHaveLength(5);
  });
});

describe('aim mode isolation', () => {
  it("'auto' fires north at the enemy while 'cursor' fires east", () => {
    const autoWorld = sandboxWorld(loadoutWith('kinetic_bolt'), 'auto');
    spawnSandboxDummy(autoWorld, 0, -200, 100000);
    stepWorld(autoWorld, { moveX: 0, moveY: 0, aimWorldX: 300, aimWorldY: 0 }, DT);
    const autoShots = aliveProjectiles(autoWorld);
    expect(autoShots).toHaveLength(1);
    const autoShot = autoShots[0] ?? -1;
    expect(autoWorld.projectiles.vy[autoShot]).toBeLessThan(0);
    expect(Math.abs(autoWorld.projectiles.vx[autoShot] ?? 1)).toBeLessThan(1e-4);

    const cursorWorld = sandboxWorld(loadoutWith('kinetic_bolt'), 'cursor');
    spawnSandboxDummy(cursorWorld, 0, -200, 100000);
    stepWorld(cursorWorld, { moveX: 0, moveY: 0, aimWorldX: 300, aimWorldY: 0 }, DT);
    const cursorShots = aliveProjectiles(cursorWorld);
    expect(cursorShots).toHaveLength(1);
    const cursorShot = cursorShots[0] ?? -1;
    expect(cursorWorld.projectiles.vx[cursorShot]).toBeGreaterThan(0);
    expect(Math.abs(cursorWorld.projectiles.vy[cursorShot] ?? 1)).toBeLessThan(1e-4);
  });

  it("'auto' holds fire with no enemy in range; 'cursor' fires anyway", () => {
    const autoWorld = sandboxWorld(loadoutWith('kinetic_bolt'), 'auto');
    for (let tick = 0; tick < 60; tick += 1) {
      stepWorld(autoWorld, { moveX: 0, moveY: 0, aimWorldX: 300, aimWorldY: 0 }, DT);
    }
    expect(autoWorld.projectiles.activeCount).toBe(0);
    // Enemy enters range: fires immediately on the next tick.
    spawnSandboxDummy(autoWorld, 0, -200, 100000);
    stepWorld(autoWorld, { moveX: 0, moveY: 0, aimWorldX: 300, aimWorldY: 0 }, DT);
    expect(autoWorld.projectiles.activeCount).toBe(1);

    const cursorWorld = sandboxWorld(loadoutWith('kinetic_bolt'), 'cursor');
    stepWorld(cursorWorld, { moveX: 0, moveY: 0, aimWorldX: 300, aimWorldY: 0 }, DT);
    expect(cursorWorld.projectiles.activeCount).toBe(1);
  });
});

describe('progression, contact damage, wave director, determinism', () => {
  it('killing enemies drops XP pickups that level the player up', () => {
    let loadout = createInitialLoadout('kinetic_bolt');
    loadout = socketActiveGem(loadout, 1, 'pulse_blast');
    const world = sandboxWorld(loadout);
    spawnSandboxSwarm(world, 8, 60);
    for (let tick = 0; tick < 60 * 20; tick += 1) {
      stepWorld(world, { moveX: 0, moveY: 0, aimWorldX: 300, aimWorldY: 0 }, DT);
      if (world.player.level >= 2) break;
    }
    expect(world.player.kills).toBeGreaterThan(0);
    expect(world.player.level).toBeGreaterThanOrEqual(2);
    expect(world.player.pendingLevelUps).toBeGreaterThanOrEqual(1);
  });

  it('contact damage respects the invulnerability window', () => {
    const world = sandboxWorld(createInitialLoadout());
    spawnSandboxSwarm(world, 1, 10);
    const hpBefore = world.player.hp;
    for (let tick = 0; tick < 12; tick += 1) {
      stepWorld(world, { moveX: 0, moveY: 0, aimWorldX: 300, aimWorldY: 0 }, DT);
    }
    // 12 ticks = 0.2s < 0.4s invulnerability: at most one contact hit.
    expect(world.player.hp).toBeLessThan(hpBefore);
    expect(hpBefore - world.player.hp).toBeLessThanOrEqual(8);
  });

  it('wave director spawns over time and stays off when disabled', () => {
    const world = createWorld({
      seed: 7,
      loadout: loadoutWith('kinetic_bolt'),
      waveDirectorEnabled: true,
    });
    for (let tick = 0; tick < 60 * 10; tick += 1) {
      stepWorld(world, { moveX: 0, moveY: 0, aimWorldX: 300, aimWorldY: 0 }, DT);
    }
    expect(world.elapsedSec).toBeCloseTo(10, 1);
    expect(world.enemies.activeCount + world.player.kills).toBeGreaterThan(0);

    const quiet = sandboxWorld(loadoutWith('kinetic_bolt'));
    for (let tick = 0; tick < 60 * 5; tick += 1) {
      stepWorld(quiet, { moveX: 0, moveY: 0, aimWorldX: 300, aimWorldY: 0 }, DT);
    }
    expect(quiet.enemies.activeCount).toBe(0);
  });

  it('is deterministic for a fixed seed', () => {
    const run = (): { kills: number; hp: number; enemies: number; xp: number } => {
      const world = createWorld({
        seed: 4242,
        loadout: loadoutWith('kinetic_bolt', ['scattershot']),
        waveDirectorEnabled: true,
      });
      world.player.aimMode = 'auto';
      for (let tick = 0; tick < 60 * 30; tick += 1) {
        stepWorld(world, { moveX: 0, moveY: 0, aimWorldX: 300, aimWorldY: 0 }, DT);
      }
      return {
        kills: world.player.kills,
        hp: world.player.hp,
        enemies: world.enemies.activeCount,
        xp: world.player.xp,
      };
    };
    expect(run()).toEqual(run());
  });
});
