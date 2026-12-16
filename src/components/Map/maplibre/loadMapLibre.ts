'use client';

/**
 * Load MapLibre and point it at the two worker modules copied into `public/`.
 *
 * Next.js does not preserve the worker's relative import of
 * `maplibre-gl-shared.mjs` when it processes MapLibre's default worker URL.
 * The resulting worker receives an HTML fallback and fails MIME validation,
 * leaving the map mounted but unable to request its style or tiles.
 */
export async function loadMapLibre() {
    const maplibre = await import('maplibre-gl');
    maplibre.setWorkerUrl('/maplibre/maplibre-gl-worker.mjs');
    return maplibre;
}
