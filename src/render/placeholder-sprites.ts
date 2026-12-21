/**
 * Procedural placeholder pixel sprites, generated in-memory at startup.
 * Zero external asset downloads; swap in an Aseprite sheet later via
 * `loadExternalSpriteSheet` without touching renderer code.
 */

export interface PixelSpriteDef {
  name: string;
  width: number;
  height: number;
  /** RGBA8 pixels, row-major, length width*height*4. */
  pixels: Uint8Array;
}

type Rgba = readonly [number, number, number, number];

const WHITE: Rgba = [255, 255, 255, 255];
const OUTLINE: Rgba = [18, 18, 28, 255];

class SpriteCanvas {
  readonly pixels: Uint8Array;

  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.pixels = new Uint8Array(width * height * 4);
  }

  set(x: number, y: number, color: Rgba): void {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    const offset = (y * this.width + x) * 4;
    this.pixels[offset] = color[0];
    this.pixels[offset + 1] = color[1];
    this.pixels[offset + 2] = color[2];
    this.pixels[offset + 3] = color[3];
  }

  rect(x: number, y: number, w: number, h: number, color: Rgba): void {
    for (let yy = y; yy < y + h; yy += 1) {
      for (let xx = x; xx < x + w; xx += 1) this.set(xx, yy, color);
    }
  }

  ellipse(cx: number, cy: number, rx: number, ry: number, color: Rgba): void {
    for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y += 1) {
      for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x += 1) {
        const nx = (x + 0.5 - cx) / rx;
        const ny = (y + 0.5 - cy) / ry;
        if (nx * nx + ny * ny <= 1) this.set(x, y, color);
      }
    }
  }

  ring(cx: number, cy: number, radius: number, thickness: number, color: Rgba): void {
    const outer = radius;
    const inner = radius - thickness;
    for (let y = Math.floor(cy - outer); y <= Math.ceil(cy + outer); y += 1) {
      for (let x = Math.floor(cx - outer); x <= Math.ceil(cx + outer); x += 1) {
        const dist = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
        if (dist <= outer && dist >= inner) this.set(x, y, color);
      }
    }
  }

  diamond(cx: number, cy: number, rx: number, ry: number, color: Rgba): void {
    for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y += 1) {
      for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x += 1) {
        if (Math.abs(x + 0.5 - cx) / rx + Math.abs(y + 0.5 - cy) / ry <= 1) {
          this.set(x, y, color);
        }
      }
    }
  }

  /** Isosceles triangle: apex at (apexX, apexY), base centered at baseY. */
  triangle(apexX: number, apexY: number, baseHalfWidth: number, baseY: number, color: Rgba): void {
    const yStart = Math.min(apexY, baseY);
    const yEnd = Math.max(apexY, baseY);
    for (let y = yStart; y <= yEnd; y += 1) {
      const t = baseY === apexY ? 1 : Math.abs(y - apexY) / Math.abs(baseY - apexY);
      const half = Math.max(0, baseHalfWidth * t);
      for (let x = Math.floor(apexX - half); x <= Math.ceil(apexX + half); x += 1) {
        this.set(x, y, color);
      }
    }
  }

  toDef(name: string): PixelSpriteDef {
    return { name, width: this.width, height: this.height, pixels: this.pixels };
  }
}

function playerSprite(frame: number): PixelSpriteDef {
  const c = new SpriteCanvas(20, 20);
  const cloak: Rgba = [38, 198, 218, 255];
  const cloakDark: Rgba = [18, 110, 140, 255];
  const skin: Rgba = [242, 201, 160, 255];
  c.triangle(10, 4, 7, 17, OUTLINE);
  c.triangle(10, 5, 6, 16, cloak);
  c.rect(4, 14, 12, 3, cloakDark);
  c.ellipse(10, 7, 4, 4, OUTLINE);
  c.ellipse(10, 7, 3, 3, skin);
  c.rect(6, 3, 8, 3, cloakDark);
  c.set(8, 7, OUTLINE);
  c.set(11, 7, OUTLINE);
  c.rect(9, 10, 2, 2, [255, 213, 79, 255]);
  if (frame === 0) {
    c.rect(6, 17, 3, 3, OUTLINE);
    c.rect(11, 17, 3, 3, OUTLINE);
  } else {
    c.rect(5, 17, 3, 2, OUTLINE);
    c.rect(12, 17, 3, 3, OUTLINE);
  }
  return c.toDef(`player_${frame}`);
}

