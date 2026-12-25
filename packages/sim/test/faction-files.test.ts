import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { FACTIONS, factionJsonSchema } from '@mana/engine';
import { describe, expect, it } from 'vitest';

// Faction folders live in the engine; these checks need the file system, so they live here.
const dir = new URL('../../engine/src/factions/', import.meta.url);

describe('faction folders', () => {
  it('faction.schema.json is up to date (npm run -w @mana/engine faction-schema)', () => {
    const onDisk = JSON.parse(readFileSync(new URL('faction.schema.json', dir), 'utf8')) as unknown;
    expect(onDisk).toEqual(JSON.parse(JSON.stringify(factionJsonSchema())));
  });

  it('every faction folder is registered, under its folder name', () => {
    const folders = readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && existsSync(new URL(`${d.name}/faction.json`, dir)))
      .map((d) => d.name);
    expect(folders.sort()).toEqual(
      Object.keys(FACTIONS)
        .filter((f) => f !== 'generic')
        .sort(),
    );
    for (const f of folders) expect(FACTIONS[f]!.id).toBe(f);
  });
});
