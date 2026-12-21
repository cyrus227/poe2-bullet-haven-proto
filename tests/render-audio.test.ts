import { describe, expect, it } from 'vitest';
import {
  buildPulseWaveCoefficients,
  computeTrackerStepsInWindow,
  createAudioEngine,
  createSfxThrottleState,
  createTrackerScheduleState,
  midiToHz,
  tryAcquireSfxSlot,
} from '../src/audio/audio-engine';
import { PROTOTYPE_CHIPTUNE_TRACK } from '../src/audio/placeholder-tracks';
import {
  buildProceduralAtlas,
  parseAsepriteJson,
} from '../src/render/sprite-atlas';
import { createWorld } from '../src/sim/world';
import {
  MAX_QUADS,
  QuadBatchBuffer,
  createWorldRenderer,
  screenToWorld,
  worldToScreen,
  type Camera2D,
} from '../src/render/webgl-batcher';

const REQUIRED_REGIONS = [
  'white_pixel',
  'ring_circle',
  'player_0',
  'player_1',
  'enemy_swarm_0',
  'enemy_swarm_1',
  'enemy_charger_0',
  'enemy_charger_1',
  'enemy_elite_0',
  'enemy_elite_1',
  'enemy_dummy',
  'proj_bolt',
  'proj_orb',
  'proj_shard',
  'pickup_xp_small',
  'pickup_xp_large',
  'pickup_heal',
  'pickup_jeweller',
  'fx_spark',
];

describe('procedural SpriteAtlas packing', () => {
  it('packs all 19 regions into a power-of-two RGBA8 atlas without overlap', () => {
    const atlas = buildProceduralAtlas();
    expect(atlas.pixels).not.toBeNull();
    expect(atlas.pixels?.length).toBe(atlas.width * atlas.height * 4);
    expect(Math.log2(atlas.width) % 1).toBe(0);
    expect(Math.log2(atlas.height) % 1).toBe(0);

    for (const key of REQUIRED_REGIONS) {
      const region = atlas.regions[key];
      expect(region, key).toBeDefined();
      if (!region) continue;
      expect(region.u0).toBeGreaterThanOrEqual(0);
      expect(region.v0).toBeGreaterThanOrEqual(0);
      expect(region.u1).toBeLessThanOrEqual(1);
      expect(region.v1).toBeLessThanOrEqual(1);
      expect(region.u1).toBeGreaterThan(region.u0);
      expect(region.v1).toBeGreaterThan(region.v0);
      // Non-transparent pixel coverage inside the region.
      let covered = 0;
      for (let y = region.y; y < region.y + region.h; y += 1) {
        for (let x = region.x; x < region.x + region.w; x += 1) {
          const alpha = atlas.pixels?.[(y * atlas.width + x) * 4 + 3] ?? 0;
          if (alpha > 0) covered += 1;
        }
      }
      expect(covered, key).toBeGreaterThan(0);
    }

    // Zero overlapping bounding boxes, including 1px padding.
    const boxes = REQUIRED_REGIONS.map((key) => atlas.regions[key]).filter(
      (region) => region !== undefined,
    );
    for (let i = 0; i < boxes.length; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) {
        const a = boxes[i];
        const b = boxes[j];
        if (!a || !b) continue;
        const overlap =
          a.x - 1 < b.x + b.w &&
          b.x - 1 < a.x + a.w &&
          a.y - 1 < b.y + b.h &&
          b.y - 1 < a.y + a.h;
        expect(overlap, `${i} vs ${j}`).toBe(false);
      }
    }
  });

  it('white_pixel UVs are inset to the center texel', () => {
    const atlas = buildProceduralAtlas();
    const region = atlas.regions['white_pixel'];
    if (!region) throw new Error('missing white_pixel');
    const centerU = (region.x + region.w / 2) / atlas.width;
    expect(region.u0).toBeLessThan(centerU);
    expect(region.u1).toBeGreaterThan(centerU);
    expect(region.u1 - region.u0).toBeLessThan(region.w / atlas.width);
  });
});

