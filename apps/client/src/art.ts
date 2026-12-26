import { Assets, type Texture } from 'pixi.js';

/**
 * Unit and building art. Each faction keeps its own pictures beside its data, in
 * packages/engine/src/factions/<faction>/art/<defId>.svg, so a mod's art travels with it.
 * Anything without a picture falls back to the placeholder glyph.
 */
const URLS: Record<string, string> = Object.fromEntries(
  Object.entries(
    import.meta.glob<string>('../../../packages/engine/src/factions/*/art/*.svg', {
      eager: true,
      query: '?url',
      import: 'default',
    }),
  ).map(([path, url]) => [path.replace(/^.*\/(.*)\.svg$/, '$1'), url]),
);

export const artUrl = (defId: string): string | undefined => URLS[defId];

const textures = new Map<string, Texture>();
let loading: Promise<void> | null = null;

/** Rasterise every SVG once, crisp enough for close zoom. */
export function loadArt(): Promise<void> {
  loading ??= Promise.all(
    Object.entries(URLS).map(async ([id, src]) => {
      try {
        const t = await Assets.load<Texture>({ src, data: { resolution: 4 } });
        textures.set(id, t);
      } catch {
        /* keep the glyph */
      }
    }),
  ).then(() => undefined);
  return loading;
}

export const artTexture = (defId: string): Texture | undefined => textures.get(defId);
