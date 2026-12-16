import type { Colormap } from '../../../types/connection.ts';
import { EXPORT_BURN_IN } from '../../../config/models/export.ts';
import { colormapStops, formatLegendValue, getColormapTicks, thinColormapTicks } from '@edgewarn/web-utils/colormap';
import { isComparisonPanel, type PanelEntry } from '../../../components/ModelViewer/viewerComparison.ts';
import { dataCredit } from '../../../components/ModelViewer/viewerStatus.ts';
import { describeSpec, getModelField, heightContourFieldForModel, isVectorField, getDataset, type EnsembleProduct } from '@edgewarn/web-utils/models';
import type { OperandId } from '../compare/types.ts';
import { leadLabel } from '../viewerFrames.ts';
import { slugify } from '../../helpers/format.ts';

/** The drawing calls the compositor makes; a browser 2D context (on- or off-screen) satisfies it. */
type ComposeContext = Pick<CanvasRenderingContext2D,
    'drawImage' | 'fillRect' | 'fillText' | 'measureText' | 'createLinearGradient' | 'save' | 'restore' | 'fillStyle' | 'font' | 'textAlign' | 'textBaseline'>;

interface BurnIns {
    title: string;
    initText: string;
    validText: string;
    colormap: Colormap | null;
    credit: string;
    /** The logo, drawn bottom left on the map; absent when it could not be loaded. */
    logo?: CanvasImageSource | null;
    size: { width: number; height: number };
}

const B = EXPORT_BURN_IN;
const ELLIPSIS = '…';
const fontOf = (px: number, weight: number) => `${weight} ${px}px ${B.font}`;

/** The text cut down, with an ellipsis, until it fits `maxWidth` in the context's current font. */
function fitText(ctx: ComposeContext, text: string, maxWidth: number): string {
    if (ctx.measureText(text).width <= maxWidth) return text;
    let lo = 0, hi = text.length;
    while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        if (ctx.measureText(text.slice(0, mid) + ELLIPSIS).width <= maxWidth) lo = mid; else hi = mid - 1;
    }
    return lo > 0 ? text.slice(0, lo) + ELLIPSIS : '';
}

function line(ctx: ComposeContext, text: string, x: number, y: number, maxWidth: number, px: number, weight: number, color: string): number {
    ctx.font = fontOf(px, weight);
    ctx.fillStyle = color;
    const fitted = fitText(ctx, text, maxWidth);
    if (fitted) ctx.fillText(fitted, x, y);
    return ctx.measureText(fitted).width;
}

/** `Valid Thu 5 Nov…` splits into its label and its value, so the header's rows line up in two columns. */
const splitLabel = (text: string): [string, string] => {
    const at = text.indexOf(' ');
    return at < 0 ? ['', text] : [text.slice(0, at).replace(/:$/, ''), text.slice(at + 1)];
};

/**
 * Heights of the opaque header and footer bands, from the output size alone, so the render map can keep the region
 * between them before any text is known, and every frame of a video keeps the same bands.
 */
export function burnInInsets(size: { width: number; height: number }, rows = 2): { top: number; bottom: number } {
    const s = Math.min(size.width, size.height);
    const head = s * B.headerSize, meta = s * B.metaSize, tick = s * B.tickSize, credit = s * B.creditSize;
    const gap = (px: number) => px * B.lineGap;
    const pad = (px: number) => px * B.bandPad;
    // The title, then the valid row and, for a single model, the init row, at every size.
    const top = pad(head) + head + (rows ? gap(head) * 2 + meta * rows + gap(meta) * (rows - 1) : 0) + pad(head);
    const scale = s * B.colorbarHeight + gap(tick) + tick;
    const bottom = pad(credit) * 2 + scale + pad(credit) * 2;
    return { top: Math.ceil(top), bottom: Math.ceil(bottom) };
}

/**
 * Draws one export frame: the map bitmap edge to edge, then a header band (title and units, then the
 * valid and init times as two label and value rows), then a footer band (full-width colorbar, tick labels with the
 * unit on the last). The data credit is drawn on the map, in its bottom right corner above the colorbar. Lengths scale
 * with the output's short side, and every text is cut to stay inside the margins, so all size presets lay out the same way.
 */
