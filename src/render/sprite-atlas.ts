/**
 * Swappable SpriteAtlas: procedural RGBA8 packing now, Aseprite
 * `.png + .json` external sheets later. `buildProceduralAtlas` and
 * `parseAsepriteJson` are pure and Node-testable (no `document`).
 */

import { buildPlaceholderSprites } from './placeholder-sprites';

export interface AtlasRegion {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
  w: number;
  h: number;
  x: number;
  y: number;
}

export interface SpriteAtlasSource {
  width: number;
  height: number;
  pixels: Uint8Array | null;
  image: TexImageSource | null;
  regions: Record<string, AtlasRegion>;
}

const ATLAS_SIZE = 256;
const PADDING = 1;

function makeRegion(
  x: number,
  y: number,
  w: number,
  h: number,
  texWidth: number,
  texHeight: number,
): AtlasRegion {
  return {
    x,
    y,
    w,
    h,
    u0: x / texWidth,
    v0: y / texHeight,
    u1: (x + w) / texWidth,
    v1: (y + h) / texHeight,
  };
}

/**
 * Packs placeholder sprites into a single power-of-two RGBA8 atlas with
 * 1px transparent padding between regions (prevents UV bleeding under
 * rotation). `white_pixel` UVs are inset to its center texel so solid
 * quads/beams/bars sample a pure color.
 */
export function buildProceduralAtlas(): SpriteAtlasSource {
  const sprites = buildPlaceholderSprites();
  const pixels = new Uint8Array(ATLAS_SIZE * ATLAS_SIZE * 4);
  const regions: Record<string, AtlasRegion> = {};

  // Shelf packing, tallest first for a compact layout.
  const sorted = [...sprites].sort((a, b) => b.height - a.height);
  let cursorX = PADDING;
  let cursorY = PADDING;
  let shelfHeight = 0;
  for (const sprite of sorted) {
    if (cursorX + sprite.width + PADDING > ATLAS_SIZE) {
      cursorX = PADDING;
      cursorY += shelfHeight + PADDING;
      shelfHeight = 0;
    }
    if (cursorY + sprite.height + PADDING > ATLAS_SIZE) {
      throw new Error(`procedural atlas overflow packing ${sprite.name}`);
    }
    const x = cursorX;
    const y = cursorY;
    for (let row = 0; row < sprite.height; row += 1) {
      const srcOffset = row * sprite.width * 4;
      const dstOffset = ((y + row) * ATLAS_SIZE + x) * 4;
      pixels.set(
        sprite.pixels.subarray(srcOffset, srcOffset + sprite.width * 4),
        dstOffset,
      );
    }
    regions[sprite.name] = makeRegion(x, y, sprite.width, sprite.height, ATLAS_SIZE, ATLAS_SIZE);
    cursorX += sprite.width + PADDING;
    shelfHeight = Math.max(shelfHeight, sprite.height);
  }

  const white = regions['white_pixel'];
  if (white) {
    const insetX = (white.x + white.w / 2 - 0.5) / ATLAS_SIZE;
    const insetY = (white.y + white.h / 2 - 0.5) / ATLAS_SIZE;
    white.u0 = insetX;
    white.u1 = insetX + 1 / ATLAS_SIZE;
    white.v0 = insetY;
    white.v1 = insetY + 1 / ATLAS_SIZE;
  }

  return { width: ATLAS_SIZE, height: ATLAS_SIZE, pixels, image: null, regions };
}

interface AsepriteFrameRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

function readFrameRect(value: unknown): AsepriteFrameRect | null {
  if (typeof value !== 'object' || value === null) return null;
  const frame = (value as { frame?: unknown }).frame;
  if (typeof frame !== 'object' || frame === null) return null;
  const rect = frame as Partial<AsepriteFrameRect>;
  if (
    typeof rect.x !== 'number' ||
    typeof rect.y !== 'number' ||
    typeof rect.w !== 'number' ||
    typeof rect.h !== 'number'
  ) {
    return null;
  }
  return { x: rect.x, y: rect.y, w: rect.w, h: rect.h };
}

function registerRegion(
  regions: Record<string, AtlasRegion>,
  key: string,
  rect: AsepriteFrameRect,
  texWidth: number,
  texHeight: number,
): void {
  const region = makeRegion(rect.x, rect.y, rect.w, rect.h, texWidth, texHeight);
  regions[key] = region;
  const stripped = key.replace(/\.png$/i, '');
  if (stripped !== key) regions[stripped] = region;
}

/**
 * Parses Aseprite JSON metadata in both Hash
 * (`frames: { "name.png": { frame } }`) and Array
 * (`frames: [{ filename, frame }]`) schemas. Registers both the raw key
 * and the `.png`-stripped key. Malformed input yields an empty record.
 */
export function parseAsepriteJson(
  meta: unknown,
  texWidth: number,
  texHeight: number,
): Record<string, AtlasRegion> {
  const regions: Record<string, AtlasRegion> = {};
  if (typeof meta !== 'object' || meta === null) return regions;
  const frames = (meta as { frames?: unknown }).frames;
  if (Array.isArray(frames)) {
    for (const entry of frames) {
      if (typeof entry !== 'object' || entry === null) continue;
      const filename = (entry as { filename?: unknown }).filename;
      const rect = readFrameRect(entry);
      if (typeof filename === 'string' && rect) {
        registerRegion(regions, filename, rect, texWidth, texHeight);
      }
    }
  } else if (typeof frames === 'object' && frames !== null) {
    for (const [key, entry] of Object.entries(frames)) {
      const rect = readFrameRect(entry);
      if (rect) registerRegion(regions, key, rect, texWidth, texHeight);
    }
  }
  return regions;
}

/**
 * Browser-only seam for future Aseprite sheets: loads the PNG as an
 * HTMLImageElement and pairs it with parsed JSON regions.
 */
export function loadExternalSpriteSheet(
  pngUrl: string,
  jsonMeta: unknown,
): Promise<SpriteAtlasSource> {
  return new Promise((resolve, reject) => {
    if (typeof Image === 'undefined') {
      reject(new Error('loadExternalSpriteSheet requires a browser environment'));
      return;
    }
    const image = new Image();
    image.onload = () => {
      resolve({
        width: image.naturalWidth,
        height: image.naturalHeight,
        pixels: null,
        image,
        regions: parseAsepriteJson(jsonMeta, image.naturalWidth, image.naturalHeight),
      });
    };
    image.onerror = () => reject(new Error(`failed to load sprite sheet: ${pngUrl}`));
    image.src = pngUrl;
  });
}
