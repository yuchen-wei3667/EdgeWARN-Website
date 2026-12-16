import { readFileSync } from 'node:fs';

/**
 * `OutlookSources` read from this folder: SPC layers as `spc-day{n}-{cat|torn|wind|hail}.json` (days 4-5 as
 * `spc-day{n}-prob.json`), the ERO as `ero-day{n}.json`, and the SPC text as `spc-day{n}otlk.txt` (days 1-3)
 * or `spc-day48.txt`. `names` swaps a file for another (`{ 'ero-day3': 'ero-day3-edgemont' }`); a file
 * that is not here is an empty collection. `calls` counts every read.
 */
export function fixtureSources(names = {}) {
  const calls = [];
  const read = (name, ext) => {
    calls.push(name);
    try {
      return readFileSync(new URL(`./${names[name] ?? name}.${ext}`, import.meta.url), 'utf8');
    } catch {
      return null;
    }
  };
  const json = name => {
    const text = read(name, 'json');
    return text ? JSON.parse(text) : { type: 'FeatureCollection', features: [] };
  };
  return {
    calls,
    spcLayer: async (day, layer) => json(day >= 4 ? `spc-day${day}-prob` : `spc-day${day}-${layer}`),
    wpcEro: async day => json(`ero-day${day}`),
    spcText: async day => read(day >= 4 ? 'spc-day48' : `spc-day${day}otlk`, 'txt') ?? '',
  };
}