export function composeFrame(ctx: ComposeContext, mapCanvas: CanvasImageSource, burnIns: BurnIns): void {
    const { width: W, height: H } = burnIns.size;
    const s = Math.min(W, H);
    const m = s * B.margin;
    const head = s * B.headerSize, meta = s * B.metaSize, tick = s * B.tickSize, credit = s * B.creditSize;
    const gap = (px: number) => px * B.lineGap;
    const pad = (px: number) => px * B.bandPad;
    const inner = W - 2 * m;

    ctx.save();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.drawImage(mapCanvas, 0, 0, W, H);

    // Header: the title and units on one line; under it the valid and init times, labels muted and values aligned.
    const separator = '  |  ';
    // A comparison has no run to show; a wide frame has room for every time on the title line.
    const comparison = burnIns.initText === '';
    const inline = oneLine(burnIns.size, comparison);
    // A comparison's title leaves the units to the colorbar, whose last tick carries them.
    const units = !comparison && burnIns.colormap?.units ? ` (${burnIns.colormap.units})` : '';
    const inlineText = [burnIns.validText, burnIns.initText].filter(Boolean).join(separator);
    const titleText = burnIns.title + units;
    ctx.font = fontOf(head, B.titleWeight);
    const fullTitleW = ctx.measureText(titleText).width;
    ctx.font = fontOf(head, B.bodyWeight);
    const sepW = ctx.measureText(separator).width;
    // A comparison has no single run, so its valid time joins the title line instead of getting rows of its own.
    const rows = inline ? [] : [splitLabel(burnIns.validText), splitLabel(burnIns.initText)];
    const insets = burnInInsets(burnIns.size, rows.length);
    const validTextW = inline ? ctx.measureText(inlineText).width : 0;
    // The one line is made smaller to fit before anything is cut.
    const k = inline ? Math.min(1, Math.max(B.inlineMinScale, inner / (fullTitleW + validTextW + sepW))) : 1;
    const hs = head * k;
    const validW = inline ? validTextW * k + sepW * k : 0;

    ctx.fillStyle = B.colors.band;
    ctx.fillRect(0, 0, W, insets.top);
    const y = pad(head) + (head - hs) / 2;
    const titleW = line(ctx, titleText, m, y, Math.min(fullTitleW * k, inner - validW), hs, B.titleWeight, B.colors.text);
    if (inline) {
        const x = m + titleW;
        line(ctx, separator, x, y, sepW * k, hs, B.bodyWeight, B.colors.muted);
        line(ctx, inlineText, x + sepW * k, y, Math.max(0, inner - (x - m) - sepW * k), hs, B.bodyWeight, B.colors.muted);
    }

    ctx.font = fontOf(meta, B.bodyWeight);
    const labelW = Math.max(...rows.map(([label]) => ctx.measureText(label).width)) + gap(meta) * 3;
    rows.forEach(([label, value], i) => {
        const rowY = y + head + gap(head) * 2 + i * (meta + gap(meta));
        line(ctx, label, m, rowY, labelW, meta, B.bodyWeight, B.colors.muted);
        line(ctx, value, m + labelW, rowY, inner - labelW, meta, B.bodyWeight, B.colors.text);
    });

    // Footer: colorbar across the width, tick labels under it.
    const stops = colormapStops(burnIns.colormap);
    const bar = s * B.colorbarHeight;
    const footerH = insets.bottom;
    const top = H - footerH;
    ctx.fillStyle = B.colors.band;
    ctx.fillRect(0, top, W, footerH);

    if (burnIns.colormap && stops.length) {
        ctx.font = fontOf(tick, B.bodyWeight);
        const x0 = m, barW = inner;
        const barY = top + pad(credit) * 2;
        const gradient = ctx.createLinearGradient(x0, 0, x0 + barW, 0);
        for (const stop of stops) gradient.addColorStop(Math.min(1, Math.max(0, stop.percent / 100)), `rgb(${stop.rgb[0]}, ${stop.rgb[1]}, ${stop.rgb[2]})`);
        ctx.fillStyle = gradient;
        ctx.fillRect(x0, barY, barW, bar);

        const ticks = thinColormapTicks(getColormapTicks(burnIns.colormap), Math.max(2, Math.floor(barW / (tick * B.tickSpacing))));
        ctx.fillStyle = B.colors.tick;
        const shown = ticks.filter(t => t.percent >= 0 && t.percent <= 100);
        const unit = burnIns.colormap.units;
        for (const t of shown) {
            // The last label carries the unit, so the scale reads on its own.
            const label = formatLegendValue(t.value) + (unit && t === shown[shown.length - 1] ? ` ${unit}` : '');
            const w = ctx.measureText(label).width;
            const at = x0 + (barW * t.percent) / 100;
            const x = Math.min(Math.max(at - w / 2, x0), x0 + barW - w);
            // The mark sits at the value itself, so a label pushed in from an edge still points at the right place.
            const markW = Math.max(1, s * B.tickMarkWidth);
            ctx.fillRect(Math.min(Math.max(at - markW / 2, x0), x0 + barW - markW), barY + bar, markW, gap(tick) * B.tickMarkLength);
            ctx.fillText(label, x, barY + bar + gap(tick));
        }
    }

    // The data credit sits on the map, in its bottom right corner just above the colorbar, on a translucent plate.
    ctx.font = fontOf(credit, B.bodyWeight);
    const creditText = fitText(ctx, burnIns.credit, inner);
    if (creditText) {
        const textW = ctx.measureText(creditText).width;
        const padX = pad(credit), padY = pad(credit) * B.creditPlatePad;
        const plateH = credit + padY * 2;
        ctx.fillStyle = B.colors.plate;
        // The plate runs to the image's edge; the text keeps the same margin as the rest of the burn-in.
        ctx.fillRect(W - m - textW - padX, top - plateH, m + textW + padX, plateH);
        ctx.fillStyle = B.colors.text;
        ctx.fillText(creditText, W - m - textW, top - plateH + padY);
    }

    // The EdgeWARN logo sits on the map, in the bottom left corner just above the colorbar.
    if (burnIns.logo) {
        const size = s * B.logoSize;
        ctx.drawImage(burnIns.logo, m, top - size - pad(credit), size, size);
    }
    ctx.restore();
}