describe('Aseprite JSON compatibility', () => {
  it('parses Hash schema and exposes stripped keys', () => {
    const regions = parseAsepriteJson(
      {
        frames: {
          'player_0.png': { frame: { x: 2, y: 4, w: 16, h: 16 } },
          'enemy_swarm_0.png': { frame: { x: 20, y: 4, w: 16, h: 16 } },
        },
      },
      256,
      128,
    );
    expect(regions['player_0']).toMatchObject({ x: 2, y: 4, w: 16, h: 16 });
    expect(regions['player_0']?.u0).toBeCloseTo(2 / 256, 10);
    expect(regions['player_0']?.v1).toBeCloseTo(20 / 128, 10);
    expect(regions['player_0.png']).toBeDefined();
    expect(regions['enemy_swarm_0']?.u1).toBeCloseTo(36 / 256, 10);
  });

  it('parses Array schema and exposes stripped keys', () => {
    const regions = parseAsepriteJson(
      {
        frames: [
          { filename: 'player_0.png', frame: { x: 0, y: 0, w: 16, h: 16 } },
          { filename: 'proj_bolt.png', frame: { x: 18, y: 0, w: 12, h: 6 } },
        ],
      },
      128,
      128,
    );
    expect(regions['player_0']).toMatchObject({ x: 0, y: 0, w: 16, h: 16 });
    expect(regions['proj_bolt']?.w).toBe(12);
    expect(regions['proj_bolt']?.u0).toBeCloseTo(18 / 128, 10);
  });

  it('returns an empty record for malformed metadata', () => {
    expect(parseAsepriteJson(null, 128, 128)).toEqual({});
    expect(parseAsepriteJson({ frames: 42 }, 128, 128)).toEqual({});
  });
});

describe('QuadBatchBuffer & camera projection', () => {
  it('saturates at MAX_QUADS and clamps flash to [0, 1]', () => {
    const atlas = buildProceduralAtlas();
    const region = atlas.regions['white_pixel'];
    if (!region) throw new Error('missing region');
    const batch = new QuadBatchBuffer();
    for (let i = 0; i < MAX_QUADS; i += 1) {
      expect(batch.pushQuad(i, 0, 10, 10, 0, region, 1, 1, 1, 1, 0)).toBe(true);
    }
    expect(batch.quadCount).toBe(MAX_QUADS);
    expect(batch.pushQuad(0, 0, 10, 10, 0, region, 1, 1, 1, 1, 0)).toBe(false);
    expect(batch.quadCount).toBe(MAX_QUADS);

    batch.clear();
    expect(batch.quadCount).toBe(0);
    batch.pushQuad(0, 0, 10, 10, 0, region, 1, 1, 1, 1, 2.5);
    batch.pushQuad(0, 0, 10, 10, 0, region, 1, 1, 1, 1, -1);
    // Flash is the 9th float of each interleaved vertex (stride 9).
    expect(batch.vertices[8]).toBe(1);
    expect(batch.vertices[36 + 8]).toBe(0);
  });

  it('worldToScreen -> screenToWorld round-trips within 1e-4', () => {
    const camera: Camera2D = { x: 123.5, y: -456.25, virtualHeight: 360 };
    const sizes: [number, number][] = [
      [1920, 1080],
      [1024, 768],
      [800, 600],
      [1280, 720],
    ];
    const points: [number, number][] = [
      [0, 0],
      [123.5, -456.25],
      [-1200, 1200],
      [777.7, -333.3],
    ];
    for (const [canvasW, canvasH] of sizes) {
      for (const [wx, wy] of points) {
        const screen = worldToScreen(camera, wx, wy, canvasW, canvasH);
        const back = screenToWorld(camera, screen.x, screen.y, canvasW, canvasH);
        expect(Math.abs(back.x - wx)).toBeLessThan(1e-4);
        expect(Math.abs(back.y - wy)).toBeLessThan(1e-4);
      }
    }
    // Camera center maps to canvas center.
    const center = worldToScreen(camera, camera.x, camera.y, 1920, 1080);
    expect(center.x).toBeCloseTo(960, 6);
    expect(center.y).toBeCloseTo(540, 6);
  });
});

