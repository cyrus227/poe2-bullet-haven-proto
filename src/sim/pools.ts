/**
 * Fixed-capacity SoA entity pools backed by preallocated TypedArrays.
 *
 * Spawn/despawn are O(1) free-list operations; overflowing a pool returns
 * -1 cleanly without throwing or allocating. No DOM/WebGL/Web Audio deps.
 */

export const MAX_PROJECTILES = 2048;
export const MAX_ENEMIES = 1024;
export const MAX_PICKUPS = 1024;
export const MAX_EFFECTS = 1024;
export const MAX_SIM_EVENTS = 256;

export const EnemyArchetype = {
  SWARM: 0,
  CHARGER: 1,
  ELITE: 2,
  DUMMY: 3,
} as const;
export type EnemyArchetypeCode = (typeof EnemyArchetype)[keyof typeof EnemyArchetype];

export const PickupKind = {
  XP_SMALL: 0,
  XP_LARGE: 1,
  HEAL_ORB: 2,
  JEWELLER_DROP: 3,
} as const;
export type PickupKindCode = (typeof PickupKind)[keyof typeof PickupKind];

export const EffectKind = {
  BLAST_RING: 0,
  ARC_BEAM: 1,
  HIT_SPARK: 2,
} as const;
export type EffectKindCode = (typeof EffectKind)[keyof typeof EffectKind];

export const SimEventKind = {
  FIRE: 0,
  HIT: 1,
  KILL: 2,
  PICKUP: 3,
  LEVEL_UP: 4,
  PLAYER_HURT: 5,
} as const;
export type SimEventKindCode = (typeof SimEventKind)[keyof typeof SimEventKind];

export const BehaviorCode = {
  BOLT: 0,
  ARC: 1,
  BLAST: 2,
  ORBIT: 3,
  BARRAGE: 4,
} as const;
export type BehaviorCodeValue = (typeof BehaviorCode)[keyof typeof BehaviorCode];

// ---------------------------------------------------------------------------
// Projectile pool
// ---------------------------------------------------------------------------

export interface ProjectilePool {
  capacity: number;
  activeCount: number;
  freeList: Int32Array;
  freeCount: number;
  alive: Uint8Array;
  x: Float32Array;
  y: Float32Array;
  vx: Float32Array;
  vy: Float32Array;
  radius: Float32Array;
  damage: Float32Array;
  ttl: Float32Array;
  behaviorCode: Uint8Array;
  aoeRadius: Float32Array;
  pierceLeft: Int32Array;
  chainLeft: Int32Array;
  forkLeft: Int32Array;
  sourceSlot: Int32Array;
  orbitAngle: Float32Array;
  orbitAngularSpeed: Float32Array;
  orbitDistance: Float32Array;
  orbitHitCooldown: Float32Array;
  /** 4-slot ring of recently struck enemy uids (hit exclusion). */
  hitUid0: Int32Array;
  hitUid1: Int32Array;
  hitUid2: Int32Array;
  hitUid3: Int32Array;
  hitUidCursor: Uint8Array;
}

export function createProjectilePool(): ProjectilePool {
  const pool: ProjectilePool = {
    capacity: MAX_PROJECTILES,
    activeCount: 0,
    freeList: new Int32Array(MAX_PROJECTILES),
    freeCount: 0,
    alive: new Uint8Array(MAX_PROJECTILES),
    x: new Float32Array(MAX_PROJECTILES),
    y: new Float32Array(MAX_PROJECTILES),
    vx: new Float32Array(MAX_PROJECTILES),
    vy: new Float32Array(MAX_PROJECTILES),
    radius: new Float32Array(MAX_PROJECTILES),
    damage: new Float32Array(MAX_PROJECTILES),
    ttl: new Float32Array(MAX_PROJECTILES),
    behaviorCode: new Uint8Array(MAX_PROJECTILES),
    aoeRadius: new Float32Array(MAX_PROJECTILES),
    pierceLeft: new Int32Array(MAX_PROJECTILES),
    chainLeft: new Int32Array(MAX_PROJECTILES),
    forkLeft: new Int32Array(MAX_PROJECTILES),
    sourceSlot: new Int32Array(MAX_PROJECTILES),
    orbitAngle: new Float32Array(MAX_PROJECTILES),
    orbitAngularSpeed: new Float32Array(MAX_PROJECTILES),
    orbitDistance: new Float32Array(MAX_PROJECTILES),
    orbitHitCooldown: new Float32Array(MAX_PROJECTILES),
    hitUid0: new Int32Array(MAX_PROJECTILES),
    hitUid1: new Int32Array(MAX_PROJECTILES),
    hitUid2: new Int32Array(MAX_PROJECTILES),
    hitUid3: new Int32Array(MAX_PROJECTILES),
    hitUidCursor: new Uint8Array(MAX_PROJECTILES),
  };
  resetProjectilePool(pool);
  return pool;
}

