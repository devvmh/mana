import { Assets, type Texture } from 'pixi.js';
import { RENAMED_UNITS } from '@mana/engine';

/**
 * Unit and building art. Each faction keeps its own pictures beside its data, in
 * packages/engine/src/factions/<faction>/art/<defId>.svg, so a mod's art travels with it.
 * Anything without a picture falls back to the placeholder glyph.
 *
 * Two kinds: flat SVG icons (drawn inside the unit's token), and painted PNG sprites
 * (docs/sprites.md: 256 px frame, feet on the 7/8 line), which stand on the token like a
 * miniature on its base. A PNG wins over an SVG of the same id.
 *
 * Hell pieces: each faction may paint its own Delver, Warden and Gate
 * (<prefix>-delver.png etc. in its art folder); the shared pieces (demons, larva, husk,
 * wells, and fallbacks hell-delver / hell-warden / hell-gate) live in packages/engine/src/hell/art.
 */
const glob = (files: Record<string, string>) =>
  Object.entries(files).map(([path, url]) => [path.replace(/^.*\/(.*)\.(svg|png)$/, '$1'), url] as const);
const SVG = glob(
  import.meta.glob<string>('../../../packages/engine/src/factions/*/art/*.svg', {
    eager: true,
    query: '?url',
    import: 'default',
  }),
);
const PNG = glob(
  import.meta.glob<string>(
    ['../../../packages/engine/src/factions/*/art/*.png', '../../../packages/engine/src/hell/art/*.png'],
    { eager: true, query: '?url', import: 'default' },
  ),
);
const URLS: Record<string, string> = Object.fromEntries([...SVG, ...PNG]);
const PAINTED = new Set(PNG.map(([id]) => id));

/** A renamed unit's old id (an old save or replay) uses the new id's picture. */
const canon = (id: string) => RENAMED_UNITS[id] ?? id;
export const artUrl = (defId: string): string | undefined => URLS[canon(defId)];
/** Painted (raster) sprite: stands on its token rather than fitting inside it. */
export const isPainted = (defId: string): boolean => PAINTED.has(canon(defId));

/** Painted terrain (scripts/terrain-art.py): seamless fills, edge bands and the scorch decal. */
const TERRAIN = Object.entries(
  import.meta.glob<string>('./overworld/terrain/*.webp', { eager: true, query: '?url', import: 'default' }),
).map(([path, url]) => [`terrain-${path.replace(/^.*\/(.*)\.webp$/, '$1')}`, url] as const);

/** Faction textures that tile (bridge decks): <prefix>-bridge.webp, running lengthwise top to bottom. */
const DECKS = Object.entries(
  import.meta.glob<string>('../../../packages/engine/src/factions/*/art/*.webp', {
    eager: true,
    query: '?url',
    import: 'default',
  }),
).map(([path, url]) => [path.replace(/^.*\/(.*)\.webp$/, '$1'), url] as const);

const textures = new Map<string, Texture>();
let loading: Promise<void> | null = null;

/**
 * Automated browsers (the e2e tests) play with placeholder pieces: loading a few megabytes of
 * pictures per page made them slow and flaky. `?art=1` turns the art back on (the art tests),
 * `?art=0` turns it off anywhere.
 */
export function artEnabled(): boolean {
  const p = new URLSearchParams(location.search).get('art');
  if (p !== null) return p !== '0';
  return !navigator.webdriver;
}

/** Load every picture once (SVGs rasterised at 4x, crisp enough for close zoom). */
export function loadArt(): Promise<void> {
  if (!artEnabled()) return Promise.resolve();
  loading ??= Promise.all(
    Object.entries(URLS).map(async ([id, src]) => {
      try {
        const t = await Assets.load<Texture>(PAINTED.has(id) ? src : { src, data: { resolution: 4 } });
        textures.set(id, t);
      } catch {
        /* keep the glyph */
      }
    }),
  )
    .then(() =>
      Promise.all(
        [...TERRAIN, ...DECKS].map(async ([id, src]) => {
          try {
            const t = await Assets.load<Texture>(src);
            t.source.style.addressMode = 'repeat';
            textures.set(id, t);
          } catch {
            /* flat colours instead */
          }
        }),
      ),
    )
    .then(() => undefined);
  return loading;
}

export const artTexture = (defId: string): Texture | undefined => textures.get(canon(defId));

/** Ids of the pictures that loaded (for the art tests). */
export const loadedArt = (): string[] => [...textures.keys()];
