/**
 * The lightning-flash marker: Lucide "zap" outline as corner points in its 24-unit box. The map's sprite and the landing
 * page's toolkit map draw it.
 */
const BOLT_POINTS = [[13, 2], [3, 14], [12, 14], [11, 22], [21, 10], [12, 10]] as const;

/** Draws the bolt filling a `size` square at the context's origin. */
export function drawBolt(context: CanvasRenderingContext2D, size: number, color: string, outline: string): void {
    context.save();
    context.scale(size / 24, size / 24);
    context.beginPath();
    for (const [x, y] of BOLT_POINTS) context.lineTo(x, y);
    context.closePath();
    context.lineJoin = 'round';
    // Stroked under the fill, so only the outer half of the outline shows and the bolt stays full.
    context.lineWidth = 3;
    context.strokeStyle = outline;
    context.stroke();
    context.fillStyle = color;
    context.fill();
    context.restore();
}
