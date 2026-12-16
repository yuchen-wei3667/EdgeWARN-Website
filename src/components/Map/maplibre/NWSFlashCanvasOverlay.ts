import type { Map as MapLibreMap } from 'maplibre-gl';

type FlashGeometry = GeoJSON.Polygon | GeoJSON.MultiPolygon;
type FlashFeature = GeoJSON.Feature<FlashGeometry>;

export function getFlashingNWSFeatures(collection: GeoJSON.FeatureCollection<GeoJSON.MultiPolygon>): FlashFeature[] {
    return collection.features.filter(
        (feature) => (feature.properties as { _flash?: number } | null)?._flash === 1,
    );
}

/** One pulse: white in, a short hold, white out, in ms. */
const PULSE_MS = 1200;

/**
 * A separate composited canvas for the white warning flash. MapLibre keeps
 * rendering the static event-colored outline; changing this canvas's opacity
 * does not schedule a MapLibre frame or redraw the basemap/weather layers.
 *
 * Settings › Map › Flash warning outlines: a tornado, severe thunderstorm or flash flood warning that arrives
 * pulses once, then holds its outline. Off, or with Motion reduced, nothing pulses.
 */
export class NWSFlashCanvasOverlay {
    private readonly map: MapLibreMap;
    private readonly canvas: HTMLCanvasElement;
    private readonly allowed: () => boolean;
    private animation: Animation | null = null;
    private fallbackTimer: number | null = null;
    private features: FlashFeature[] = [];
    /** Warnings already pulsed, so each pulses once, when it first appears. */
    private readonly seen = new Set<string | number>();
    private frame: number | null = null;
    private disposed = false;

    /** `allowed` says whether a pulse may run now (the setting is on and motion is not reduced). */
    constructor(map: MapLibreMap, allowed: () => boolean) {
        this.map = map;
        this.allowed = allowed;
        this.canvas = document.createElement('canvas');
        this.canvas.className = 'nws-flash-canvas';
        this.canvas.setAttribute('aria-hidden', 'true');
        this.canvas.style.display = 'none';
        this.canvas.style.opacity = '0';
        map.getCanvasContainer().appendChild(this.canvas);
        map.on('move', this.scheduleDraw);
        map.on('resize', this.scheduleDraw);
    }

    setData(collection: GeoJSON.FeatureCollection<GeoJSON.MultiPolygon>): void {
        const flashing = getFlashingNWSFeatures(collection);
        const arrived = flashing.filter((feature) => feature.id !== undefined && !this.seen.has(feature.id));
        for (const feature of flashing) if (feature.id !== undefined) this.seen.add(feature.id);
        if (arrived.length === 0 || !this.allowed()) return;
        this.features = arrived;
        this.canvas.style.display = 'block';
        this.draw();
        this.pulse();
    }

    clear(): void {
        this.features = [];
        this.seen.clear();
        this.stopFlashing();
        this.clearCanvas();
    }

    dispose(): void {
        this.disposed = true;
        this.map.off('move', this.scheduleDraw);
        this.map.off('resize', this.scheduleDraw);
        if (this.frame !== null) window.cancelAnimationFrame(this.frame);
        this.stopFlashing();
        this.frame = null;
        this.canvas.remove();
    }

    private readonly scheduleDraw = (): void => {
        if (this.disposed || this.features.length === 0 || this.frame !== null) return;
        this.frame = window.requestAnimationFrame(() => {
            this.frame = null;
            this.draw();
        });
    };

    private clearCanvas(): void {
        const context = this.canvas.getContext('2d');
        if (context) context.clearRect(0, 0, this.canvas.width, this.canvas.height);
    }

    /** One white pulse over the new warnings, then the canvas hides and the event-coloured outline holds. */
    private pulse(): void {
        this.stopFlashing();
        const finish = () => {
            this.features = [];
            this.canvas.style.display = 'none';
            this.canvas.style.opacity = '0';
            this.clearCanvas();
        };
        if (typeof this.canvas.animate === 'function') {
            this.animation = this.canvas.animate(
                [{ opacity: 0 }, { opacity: 1, offset: 0.2 }, { opacity: 1, offset: 0.6 }, { opacity: 0 }],
                { duration: PULSE_MS, easing: 'ease-in-out' },
            );
            this.animation.onfinish = finish;
            return;
        }
        this.canvas.style.opacity = '1';
        this.fallbackTimer = window.setTimeout(() => { this.fallbackTimer = null; finish(); }, PULSE_MS);
    }

    private stopFlashing(): void {
        this.animation?.cancel();
        this.animation = null;
        if (this.fallbackTimer !== null) window.clearTimeout(this.fallbackTimer);
        this.fallbackTimer = null;
        this.canvas.style.opacity = '0';
    }

    private draw(): void {
        if (this.disposed) return;
        const mapCanvas = this.map.getCanvas();
        const width = mapCanvas.clientWidth;
        const height = mapCanvas.clientHeight;
        if (width <= 0 || height <= 0) return;

        const pixelRatio = window.devicePixelRatio || 1;
        const renderWidth = Math.max(1, Math.round(width * pixelRatio));
        const renderHeight = Math.max(1, Math.round(height * pixelRatio));
        if (this.canvas.width !== renderWidth) this.canvas.width = renderWidth;
        if (this.canvas.height !== renderHeight) this.canvas.height = renderHeight;
        this.canvas.style.width = `${width}px`;
        this.canvas.style.height = `${height}px`;

        const context = this.canvas.getContext('2d');
        if (!context) return;
        context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
        context.clearRect(0, 0, width, height);
        context.strokeStyle = '#ffffff';
        context.lineJoin = 'round';
        context.lineCap = 'round';

        for (const feature of this.features) {
            const polygons = feature.geometry.type === 'Polygon'
                ? [feature.geometry.coordinates]
                : feature.geometry.coordinates;
            context.beginPath();
            for (const polygon of polygons) {
                for (const ring of polygon) {
                    ring.forEach(([longitude, latitude], index) => {
                        const point = this.map.project([longitude, latitude]);
                        if (index === 0) context.moveTo(point.x, point.y);
                        else context.lineTo(point.x, point.y);
                    });
                    context.closePath();
                }
            }
            context.lineWidth = Number(feature.properties?._weight) || 4;
            context.stroke();
        }
    }
}