export function resetProjectilePool(pool: ProjectilePool): void {
  pool.alive.fill(0);
  pool.activeCount = 0;
  pool.freeCount = pool.capacity;
  for (let i = 0; i < pool.capacity; i += 1) {
    pool.freeList[i] = pool.capacity - 1 - i;
  }
}

/** Returns a projectile index, or -1 when the pool is saturated. */
export function spawnProjectile(pool: ProjectilePool): number {
  if (pool.freeCount <= 0) return -1;
  pool.freeCount -= 1;
  const index = pool.freeList[pool.freeCount] ?? -1;
  if (index < 0) return -1;
  pool.alive[index] = 1;
  pool.activeCount += 1;
  pool.x[index] = 0;
  pool.y[index] = 0;
  pool.vx[index] = 0;
  pool.vy[index] = 0;
  pool.radius[index] = 6;
  pool.damage[index] = 0;
  pool.ttl[index] = 0;
  pool.behaviorCode[index] = BehaviorCode.BOLT;
  pool.aoeRadius[index] = 0;
  pool.pierceLeft[index] = 0;
  pool.chainLeft[index] = 0;
  pool.forkLeft[index] = 0;
  pool.sourceSlot[index] = -1;
  pool.orbitAngle[index] = 0;
  pool.orbitAngularSpeed[index] = 0;
  pool.orbitDistance[index] = 0;
  pool.orbitHitCooldown[index] = 0;
  pool.hitUid0[index] = -1;
  pool.hitUid1[index] = -1;
  pool.hitUid2[index] = -1;
  pool.hitUid3[index] = -1;
  pool.hitUidCursor[index] = 0;
  return index;
}

export function despawnProjectile(pool: ProjectilePool, index: number): void {
  if (index < 0 || index >= pool.capacity || !pool.alive[index]) return;
  pool.alive[index] = 0;
  pool.activeCount -= 1;
  pool.freeList[pool.freeCount] = index;
  pool.freeCount += 1;
}

/** Records a struck enemy uid in the projectile's exclusion ring. */
export function recordProjectileHit(pool: ProjectilePool, index: number, uid: number): void {
  const cursor = pool.hitUidCursor[index] ?? 0;
  if (cursor === 0) pool.hitUid0[index] = uid;
  else if (cursor === 1) pool.hitUid1[index] = uid;
  else if (cursor === 2) pool.hitUid2[index] = uid;
  else pool.hitUid3[index] = uid;
  pool.hitUidCursor[index] = (cursor + 1) & 3;
}

export function projectileExcludedUid(pool: ProjectilePool, index: number, uid: number): boolean {
  return (
    pool.hitUid0[index] === uid ||
    pool.hitUid1[index] === uid ||
    pool.hitUid2[index] === uid ||
    pool.hitUid3[index] === uid
  );
}

// ---------------------------------------------------------------------------
// Enemy pool
// ---------------------------------------------------------------------------

export interface EnemyPool {
  capacity: number;
  activeCount: number;
  freeList: Int32Array;
  freeCount: number;
  alive: Uint8Array;
  /** Monotonic, never reused even when the pool slot recycles. */
  uid: Int32Array;
  nextUid: number;
  archetype: Uint8Array;
  x: Float32Array;
  y: Float32Array;
  vx: Float32Array;
  vy: Float32Array;
  radius: Float32Array;
  hp: Float32Array;
  maxHp: Float32Array;
  speed: Float32Array;
  contactDamage: Float32Array;
  xpReward: Float32Array;
  hitFlashTimer: Float32Array;
  aiTimer: Float32Array;
}