const PRODUCT_WORDS: Record<EnsembleProduct, string> = {
    mean: 'mean', sprd: 'spread', nsprd: 'normalized spread', prob: 'probability', member: 'member', min: 'minimum', max: 'maximum',
    exceed: 'chance', p10: '10th percentile', p50: 'median', p90: '90th percentile',
};

const utcFormat = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** `Wed 4 Nov 2026, 18:00 UTC · 1:00 PM EST`; the local part is dropped where local time is UTC. */
export function timeText(ms: number, timeZone?: string): string {
    // Built from parts so ICU punctuation changes cannot alter the burn-in.
    const p = Object.fromEntries(utcFormat.formatToParts(ms).map(part => [part.type, part.value]));
    const utc = `${p.weekday} ${p.day} ${p.month} ${p.year}, ${p.hour}:${p.minute} UTC`;
    const local = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
    const parts = local.formatToParts(ms);
    const zone = parts.find(p => p.type === 'timeZoneName')?.value ?? '';
    if (zone === 'UTC' || zone === 'GMT') return utc;
    const sameDay = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms)
        === new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms);
    const day = sameDay ? '' : `${new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short' }).format(ms)} `;
    return `${utc} · ${day}${local.format(ms)}`;
}

/** Whether the times share the title line: always for a comparison (no single run), and for any wide frame. Decided by size alone, so every frame keeps the same bands. */
const oneLine = (size: { width: number; height: number }, comparison: boolean): boolean => comparison || size.width / size.height >= B.oneLineAspect;