function swarmSprite(frame: number): PixelSpriteDef {
  const c = new SpriteCanvas(18, 18);
  const body: Rgba = [214, 51, 132, 255];
  const dark: Rgba = [140, 24, 84, 255];
  c.ellipse(9, 10, 8, 7, OUTLINE);
  c.ellipse(9, 10, 7, 6, body);
  c.triangle(4, 1, 2, 6, dark);
  c.triangle(9, 0, 2, 5, dark);
  c.triangle(14, 1, 2, 6, dark);
  c.ellipse(6, 9, 2, 2, WHITE);
  c.ellipse(12, 9, 2, 2, WHITE);
  c.set(frame === 0 ? 6 : 5, 9, OUTLINE);
  c.set(frame === 0 ? 12 : 11, 9, OUTLINE);
  c.rect(7, 13, 4, 1, OUTLINE);
  c.set(7, 14, WHITE);
  c.set(10, 14, WHITE);
  return c.toDef(`enemy_swarm_${frame}`);
}

function chargerSprite(frame: number): PixelSpriteDef {
  const c = new SpriteCanvas(20, 20);
  const body: Rgba = [245, 124, 0, 255];
  const dark: Rgba = [160, 70, 0, 255];
  c.ellipse(10, 11, 8, 7, OUTLINE);
  c.ellipse(10, 11, 7, 6, body);
  c.triangle(10, 0, 3, 7, [255, 236, 179, 255]);
  c.rect(3, 8, 3, 6, dark);
  c.rect(14, 8, 3, 6, dark);
  c.ellipse(7, 10, 2, 2, WHITE);
  c.ellipse(13, 10, 2, 2, WHITE);
  c.set(7, 10, [183, 28, 28, 255]);
  c.set(13, 10, [183, 28, 28, 255]);
  c.rect(7, 14, 6, 1, OUTLINE);
  if (frame === 0) {
    c.rect(5, 17, 3, 3, OUTLINE);
    c.rect(12, 17, 3, 3, OUTLINE);
  } else {
    c.rect(4, 17, 3, 2, OUTLINE);
    c.rect(13, 17, 3, 3, OUTLINE);
  }
  return c.toDef(`enemy_charger_${frame}`);
}

function eliteSprite(frame: number): PixelSpriteDef {
  const c = new SpriteCanvas(28, 28);
  const body: Rgba = [106, 27, 154, 255];
  const dark: Rgba = [62, 12, 94, 255];
  const gold: Rgba = [255, 193, 7, 255];
  c.ellipse(14, 16, 12, 11, OUTLINE);
  c.ellipse(14, 16, 11, 10, body);
  c.rect(6, 4, 16, 4, gold);
  c.triangle(8, 0, 2, 5, gold);
  c.triangle(14, 0, 2, 5, gold);
  c.triangle(20, 0, 2, 5, gold);
  c.ellipse(10, 14, 3, 3, WHITE);
  c.ellipse(18, 14, 3, 3, WHITE);
  c.set(frame === 0 ? 10 : 9, 14, [213, 0, 0, 255]);
  c.set(frame === 0 ? 18 : 17, 14, [213, 0, 0, 255]);
  c.rect(10, 20, 8, 2, dark);
  c.set(11, 22, WHITE);
  c.set(16, 22, WHITE);
  c.rect(4, 12, 3, 8, dark);
  c.rect(21, 12, 3, 8, dark);
  return c.toDef(`enemy_elite_${frame}`);
}

