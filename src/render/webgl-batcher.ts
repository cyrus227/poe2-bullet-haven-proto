/**
 * WebGL2 single-draw-call pixel-art quad batcher with Canvas2D fallback.
 *
 * `QuadBatchBuffer` and camera math are pure and Node-testable. Vertex and
 * index buffers are preallocated once (`MAX_QUADS = 8192`); `renderWorld`
 * allocates no per-frame objects or arrays.
 */

import { BehaviorCode, EffectKind, EnemyArchetype, PickupKind } from '../sim/pools';
import type { WorldState } from '../sim/world';
import {
  buildProceduralAtlas,
  type AtlasRegion,
  type SpriteAtlasSource,
} from './sprite-atlas';

export const MAX_QUADS = 8192;
const FLOATS_PER_VERTEX = 9; // x, y, u, v, r, g, b, a, flash
const VERTICES_PER_QUAD = 4;

export interface Camera2D {
  x: number;
  y: number;
  virtualHeight: number;
}

export function createCamera(x = 0, y = 0, virtualHeight = 360): Camera2D {
  return { x, y, virtualHeight };
}

/** World -> screen pixels. Pass `out` to avoid allocation. */
export function worldToScreen(
  camera: Camera2D,
  worldX: number,
  worldY: number,
  canvasWidth: number,
  canvasHeight: number,
  out: { x: number; y: number } = { x: 0, y: 0 },
): { x: number; y: number } {
  const scale = canvasHeight / camera.virtualHeight;
  out.x = (worldX - camera.x) * scale + canvasWidth / 2;
  out.y = (worldY - camera.y) * scale + canvasHeight / 2;
  return out;
}

/** Screen pixels -> world. Exact inverse of `worldToScreen`. */
export function screenToWorld(
  camera: Camera2D,
  screenX: number,
  screenY: number,
  canvasWidth: number,
  canvasHeight: number,
  out: { x: number; y: number } = { x: 0, y: 0 },
): { x: number; y: number } {
  const scale = canvasHeight / camera.virtualHeight;
  out.x = (screenX - canvasWidth / 2) / scale + camera.x;
  out.y = (screenY - canvasHeight / 2) / scale + camera.y;
  return out;
}

// ---------------------------------------------------------------------------
// Pure quad batch buffer
// ---------------------------------------------------------------------------

export class QuadBatchBuffer {
  readonly vertices = new Float32Array(MAX_QUADS * VERTICES_PER_QUAD * FLOATS_PER_VERTEX);
  readonly indices = new Uint16Array(MAX_QUADS * 6);
  quadCount = 0;

  constructor() {
    for (let quad = 0; quad < MAX_QUADS; quad += 1) {
      const vertexBase = quad * VERTICES_PER_QUAD;
      const indexBase = quad * 6;
      this.indices[indexBase] = vertexBase;
      this.indices[indexBase + 1] = vertexBase + 1;
      this.indices[indexBase + 2] = vertexBase + 2;
      this.indices[indexBase + 3] = vertexBase;
      this.indices[indexBase + 4] = vertexBase + 2;
      this.indices[indexBase + 5] = vertexBase + 3;
    }
  }

  clear(): void {
    this.quadCount = 0;
  }

  /**
   * Pushes a centered, rotated quad. Returns false without throwing or
   * corrupting state when the batch is saturated. `flash` clamps to [0,1].
   */
  pushQuad(
    x: number,
    y: number,
    w: number,
    h: number,
    rotation: number,
    region: AtlasRegion,
    r: number,
    g: number,
    b: number,
    a: number,
    flash: number,
  ): boolean {
    if (this.quadCount >= MAX_QUADS) return false;
    const clampedFlash = Math.min(1, Math.max(0, flash));
    const cos = Math.cos(rotation);
    const sin = Math.sin(rotation);
    const halfW = w / 2;
    const halfH = h / 2;
    let offset = this.quadCount * VERTICES_PER_QUAD * FLOATS_PER_VERTEX;
    // Corners: (-w,-h) (w,-h) (w,h) (-w,h) with matching UVs.
    for (let corner = 0; corner < 4; corner += 1) {
      const localX = corner === 1 || corner === 2 ? halfW : -halfW;
      const localY = corner >= 2 ? halfH : -halfH;
      this.vertices[offset] = x + localX * cos - localY * sin;
      this.vertices[offset + 1] = y + localX * sin + localY * cos;
      this.vertices[offset + 2] = corner === 1 || corner === 2 ? region.u1 : region.u0;
      this.vertices[offset + 3] = corner >= 2 ? region.v1 : region.v0;
      this.vertices[offset + 4] = r;
      this.vertices[offset + 5] = g;
      this.vertices[offset + 6] = b;
      this.vertices[offset + 7] = a;
      this.vertices[offset + 8] = clampedFlash;
      offset += FLOATS_PER_VERTEX;
    }
    this.quadCount += 1;
    return true;
  }
}