describe('SFX throttle & tracker scheduling', () => {
  it('permits exactly 1 of 50 hit requests within 10ms, re-allows after 35ms', () => {
    const state = createSfxThrottleState();
    let permitted = 0;
    for (let i = 0; i < 50; i += 1) {
      if (tryAcquireSfxSlot(state, 'hit', i * 0.2)) permitted += 1;
    }
    expect(permitted).toBe(1);
    expect(tryAcquireSfxSlot(state, 'hit', 34)).toBe(false);
    expect(tryAcquireSfxSlot(state, 'hit', 35)).toBe(true);
    // A different kind is not blocked by the hit cooldown.
    expect(tryAcquireSfxSlot(state, 'kill', 36)).toBe(true);
  });

  it('blocks when 12 concurrent voices are active', () => {
    const state = createSfxThrottleState();
    const kinds = [
      'fire',
      'hit',
      'kill',
      'pickup',
      'level_up',
      'player_hurt',
      'ui_socket',
      'ui_unsocket',
      'ui_jeweller',
      'ui_error',
    ] as const;
    for (let i = 0; i < 12; i += 1) {
      const kind = kinds[i % kinds.length] ?? 'hit';
      // Long voice duration keeps all 12 voices concurrently active.
      expect(tryAcquireSfxSlot(state, kind, i * 40, 35, 12, 5000)).toBe(true);
    }
    expect(tryAcquireSfxSlot(state, 'hit', 12 * 40, 35, 12, 5000)).toBe(false);
    // After voices expire, slots free up again.
    expect(tryAcquireSfxSlot(state, 'hit', 6000, 35, 12, 5000)).toBe(true);
  });

  it('tracker lookahead wraps from final step to step 0 without skipping/doubling', () => {
    const track = PROTOTYPE_CHIPTUNE_TRACK;
    expect(track.totalSteps).toBeGreaterThanOrEqual(64);
    const stepDur = 60 / track.bpm / track.stepsPerBeat;
    const state = createTrackerScheduleState(0);
    const steps: { step: number; timeSec: number }[] = [];
    // Advance in lookahead windows across more than two full loops.
    const totalTime = stepDur * track.totalSteps * 2.5;
    for (let cursor = 0; cursor < totalTime; cursor += 0.05) {
      const scheduled = computeTrackerStepsInWindow(track, cursor, cursor + 0.12, state);
      for (const entry of scheduled) steps.push(entry);
    }
    expect(steps.length).toBeGreaterThan(track.totalSteps * 2);
    for (let i = 0; i < steps.length; i += 1) {
      expect(steps[i]?.step).toBe(i % track.totalSteps);
      expect(steps[i]?.timeSec).toBeCloseTo(i * stepDur, 6);
    }
    // Explicit wrap boundary: final step followed by step 0 exactly once.
    const wrapIndex = steps.findIndex(
      (entry, i) => entry.step === track.totalSteps - 1 && steps[i + 1]?.step === 0,
    );
    expect(wrapIndex).toBeGreaterThanOrEqual(0);
  });

  it('midiToHz and pulse wave coefficients are sane', () => {
    expect(midiToHz(69)).toBeCloseTo(440, 6);
    expect(midiToHz(81)).toBeCloseTo(880, 6);
    const half = buildPulseWaveCoefficients(0.5, 8);
    // 50% duty: even harmonics vanish, odd harmonics present.
    expect(Math.abs(half.imag[2] ?? 0)).toBeLessThan(1e-6);
    expect(Math.abs(half.imag[1] ?? 0)).toBeGreaterThan(0.5);
    const narrow = buildPulseWaveCoefficients(0.125, 8);
    expect(Math.abs(narrow.imag[2] ?? 0)).toBeGreaterThan(0.01);
  });

  it('AudioEngine is a safe no-op without AudioContext (Node)', () => {
    const engine = createAudioEngine();
    expect(() => {
      engine.unlock();
      engine.playSfx('hit');
      engine.playTrackerTrack();
      engine.stopMusic();
      engine.setMuted(true);
      expect(engine.isMuted()).toBe(true);
      engine.setMusicVolume(0.5);
      engine.setSfxVolume(2);
      engine.dispose();
    }).not.toThrow();
  });
});

describe('Canvas2D fallback tinted white_pixel rendering', () => {
  it('renders floor/grid/border quads with vertex RGB tint, not solid white', () => {
    const fills: { style: string; w: number; h: number }[] = [];
    const ctx2d = {
      fillStyle: '',
      globalAlpha: 1,
      imageSmoothingEnabled: true,
      fillRect(_x: number, _y: number, w: number, h: number): void {
        fills.push({ style: String(this.fillStyle), w, h });
      },
      save(): void {},
      restore(): void {},
      translate(): void {},
      rotate(): void {},
      drawImage(): void {},
    };
    const canvas = {
      width: 960,
      height: 540,
      getContext(kind: string): unknown {
        return kind === '2d' ? ctx2d : null;
      },
    };
    const renderer = createWorldRenderer(canvas as unknown as HTMLCanvasElement);
    expect(renderer.backend).toBe('canvas2d');
    const world = createWorld({ seed: 3, waveDirectorEnabled: false });
    renderer.renderWorld(world);

    // Floor tint is (0.07, 0.08, 0.11); grid (0.14, 0.16, 0.20);
    // border (0.9, 0.3, 0.3). None may render as opaque white.
    const styles = fills.map((fill) => fill.style);
    expect(styles).toContain('rgba(18, 20, 28, 1)');
    expect(styles).toContain('rgba(36, 41, 51, 1)');
    expect(styles).toContain('rgba(229, 77, 77, 1)');
    const largeFills = fills.filter((fill) => fill.w > 500 && fill.h > 500);
    expect(largeFills.length).toBeGreaterThan(0);
    for (const fill of largeFills) {
      expect(fill.style).not.toBe('rgba(255, 255, 255, 1)');
      expect(fill.style).not.toBe('#ffffff');
    }
    renderer.dispose();
  });
});