function dummySprite(): PixelSpriteDef {
  const c = new SpriteCanvas(20, 20);
  c.ellipse(10, 9, 8, 8, OUTLINE);
  c.ellipse(10, 9, 7, 7, [158, 158, 158, 255]);
  c.ellipse(10, 9, 5, 5, [224, 224, 224, 255]);
  c.ellipse(10, 9, 3, 3, [198, 40, 40, 255]);
  c.set(9, 8, WHITE);
  c.set(10, 8, WHITE);
  c.rect(9, 16, 2, 4, [96, 72, 48, 255]);
  return c.toDef('enemy_dummy');
}

export function buildPlaceholderSprites(): PixelSpriteDef[] {
  const sprites: PixelSpriteDef[] = [];

  const white = new SpriteCanvas(4, 4);
  white.rect(0, 0, 4, 4, WHITE);
  sprites.push(white.toDef('white_pixel'));

  const ring = new SpriteCanvas(64, 64);
  ring.ring(32, 32, 30, 4, WHITE);
  sprites.push(ring.toDef('ring_circle'));

  sprites.push(playerSprite(0), playerSprite(1));
  sprites.push(swarmSprite(0), swarmSprite(1));
  sprites.push(chargerSprite(0), chargerSprite(1));
  sprites.push(eliteSprite(0), eliteSprite(1));
  sprites.push(dummySprite());

  const bolt = new SpriteCanvas(16, 8);
  bolt.diamond(8, 4, 8, 3, [255, 235, 59, 255]);
  bolt.diamond(8, 4, 5, 2, WHITE);
  sprites.push(bolt.toDef('proj_bolt'));

  const orb = new SpriteCanvas(14, 14);
  orb.ellipse(7, 7, 6, 6, [0, 229, 255, 255]);
  orb.ellipse(7, 7, 3, 3, WHITE);
  sprites.push(orb.toDef('proj_orb'));

  const shard = new SpriteCanvas(12, 12);
  shard.triangle(11, 6, 5, 1, [255, 145, 0, 255]);
  shard.triangle(11, 6, 5, 11, [255, 145, 0, 255]);
  shard.diamond(5, 6, 3, 2, [255, 224, 130, 255]);
  sprites.push(shard.toDef('proj_shard'));

  const xpSmall = new SpriteCanvas(12, 12);
  xpSmall.diamond(6, 6, 5, 5, [0, 200, 83, 255]);
  xpSmall.diamond(6, 6, 2, 2, [178, 255, 89, 255]);
  sprites.push(xpSmall.toDef('pickup_xp_small'));

  const xpLarge = new SpriteCanvas(18, 18);
  xpLarge.diamond(9, 9, 8, 8, [0, 150, 60, 255]);
  xpLarge.diamond(9, 9, 5, 5, [0, 230, 118, 255]);
  xpLarge.diamond(9, 9, 2, 2, WHITE);
  sprites.push(xpLarge.toDef('pickup_xp_large'));

  const heal = new SpriteCanvas(14, 14);
  heal.ellipse(7, 7, 6, 6, WHITE);
  heal.rect(6, 3, 3, 9, [0, 200, 83, 255]);
  heal.rect(3, 6, 9, 3, [0, 200, 83, 255]);
  sprites.push(heal.toDef('pickup_heal'));

  const jeweller = new SpriteCanvas(14, 14);
  jeweller.diamond(7, 7, 6, 6, [255, 193, 7, 255]);
  jeweller.diamond(7, 6, 3, 3, [255, 236, 179, 255]);
  jeweller.set(7, 3, WHITE);
  sprites.push(jeweller.toDef('pickup_jeweller'));

  const spark = new SpriteCanvas(16, 16);
  spark.diamond(8, 8, 7, 2, [255, 213, 79, 255]);
  spark.diamond(8, 8, 2, 7, [255, 213, 79, 255]);
  spark.ellipse(8, 8, 2, 2, WHITE);
  sprites.push(spark.toDef('fx_spark'));

  return sprites;
}