// ---------------------------------------------------------------------------
// World renderer (WebGL2 + Canvas2D fallback)
// ---------------------------------------------------------------------------

export interface WorldRenderer {
  readonly backend: 'webgl2' | 'canvas2d';
  readonly camera: Camera2D;
  renderWorld(world: WorldState): void;
  resize(width: number, height: number): void;
  setAtlas(atlas: SpriteAtlasSource): void;
  dispose(): void;
}

const VERTEX_SHADER = `#version 300 es
layout(location = 0) in vec2 aPos;
layout(location = 1) in vec2 aUv;
layout(location = 2) in vec4 aTint;
layout(location = 3) in float aFlash;
uniform vec2 uCamera;
uniform vec2 uClipScale;
out vec2 vUv;
out vec4 vTint;
out float vFlash;
void main() {
  vec2 clip = (aPos - uCamera) * uClipScale;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
  vUv = aUv;
  vTint = aTint;
  vFlash = aFlash;
}
`;

const FRAGMENT_SHADER = `#version 300 es
precision mediump float;
uniform sampler2D uAtlas;
in vec2 vUv;
in vec4 vTint;
in float vFlash;
out vec4 outColor;
void main() {
  vec4 tex = texture(uAtlas, vUv);
  vec3 rgb = mix(tex.rgb * vTint.rgb, vec3(1.0), vFlash);
  outColor = vec4(rgb, tex.a * vTint.a);
}
`;

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('failed to create shader');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`shader compile failed: ${log ?? 'unknown'}`);
  }
  return shader;
}

