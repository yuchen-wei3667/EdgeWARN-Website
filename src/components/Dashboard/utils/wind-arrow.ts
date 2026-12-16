const COMPASS_DIRECTIONS = [
  'N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE',
  'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW',
];

export function parseWindLabel(label: string): { directionDegrees: number | null; speedMph: number | null } {
  const directionIndex = COMPASS_DIRECTIONS.indexOf(label.trim().split(/\s+/)[0]?.toUpperCase() ?? '');
  const speedMatch = label.match(/(\d+(?:\.\d+)?)(?:\s+to\s+(\d+(?:\.\d+)?))?\s*mph\b/i);
  return {
    directionDegrees: directionIndex < 0 ? null : directionIndex * 22.5,
    speedMph: speedMatch ? Math.max(Number(speedMatch[1]), Number(speedMatch[2] ?? speedMatch[1])) : null,
  };
}

// Weather wind directions name the source; the arrow points where the air travels.
export function windArrowRotation(directionDegrees: number | null, speedMph: number | null): number | null {
  if (directionDegrees == null || !Number.isFinite(directionDegrees) || speedMph == null || speedMph < 1) return null;
  return ((directionDegrees + 180) % 360 + 360) % 360;
}

export function windArrowSize(speedMph: number | null): number {
  return 14 * (1 + Math.min(Math.max(speedMph ?? 0, 0), 30) / 30);
}
