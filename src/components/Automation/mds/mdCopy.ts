/**
 * The MD card's title and accent from the product's `Concerning...` line: the plain words for the common
 * concerns, each with the NWS watch event whose official colour the card takes. A concern that is not in
 * the table keeps its own words, in sentence case, and the SPC MD red.
 */

interface ConcernCopy {
  title: string;
  /** The NWS event whose colour the accent takes, or null for the MD red. */
  colorEvent: string | null;
}

/** First match wins; `$1` is the likelihood ("likely", "possible", "unlikely") when the pattern has one. */
const CONCERNS: { pattern: RegExp; title: string; colorEvent: string | null }[] = [
  { pattern: /tornado watch (?:is )?(likely|possible|unlikely)/i, title: 'Tornado watch $1', colorEvent: 'Tornado Watch' },
  { pattern: /severe thunderstorm watch (?:is )?(likely|possible|unlikely)/i, title: 'Severe thunderstorm watch $1', colorEvent: 'Severe Thunderstorm Watch' },
  { pattern: /tornado watch (\d+)/i, title: 'Tornado Watch $1 update', colorEvent: 'Tornado Watch' },
  { pattern: /severe thunderstorm watch (\d+)/i, title: 'Severe Thunderstorm Watch $1 update', colorEvent: 'Severe Thunderstorm Watch' },
  { pattern: /severe potential.*?watch (likely|possible|unlikely)/i, title: 'Severe storms, watch $1', colorEvent: 'Severe Thunderstorm Watch' },
  { pattern: /flash flooding (likely|possible|unlikely)/i, title: 'Flash flooding $1', colorEvent: 'Flash Flood Watch' },
  { pattern: /blizzard/i, title: 'Blizzard conditions', colorEvent: 'Winter Storm Watch' },
  { pattern: /snow squall/i, title: 'Snow squalls', colorEvent: 'Winter Storm Watch' },
  { pattern: /heavy snow/i, title: 'Heavy snow', colorEvent: 'Winter Storm Watch' },
  { pattern: /freezing rain/i, title: 'Freezing rain', colorEvent: 'Winter Storm Watch' },
  { pattern: /winter mixed precipitation|sleet/i, title: 'Wintry mix', colorEvent: 'Winter Storm Watch' },
  { pattern: /heavy rain/i, title: 'Heavy rain', colorEvent: 'Flash Flood Watch' },
];

/** "Severe potential...Tornado Watch likely" in plain words. */
export function concernCopy(concerning: string | null): ConcernCopy {
  const text = (concerning ?? '').trim();
  for (const { pattern, title, colorEvent } of CONCERNS) {
    const match = text.match(pattern);
    if (match) return { title: title.replace('$1', (match[1] ?? '').toLowerCase()), colorEvent };
  }
  const plain = text.replace(/\.{3,}/g, ', ').replace(/\s+/g, ' ').toLowerCase().replace(/^./, letter => letter.toUpperCase());
  return { title: plain || 'Mesoscale discussion', colorEvent: null };
}
