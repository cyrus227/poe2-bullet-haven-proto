/**
 * Uniform spatial hash grid over the 2400x2400 arena centered at (0, 0).
 *
 * Preallocated linked lists (`cellHeads` + `nextInCell`); positions are
 * mirrored into `posX`/`posY` on insert so `queryCircle` can exact-filter
 * by Euclidean distance without extra parameters. Zero allocations in
 * clear/insert/rebuild/query paths. Out-of-range positions clamp to edge
 * cells safely.
 */

import { MAX_ENEMIES, type EnemyPool } from './pools';

export const ARENA_HALF_SIZE = 1200;
export const GRID_CELL_SIZE = 48;
export const GRID_COLS = Math.ceil((ARENA_HALF_SIZE * 2) / GRID_CELL_SIZE);
export const GRID_ROWS = GRID_COLS;

export class SpatialHashGrid {
  readonly cellSize = GRID_CELL_SIZE;
  readonly cols = GRID_COLS;
  readonly rows = GRID_ROWS;
  readonly cellHeads = new Int32Array(GRID_COLS * GRID_ROWS);
  readonly nextInCell = new Int32Array(MAX_ENEMIES);
  readonly posX = new Float32Array(MAX_ENEMIES);
  readonly posY = new Float32Array(MAX_ENEMIES);

  constructor() {
    this.clear();
  }

  clear(): void {
    this.cellHeads.fill(-1);
    this.nextInCell.fill(-1);
  }

  private cellCoord(value: number, max: number): number {
    const coord = Math.floor((value + ARENA_HALF_SIZE) / GRID_CELL_SIZE);
    if (coord < 0) return 0;
    if (coord > max - 1) return max - 1;
    return coord;
  }

  insert(index: number, x: number, y: number): void {
    if (index < 0 || index >= MAX_ENEMIES) return;
    this.posX[index] = x;
    this.posY[index] = y;
    const cell = this.cellCoord(y, this.rows) * this.cols + this.cellCoord(x, this.cols);
    this.nextInCell[index] = this.cellHeads[cell] ?? -1;
    this.cellHeads[cell] = index;
  }

  rebuildFromEnemies(enemies: EnemyPool): void {
    this.clear();
    for (let i = 0; i < enemies.capacity; i += 1) {
      if (enemies.alive[i]) this.insert(i, enemies.x[i] ?? 0, enemies.y[i] ?? 0);
    }
  }

  /**
   * Writes indices of entities whose stored position lies within `radius`
   * of (x, y) into `outIndices`; returns the count written. Exact
   * Euclidean filtering, zero allocations.
   */
  queryCircle(
    x: number,
    y: number,
    radius: number,
    outIndices: Int32Array,
    maxOut?: number,
  ): number {
    const limit = Math.min(maxOut ?? outIndices.length, outIndices.length);
    if (limit <= 0) return 0;
    const minCol = this.cellCoord(x - radius, this.cols);
    const maxCol = this.cellCoord(x + radius, this.cols);
    const minRow = this.cellCoord(y - radius, this.rows);
    const maxRow = this.cellCoord(y + radius, this.rows);
    const radiusSq = radius * radius;
    let count = 0;
    for (let row = minRow; row <= maxRow; row += 1) {
      for (let col = minCol; col <= maxCol; col += 1) {
        let index = this.cellHeads[row * this.cols + col] ?? -1;
        while (index !== -1) {
          const dx = (this.posX[index] ?? 0) - x;
          const dy = (this.posY[index] ?? 0) - y;
          if (dx * dx + dy * dy <= radiusSq) {
            outIndices[count] = index;
            count += 1;
            if (count >= limit) return count;
          }
          index = this.nextInCell[index] ?? -1;
        }
      }
    }
    return count;
  }

  /**
   * Nearest alive enemy within `maxRange` of (x, y), skipping up to 4
   * excluded uids (hit-exclusion history). Ties resolve to the lowest
   * pool index, matching brute-force order. Returns -1 when none.
   */
  findNearestEnemy(
    enemies: EnemyPool,
    x: number,
    y: number,
    maxRange: number,
    excludeUid0 = -1,
    excludeUid1 = -1,
    excludeUid2 = -1,
    excludeUid3 = -1,
  ): number {
    const minCol = this.cellCoord(x - maxRange, this.cols);
    const maxCol = this.cellCoord(x + maxRange, this.cols);
    const minRow = this.cellCoord(y - maxRange, this.rows);
    const maxRow = this.cellCoord(y + maxRange, this.rows);
    const maxRangeSq = maxRange * maxRange;
    let bestIndex = -1;
    let bestDistSq = Number.POSITIVE_INFINITY;
    for (let row = minRow; row <= maxRow; row += 1) {
      for (let col = minCol; col <= maxCol; col += 1) {
        let index = this.cellHeads[row * this.cols + col] ?? -1;
        while (index !== -1) {
          if (enemies.alive[index]) {
            const uid = enemies.uid[index] ?? -1;
            if (
              uid !== excludeUid0 &&
              uid !== excludeUid1 &&
              uid !== excludeUid2 &&
              uid !== excludeUid3
            ) {
              const dx = (enemies.x[index] ?? 0) - x;
              const dy = (enemies.y[index] ?? 0) - y;
              const distSq = dx * dx + dy * dy;
              if (
                distSq <= maxRangeSq &&
                (distSq < bestDistSq ||
                  (distSq === bestDistSq && (bestIndex === -1 || index < bestIndex)))
              ) {
                bestDistSq = distSq;
                bestIndex = index;
              }
            }
          }
          index = this.nextInCell[index] ?? -1;
        }
      }
    }
    return bestIndex;
  }
}