/** Header rows under the title. */
export const headerRows = (entry: PanelEntry, size: { width: number; height: number }): number => oneLine(size, isComparisonPanel(entry)) ? 0 : 2;

/** Title, run and valid lines and the data credit for a panel at one valid time. `initMs` is the model run; null for a comparison. */
export function burnInText(entry: PanelEntry, validMs: number, initMs: number | null, timeZone?: string, operandInits: Partial<Record<OperandId, number>> = {}): Omit<BurnIns, 'colormap' | 'size'> {
    const fieldLabel = getModelField(entry.field)?.label ?? entry.field;
    if (isComparisonPanel(entry)) {
        // Each model with its own run as `DD/HHZ` (UTC), for example `HRRR 05/12Z`.
        const runStamp = (ms: number) => { const d = new Date(ms); return ` ${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCHours()).padStart(2, '0')}Z`; };
        const chip = describeSpec(entry.compare).chip;
        const names = entry.compare.operands.map(o => getDataset(o.model).shortLabel + (operandInits[o.id] === undefined ? '' : runStamp(operandInits[o.id]!)));
        const credits = [...new Set(entry.compare.operands.flatMap(o => creditParts(o.model)))];
        return {
            // The field label of a blend already says "Blend"; the comparison kind is added only where it does not.
            title: `${fieldLabel}${fieldLabel.includes(chip) ? '' : ` ${chip}`} · ${names.join(', ')}`,
            initText: '',
            validText: `Valid ${timeText(validMs, timeZone)}`,
            credit: credits.join(' · '),
        };
    }
    const dataset = getDataset(entry.model);
    const product = dataset.ensemble ? ` ${PRODUCT_WORDS[entry.product]}${entry.product === 'member' && entry.member !== undefined ? ` ${entry.member}` : ''}` : '';
    const lead = initMs === null ? '' : ` (${leadLabel(Math.round((validMs - initMs) / 60_000))})`;
    // Whatever else is drawn over the field is named, under the same conditions the viewer draws it.
    const def = getModelField(entry.field);
    const contourable = entry.product === 'mean' || entry.product === 'member' || !dataset.ensemble;
    const plotted = [
        entry.showIsobars && dataset.capabilities.isobars && contourable ? 'MSLP isobars' : null,
        entry.showBarbs && dataset.capabilities.barbs && def && isVectorField(def, entry.model) ? 'wind barbs' : null,
        heightContourFieldForModel(entry.field, entry.model, entry.product) ? 'height contours' : null,
    ].filter((x): x is string => x !== null);
    return {
        title: `${dataset.shortLabel}${product} · ${fieldLabel}${plotted.length ? ` + ${plotted.join(', ')}` : ''}`,
        initText: initMs === null ? 'Init: latest run' : `Init ${timeText(initMs, timeZone)}`,
        validText: `Valid ${timeText(validMs, timeZone)}${lead}`,
        credit: creditParts(entry.model).join(' · '),
    };
}

function creditParts(model: PanelEntry['model']): string[] {
    const dataset = getDataset(model);
    const credit = dataCredit(dataset);
    if (!credit) return [`Data: ${dataset.about.provider} ${dataset.shortLabel}`];
    return [credit.attribution, credit.derived].filter((x): x is string => !!x);
}

const stamp = (ms: number) => {
    const d = new Date(ms);
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}-${p(d.getUTCHours())}${p(d.getUTCMinutes())}z`;
};

/** `edgewarn_hrrr_t2m_20261104-1800z.png`; a video names its first and last valid time. */
export function exportFileName(entry: PanelEntry, times: readonly number[], ext: string): string {
    const what = isComparisonPanel(entry)
        ? [describeSpec(entry.compare).kind, ...entry.compare.operands.map(o => o.model), entry.compare.operands[0].fieldId]
        : [entry.model, entry.field];
    const when = times.length > 1 ? `${stamp(times[0])}-${stamp(times[times.length - 1])}` : times.length ? stamp(times[0]) : 'export';
    return `edgewarn_${what.map(slugify).filter(Boolean).join('_')}_${when}.${ext}`;
}