export function createWorldRenderer(
  canvas: HTMLCanvasElement,
  atlas: SpriteAtlasSource = buildProceduralAtlas(),
): WorldRenderer {
  const camera = createCamera();
  const batch = new QuadBatchBuffer();
  let currentAtlas = atlas;
  let width = canvas.width || 960;
  let height = canvas.height || 540;

  let gl: WebGL2RenderingContext | null = null;
  try {
    gl = canvas.getContext('webgl2', { alpha: false, antialias: false });
  } catch {
    gl = null;
  }
  const ctx2d = gl ? null : canvas.getContext('2d');
  const backend: 'webgl2' | 'canvas2d' = gl ? 'webgl2' : 'canvas2d';

  let program: WebGLProgram | null = null;
  let vbo: WebGLBuffer | null = null;
  let ibo: WebGLBuffer | null = null;
  let texture: WebGLTexture | null = null;
  let cameraUniform: WebGLUniformLocation | null = null;
  let clipScaleUniform: WebGLUniformLocation | null = null;
  let atlasCanvas: HTMLCanvasElement | null = null;

  function uploadTexture(): void {
    if (!gl) return;
    if (!texture) texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (currentAtlas.pixels) {
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        currentAtlas.width,
        currentAtlas.height,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        currentAtlas.pixels,
      );
    } else if (currentAtlas.image) {
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        currentAtlas.image,
      );
    }
  }

  function buildAtlasCanvas(): void {
    atlasCanvas = null;
    if (typeof document === 'undefined') return;
    if (currentAtlas.image instanceof HTMLCanvasElement) {
      atlasCanvas = currentAtlas.image;
      return;
    }
    if (!currentAtlas.pixels) return;
    const offscreen = document.createElement('canvas');
    offscreen.width = currentAtlas.width;
    offscreen.height = currentAtlas.height;
    const context = offscreen.getContext('2d');
    if (!context) return;
    const imageData = new ImageData(
      new Uint8ClampedArray(currentAtlas.pixels),
      currentAtlas.width,
      currentAtlas.height,
    );
    context.putImageData(imageData, 0, 0);
    atlasCanvas = offscreen;
  }

  if (gl) {
    const vertexShader = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
    const fragmentShader = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
    program = gl.createProgram();
    if (!program) throw new Error('failed to create program');
    gl.attachShader(program, vertexShader);
    gl.attachShader(program, fragmentShader);
    gl.linkProgram(program);
    gl.deleteShader(vertexShader);
    gl.deleteShader(fragmentShader);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(`program link failed: ${gl.getProgramInfoLog(program) ?? 'unknown'}`);
    }
    cameraUniform = gl.getUniformLocation(program, 'uCamera');
    clipScaleUniform = gl.getUniformLocation(program, 'uClipScale');

    vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, batch.vertices.byteLength, gl.DYNAMIC_DRAW);
    const stride = FLOATS_PER_VERTEX * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, stride, 8);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, stride, 16);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 1, gl.FLOAT, false, stride, 32);

    ibo = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, batch.indices, gl.STATIC_DRAW);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    uploadTexture();
  } else {
    buildAtlasCanvas();
  }

  function region(name: string): AtlasRegion {
    const found = currentAtlas.regions[name];
    if (found) return found;
    const fallback = currentAtlas.regions['white_pixel'];
    if (fallback) return fallback;
    // External sheet without our placeholder keys: sample a single texel
    // rather than crashing the frame.
    return { u0: 0, v0: 0, u1: 1 / currentAtlas.width, v1: 1 / currentAtlas.height, w: 1, h: 1, x: 0, y: 0 };
  }

  function buildBatch(world: WorldState): void {
    batch.clear();
    const player = world.player;
    camera.x = player.x;
    camera.y = player.y;
    const aspect = width / Math.max(1, height);
    const viewHalfW = (camera.virtualHeight * aspect) / 2;
    const viewHalfH = camera.virtualHeight / 2;
    const white = region('white_pixel');

    // Arena floor + grid + border.
    batch.pushQuad(0, 0, 2400, 2400, 0, white, 0.07, 0.08, 0.11, 1, 0);
    const gridStep = 120;
    const minGridX = Math.max(-1200, Math.floor((camera.x - viewHalfW) / gridStep) * gridStep);
    const maxGridX = Math.min(1200, camera.x + viewHalfW);
    for (let x = minGridX; x <= maxGridX; x += gridStep) {
      batch.pushQuad(x, 0, 1.5, 2400, 0, white, 0.14, 0.16, 0.2, 1, 0);
    }
    const minGridY = Math.max(-1200, Math.floor((camera.y - viewHalfH) / gridStep) * gridStep);
    const maxGridY = Math.min(1200, camera.y + viewHalfH);
    for (let y = minGridY; y <= maxGridY; y += gridStep) {
      batch.pushQuad(0, y, 2400, 1.5, 0, white, 0.14, 0.16, 0.2, 1, 0);
    }
    batch.pushQuad(0, -1200, 2404, 4, 0, white, 0.9, 0.3, 0.3, 1, 0);
    batch.pushQuad(0, 1200, 2404, 4, 0, white, 0.9, 0.3, 0.3, 1, 0);
    batch.pushQuad(-1200, 0, 4, 2404, 0, white, 0.9, 0.3, 0.3, 1, 0);
    batch.pushQuad(1200, 0, 4, 2404, 0, white, 0.9, 0.3, 0.3, 1, 0);

    // Pickups.
    const pickups = world.pickups;
    for (let i = 0; i < pickups.capacity; i += 1) {
      if (!pickups.alive[i]) continue;
      const kind = pickups.kind[i] ?? 0;
      const name =
        kind === PickupKind.XP_LARGE
          ? 'pickup_xp_large'
          : kind === PickupKind.HEAL_ORB
            ? 'pickup_heal'
            : kind === PickupKind.JEWELLER_DROP
              ? 'pickup_jeweller'
              : 'pickup_xp_small';
      const bob = Math.sin(world.elapsedSec * 4 + i) * 2;
      const size = (pickups.radius[i] ?? 8) * 2.2;
      batch.pushQuad(
        pickups.x[i] ?? 0,
        (pickups.y[i] ?? 0) + bob,
        size,
        size,
        0,
        region(name),
        1,
        1,
        1,
        1,
        0,
      );
    }

    // Effects.
    const effects = world.effects;
    for (let i = 0; i < effects.capacity; i += 1) {
      if (!effects.alive[i]) continue;
      const kind = effects.kind[i] ?? 0;
      const progress =
        1 - (effects.ttl[i] ?? 0) / Math.max(0.001, effects.maxTtl[i] ?? 1);
      const alpha = Math.max(0, 1 - progress);
      if (kind === EffectKind.BLAST_RING) {
        const size = (effects.radius[i] ?? 0) * 2 * (0.4 + 0.6 * progress);
        batch.pushQuad(
          effects.x0[i] ?? 0,
          effects.y0[i] ?? 0,
          size,
          size,
          0,
          region('ring_circle'),
          1,
          0.65,
          0.25,
          alpha,
          0,
        );
      } else if (kind === EffectKind.ARC_BEAM) {
        const x0 = effects.x0[i] ?? 0;
        const y0 = effects.y0[i] ?? 0;
        const x1 = effects.x1[i] ?? 0;
        const y1 = effects.y1[i] ?? 0;
        const length = Math.hypot(x1 - x0, y1 - y0);
        batch.pushQuad(
          (x0 + x1) / 2,
          (y0 + y1) / 2,
          length,
          5,
          Math.atan2(y1 - y0, x1 - x0),
          white,
          0.45,
          0.9,
          1,
          alpha,
          0,
        );
      } else {
        batch.pushQuad(
          effects.x0[i] ?? 0,
          effects.y0[i] ?? 0,
          26,
          26,
          progress * 1.5,
          region('fx_spark'),
          1,
          1,
          1,
          alpha,
          0,
        );
      }
    }

    // Enemies (2-frame animation, hit flash, elite/dummy HP bars).
    const enemies = world.enemies;
    const frame = Math.floor(world.elapsedSec * 6) % 2;
    for (let i = 0; i < enemies.capacity; i += 1) {
      if (!enemies.alive[i]) continue;
      const archetype = enemies.archetype[i] ?? 0;
      const enemyFrame = (frame + i) % 2;
      const name =
        archetype === EnemyArchetype.CHARGER
          ? `enemy_charger_${enemyFrame}`
          : archetype === EnemyArchetype.ELITE
            ? `enemy_elite_${enemyFrame}`
            : archetype === EnemyArchetype.DUMMY
              ? 'enemy_dummy'
              : `enemy_swarm_${enemyFrame}`;
      const radius = enemies.radius[i] ?? 12;
      const size = radius * 2.4;
      const flash =
        (enemies.hitFlashTimer[i] ?? 0) > 0
          ? Math.min(1, (enemies.hitFlashTimer[i] ?? 0) / 0.08)
          : 0;
      batch.pushQuad(
        enemies.x[i] ?? 0,
        enemies.y[i] ?? 0,
        size,
        size,
        0,
        region(name),
        1,
        1,
        1,
        1,
        flash,
      );
      if (archetype === EnemyArchetype.ELITE || archetype === EnemyArchetype.DUMMY) {
        const hpFraction = Math.max(
          0,
          Math.min(1, (enemies.hp[i] ?? 0) / Math.max(1, enemies.maxHp[i] ?? 1)),
        );
        const barW = size;
        const barY = (enemies.y[i] ?? 0) - size / 2 - 7;
        batch.pushQuad(enemies.x[i] ?? 0, barY, barW, 4, 0, white, 0.15, 0.15, 0.15, 0.9, 0);
        batch.pushQuad(
          (enemies.x[i] ?? 0) - (barW * (1 - hpFraction)) / 2,
          barY,
          barW * hpFraction,
          4,
          0,
          white,
          0.85,
          0.2,
          0.25,
          1,
          0,
        );
      }
    }

    // Projectiles (oriented along velocity, tinted by behavior/state).
    const projectiles = world.projectiles;
    for (let i = 0; i < projectiles.capacity; i += 1) {
      if (!projectiles.alive[i]) continue;
      const behavior = projectiles.behaviorCode[i] ?? 0;
      let r = 1;
      let g = 1;
      let b = 1;
      if ((projectiles.forkLeft[i] ?? 0) > 0) {
        r = 1;
        g = 0.45;
        b = 1;
      } else if ((projectiles.chainLeft[i] ?? 0) > 0) {
        r = 0.45;
        g = 0.9;
        b = 1;
      } else if ((projectiles.aoeRadius[i] ?? 0) > 0) {
        r = 1;
        g = 0.65;
        b = 0.3;
      }
      if (behavior === BehaviorCode.ORBIT) {
        const size = (projectiles.radius[i] ?? 12) * 2.6;
        batch.pushQuad(
          projectiles.x[i] ?? 0,
          projectiles.y[i] ?? 0,
          size,
          size,
          world.elapsedSec * 4 + i,
          region('proj_orb'),
          r,
          g,
          b,
          1,
          0,
        );
      } else if (behavior === BehaviorCode.BARRAGE) {
        batch.pushQuad(
          projectiles.x[i] ?? 0,
          projectiles.y[i] ?? 0,
          20,
          20,
          Math.atan2(projectiles.vy[i] ?? 0, projectiles.vx[i] ?? 0),
          region('proj_shard'),
          r,
          g,
          b,
          1,
          0,
        );
      } else {
        batch.pushQuad(
          projectiles.x[i] ?? 0,
          projectiles.y[i] ?? 0,
          24,
          12,
          Math.atan2(projectiles.vy[i] ?? 0, projectiles.vx[i] ?? 0),
          region('proj_bolt'),
          r,
          g,
          b,
          1,
          0,
        );
      }
    }

    // Player (invulnerability blink).
    const playerFrame = Math.floor(world.elapsedSec * 6) % 2;
    const blink =
      player.invulnTimer > 0 && Math.floor(world.elapsedSec * 16) % 2 === 0;
    batch.pushQuad(
      player.x,
      player.y,
      38,
      38,
      0,
      region(`player_${playerFrame}`),
      1,
      1,
      1,
      blink ? 0.35 : 1,
      0,
    );
  }

  function flushWebGL(): void {
    if (!gl || !program) return;
    gl.viewport(0, 0, width, height);
    gl.clearColor(0.03, 0.03, 0.05, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(program);
    const aspect = width / Math.max(1, height);
    gl.uniform2f(cameraUniform, camera.x, camera.y);
    gl.uniform2f(
      clipScaleUniform,
      2 / (camera.virtualHeight * aspect),
      2 / camera.virtualHeight,
    );
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      batch.vertices,
      gl.DYNAMIC_DRAW,
      0,
      batch.quadCount * VERTICES_PER_QUAD * FLOATS_PER_VERTEX,
    );
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.drawElements(gl.TRIANGLES, batch.quadCount * 6, gl.UNSIGNED_SHORT, 0);
  }

  const screenPoint = { x: 0, y: 0 };

  function flushCanvas2D(): void {
    if (!ctx2d) return;
    const scale = height / camera.virtualHeight;
    ctx2d.fillStyle = '#08080d';
    ctx2d.fillRect(0, 0, width, height);
    ctx2d.imageSmoothingEnabled = false;
    const vertices = batch.vertices;
    for (let quad = 0; quad < batch.quadCount; quad += 1) {
      const base = quad * VERTICES_PER_QUAD * FLOATS_PER_VERTEX;
      const x0 = vertices[base] ?? 0;
      const y0 = vertices[base + 1] ?? 0;
      const x1 = vertices[base + FLOATS_PER_VERTEX] ?? 0;
      const y1 = vertices[base + FLOATS_PER_VERTEX + 1] ?? 0;
      const x2 = vertices[base + FLOATS_PER_VERTEX * 2] ?? 0;
      const y2 = vertices[base + FLOATS_PER_VERTEX * 2 + 1] ?? 0;
      const centerX = (x0 + x2) / 2;
      const centerY = (y0 + y2) / 2;
      const quadW = Math.hypot(x1 - x0, y1 - y0);
      const quadH = Math.hypot(x2 - x1, y2 - y1);
      const rotation = Math.atan2(y1 - y0, x1 - x0);
      const u0 = vertices[base + 2] ?? 0;
      const v0 = vertices[base + 3] ?? 0;
      const u1 = vertices[base + FLOATS_PER_VERTEX + 2] ?? 0;
      const v1 = vertices[base + FLOATS_PER_VERTEX * 2 + 3] ?? 0;
      const tintR = vertices[base + 4] ?? 1;
      const tintG = vertices[base + 5] ?? 1;
      const tintB = vertices[base + 6] ?? 1;
      const alpha = vertices[base + 7] ?? 1;
      const flash = vertices[base + 8] ?? 0;
      worldToScreen(camera, centerX, centerY, width, height, screenPoint);
      ctx2d.save();
      ctx2d.translate(screenPoint.x, screenPoint.y);
      ctx2d.rotate(rotation);
      ctx2d.globalAlpha = alpha;
      const whiteRegion = currentAtlas.regions['white_pixel'];
      const isWhitePixel =
        whiteRegion !== undefined &&
        Math.abs(u0 - whiteRegion.u0) < 1e-6 &&
        Math.abs(v0 - whiteRegion.v0) < 1e-6 &&
        Math.abs(u1 - whiteRegion.u1) < 1e-6 &&
        Math.abs(v1 - whiteRegion.v1) < 1e-6;
      if (isWhitePixel) {
        // Solid-color quad (floor/grid/border/beams/bars): fill with the
        // vertex tint, flashed toward white, instead of sampling the atlas.
        const cr = Math.round((tintR + (1 - tintR) * flash) * 255);
        const cg = Math.round((tintG + (1 - tintG) * flash) * 255);
        const cb = Math.round((tintB + (1 - tintB) * flash) * 255);
        ctx2d.fillStyle = `rgba(${cr}, ${cg}, ${cb}, ${alpha})`;
        ctx2d.globalAlpha = 1;
        ctx2d.fillRect(
          (-quadW * scale) / 2,
          (-quadH * scale) / 2,
          quadW * scale,
          quadH * scale,
        );
        ctx2d.restore();
        continue;
      }
      if (atlasCanvas) {
        ctx2d.drawImage(
          atlasCanvas,
          u0 * currentAtlas.width,
          v0 * currentAtlas.height,
          Math.max(1, (u1 - u0) * currentAtlas.width),
          Math.max(1, (v1 - v0) * currentAtlas.height),
          (-quadW * scale) / 2,
          (-quadH * scale) / 2,
          quadW * scale,
          quadH * scale,
        );
      } else if (currentAtlas.image) {
        ctx2d.drawImage(
          currentAtlas.image as CanvasImageSource,
          u0 * currentAtlas.width,
          v0 * currentAtlas.height,
          Math.max(1, (u1 - u0) * currentAtlas.width),
          Math.max(1, (v1 - v0) * currentAtlas.height),
          (-quadW * scale) / 2,
          (-quadH * scale) / 2,
          quadW * scale,
          quadH * scale,
        );
      }
      if (flash > 0) {
        ctx2d.globalAlpha = alpha * flash * 0.7;
        ctx2d.fillStyle = '#ffffff';
        ctx2d.fillRect((-quadW * scale) / 2, (-quadH * scale) / 2, quadW * scale, quadH * scale);
      }
      ctx2d.restore();
    }
    ctx2d.globalAlpha = 1;
  }

  return {
    backend,
    camera,
    renderWorld(world: WorldState): void {
      buildBatch(world);
      if (gl) flushWebGL();
      else flushCanvas2D();
    },
    resize(newWidth: number, newHeight: number): void {
      width = Math.max(1, Math.floor(newWidth));
      height = Math.max(1, Math.floor(newHeight));
      canvas.width = width;
      canvas.height = height;
      if (gl) gl.viewport(0, 0, width, height);
    },
    setAtlas(nextAtlas: SpriteAtlasSource): void {
      currentAtlas = nextAtlas;
      if (gl) uploadTexture();
      else buildAtlasCanvas();
    },
    dispose(): void {
      if (!gl) return;
      if (texture) gl.deleteTexture(texture);
      if (vbo) gl.deleteBuffer(vbo);
      if (ibo) gl.deleteBuffer(ibo);
      if (program) gl.deleteProgram(program);
      texture = null;
      vbo = null;
      ibo = null;
      program = null;
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      gl = null;
    },
  };
}