export function createEnemyPool(): EnemyPool {
  const pool: EnemyPool = {
    capacity: MAX_ENEMIES,
    activeCount: 0,
    freeList: new Int32Array(MAX_ENEMIES),
    freeCount: 0,
    alive: new Uint8Array(MAX_ENEMIES),
    uid: new Int32Array(MAX_ENEMIES),
    nextUid: 1,
    archetype: new Uint8Array(MAX_ENEMIES),
    x: new Float32Array(MAX_ENEMIES),
    y: new Float32Array(MAX_ENEMIES),
    vx: new Float32Array(MAX_ENEMIES),
    vy: new Float32Array(MAX_ENEMIES),
    radius: new Float32Array(MAX_ENEMIES),
    hp: new Float32Array(MAX_ENEMIES),
    maxHp: new Float32Array(MAX_ENEMIES),
    speed: new Float32Array(MAX_ENEMIES),
    contactDamage: new Float32Array(MAX_ENEMIES),
    xpReward: new Float32Array(MAX_ENEMIES),
    hitFlashTimer: new Float32Array(MAX_ENEMIES),
    aiTimer: new Float32Array(MAX_ENEMIES),
  };
  resetEnemyPool(pool);
  return pool;
}

export function resetEnemyPool(pool: EnemyPool): void {
  pool.alive.fill(0);
  pool.activeCount = 0;
  pool.freeCount = pool.capacity;
  for (let i = 0; i < pool.capacity; i += 1) {
    pool.freeList[i] = pool.capacity - 1 - i;
  }
  // nextUid intentionally keeps increasing across resets so stale
  // hit-exclusion uids can never match a fresh enemy.
}

/** Returns an enemy index, or -1 when the pool is saturated. */
export function spawnEnemy(pool: EnemyPool): number {
  if (pool.freeCount <= 0) return -1;
  pool.freeCount -= 1;
  const index = pool.freeList[pool.freeCount] ?? -1;
  if (index < 0) return -1;
  pool.alive[index] = 1;
  pool.activeCount += 1;
  pool.uid[index] = pool.nextUid;
  pool.nextUid += 1;
  pool.archetype[index] = EnemyArchetype.SWARM;
  pool.x[index] = 0;
  pool.y[index] = 0;
  pool.vx[index] = 0;
  pool.vy[index] = 0;
  pool.radius[index] = 12;
  pool.hp[index] = 1;
  pool.maxHp[index] = 1;
  pool.speed[index] = 0;
  pool.contactDamage[index] = 0;
  pool.xpReward[index] = 0;
  pool.hitFlashTimer[index] = 0;
  pool.aiTimer[index] = 0;
  return index;
}

export function despawnEnemy(pool: EnemyPool, index: number): void {
  if (index < 0 || index >= pool.capacity || !pool.alive[index]) return;
  pool.alive[index] = 0;
  pool.activeCount -= 1;
  pool.freeList[pool.freeCount] = index;
  pool.freeCount += 1;
}

// ---------------------------------------------------------------------------
// Pickup pool
// ---------------------------------------------------------------------------

export interface PickupPool {
  capacity: number;
  activeCount: number;
  freeList: Int32Array;
  freeCount: number;
  alive: Uint8Array;
  kind: Uint8Array;
  x: Float32Array;
  y: Float32Array;
  vx: Float32Array;
  vy: Float32Array;
  radius: Float32Array;
  value: Float32Array;
  ttl: Float32Array;
}

export function createPickupPool(): PickupPool {
  const pool: PickupPool = {
    capacity: MAX_PICKUPS,
    activeCount: 0,
    freeList: new Int32Array(MAX_PICKUPS),
    freeCount: 0,
    alive: new Uint8Array(MAX_PICKUPS),
    kind: new Uint8Array(MAX_PICKUPS),
    x: new Float32Array(MAX_PICKUPS),
    y: new Float32Array(MAX_PICKUPS),
    vx: new Float32Array(MAX_PICKUPS),
    vy: new Float32Array(MAX_PICKUPS),
    radius: new Float32Array(MAX_PICKUPS),
    value: new Float32Array(MAX_PICKUPS),
    ttl: new Float32Array(MAX_PICKUPS),
  };
  resetPickupPool(pool);
  return pool;
}

export function resetPickupPool(pool: PickupPool): void {
  pool.alive.fill(0);
  pool.activeCount = 0;
  pool.freeCount = pool.capacity;
  for (let i = 0; i < pool.capacity; i += 1) {
    pool.freeList[i] = pool.capacity - 1 - i;
  }
}

export function spawnPickup(pool: PickupPool): number {
  if (pool.freeCount <= 0) return -1;
  pool.freeCount -= 1;
  const index = pool.freeList[pool.freeCount] ?? -1;
  if (index < 0) return -1;
  pool.alive[index] = 1;
  pool.activeCount += 1;
  pool.kind[index] = PickupKind.XP_SMALL;
  pool.x[index] = 0;
  pool.y[index] = 0;
  pool.vx[index] = 0;
  pool.vy[index] = 0;
  pool.radius[index] = 8;
  pool.value[index] = 1;
  pool.ttl[index] = 60;
  return index;
}

