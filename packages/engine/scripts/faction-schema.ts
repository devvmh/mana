/**
 * Writes src/factions/faction.schema.json from the zod FactionSchema, so editors can autocomplete
 * and check faction.json files. Run: npm run -w @mana/engine faction-schema
 */
import { writeFileSync } from 'node:fs';
import { factionJsonSchema } from '../src/factions/schema.ts';

const out = new URL('../src/factions/faction.schema.json', import.meta.url);
writeFileSync(out, JSON.stringify(factionJsonSchema(), null, 2) + '\n');
console.log(`wrote ${out.pathname}`);