export function despawnPickup(pool: PickupPool, index: number): void {
  if (index < 0 || index >= pool.capacity || !pool.alive[index]) return;
  pool.alive[index] = 0;
  pool.activeCount -= 1;
  pool.freeList[pool.freeCount] = index;
  pool.freeCount += 1;
}

// ---------------------------------------------------------------------------
// Effect pool
// ---------------------------------------------------------------------------

export interface EffectPool {
  capacity: number;
  activeCount: number;
  freeList: Int32Array;
  freeCount: number;
  alive: Uint8Array;
  kind: Uint8Array;
  x0: Float32Array;
  y0: Float32Array;
  x1: Float32Array;
  y1: Float32Array;
  radius: Float32Array;
  ttl: Float32Array;
  maxTtl: Float32Array;
  colorCode: Int32Array;
}

export function createEffectPool(): EffectPool {
  const pool: EffectPool = {
    capacity: MAX_EFFECTS,
    activeCount: 0,
    freeList: new Int32Array(MAX_EFFECTS),
    freeCount: 0,
    alive: new Uint8Array(MAX_EFFECTS),
    kind: new Uint8Array(MAX_EFFECTS),
    x0: new Float32Array(MAX_EFFECTS),
    y0: new Float32Array(MAX_EFFECTS),
    x1: new Float32Array(MAX_EFFECTS),
    y1: new Float32Array(MAX_EFFECTS),
    radius: new Float32Array(MAX_EFFECTS),
    ttl: new Float32Array(MAX_EFFECTS),
    maxTtl: new Float32Array(MAX_EFFECTS),
    colorCode: new Int32Array(MAX_EFFECTS),
  };
  resetEffectPool(pool);
  return pool;
}

export function resetEffectPool(pool: EffectPool): void {
  pool.alive.fill(0);
  pool.activeCount = 0;
  pool.freeCount = pool.capacity;
  for (let i = 0; i < pool.capacity; i += 1) {
    pool.freeList[i] = pool.capacity - 1 - i;
  }
}

export function spawnEffect(pool: EffectPool): number {
  if (pool.freeCount <= 0) return -1;
  pool.freeCount -= 1;
  const index = pool.freeList[pool.freeCount] ?? -1;
  if (index < 0) return -1;
  pool.alive[index] = 1;
  pool.activeCount += 1;
  pool.kind[index] = EffectKind.HIT_SPARK;
  pool.x0[index] = 0;
  pool.y0[index] = 0;
  pool.x1[index] = 0;
  pool.y1[index] = 0;
  pool.radius[index] = 0;
  pool.ttl[index] = 0.2;
  pool.maxTtl[index] = 0.2;
  pool.colorCode[index] = 0;
  return index;
}

export function despawnEffect(pool: EffectPool, index: number): void {
  if (index < 0 || index >= pool.capacity || !pool.alive[index]) return;
  pool.alive[index] = 0;
  pool.activeCount -= 1;
  pool.freeList[pool.freeCount] = index;
  pool.freeCount += 1;
}

// ---------------------------------------------------------------------------
// Simulation event queue (cleared at the start of each stepWorld)
// ---------------------------------------------------------------------------

export interface SimEventQueue {
  capacity: number;
  count: number;
  kind: Uint8Array;
  x: Float32Array;
  y: Float32Array;
  value: Float32Array;
  /** Auxiliary integer payloads (slot index, enemy uid, pickup kind...). */
  a: Int32Array;
  b: Int32Array;
}

export function createSimEventQueue(): SimEventQueue {
  return {
    capacity: MAX_SIM_EVENTS,
    count: 0,
    kind: new Uint8Array(MAX_SIM_EVENTS),
    x: new Float32Array(MAX_SIM_EVENTS),
    y: new Float32Array(MAX_SIM_EVENTS),
    value: new Float32Array(MAX_SIM_EVENTS),
    a: new Int32Array(MAX_SIM_EVENTS),
    b: new Int32Array(MAX_SIM_EVENTS),
  };
}

/** Overflow-safe: events beyond capacity are dropped, never allocated. */
export function pushSimEvent(
  queue: SimEventQueue,
  kind: number,
  x: number,
  y: number,
  value: number,
  a: number,
  b: number,
): void {
  if (queue.count >= queue.capacity) return;
  const index = queue.count;
  queue.count += 1;
  queue.kind[index] = kind;
  queue.x[index] = x;
  queue.y[index] = y;
  queue.value[index] = value;
  queue.a[index] = a;
  queue.b[index] = b;
}
