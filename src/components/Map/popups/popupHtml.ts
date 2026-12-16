/**
 * The blocks every map popup is built from (styles in popup.css). Builders return HTML strings so
 * MapLibre popups can use them, and every text and attribute value is escaped here. Only values typed
 * `{ html }` pass through, and those must come from another builder.
 */
import { escapeHtml } from '@/utils/helpers/html';
import { popupIconSvg, type PopupIconName } from './popupIcons';

/** Plain text, or markup another builder in this file produced. */
export type PopupValue = string | { html: string };

const content = (value: PopupValue): string => (typeof value === 'string' ? escapeHtml(value) : value.html);

/** Only data values (colours, percentages, angles) cross into styles, each as a custom property. */
const vars = (entries: Record<string, string | number | null | undefined>): string => {
    const style = Object.entries(entries)
        .filter(([, value]) => value !== null && value !== undefined && value !== '')
        .map(([name, value]) => `${name}:${escapeHtml(value)}`)
        .join(';');
    return style ? ` style="${style}"` : '';
};

type PopupSize = 'xs' | 'sm' | 'md' | 'mdw' | 'lg' | 'xl' | 'xxl';

export function popCard(body: string, { size = 'sm', edge }: { size?: PopupSize; edge?: string } = {}): string {
    return `<div class="ew-pop" data-size="${size}"${edge ? ` data-edge${vars({ '--pp-edge': edge })}` : ''}>${body}</div>`;
}

function popCloseButton(label = 'Close'): string {
    return `<button type="button" class="ew-pop__x" data-pop-close aria-label="${escapeHtml(label)}">${popupIconSvg('x')}</button>`;
}

interface PopupHeader {
    title: string;
    subtitle?: string | null;
    /** A line above the title ("At your location"). */
    kicker?: string | null;
    icon?: PopupIconName;
    /** The icon's colour; the popup accent when absent. */
    tone?: string;
    /** False for popups something else closes. */
    close?: boolean;
}

export function popHeader({ title, subtitle, kicker, icon, tone, close = true }: PopupHeader): string {
    return '<div class="ew-pop__head">'
        + (icon ? `<div class="ew-pop__icon"${vars({ '--pp-tone': tone })}>${popupIconSvg(icon)}</div>` : '')
        + '<div class="ew-pop__tx">'
        + (kicker ? `<p class="ew-pop__kicker">${escapeHtml(kicker)}</p>` : '')
        + `<h3 class="ew-pop__title">${escapeHtml(title)}</h3>`
        + (subtitle ? `<p class="ew-pop__sub">${escapeHtml(subtitle)}</p>` : '')
        + '</div>'
        + (close ? popCloseButton() : '')
        + '</div>';
}

export interface PopupReading {
    label: string;
    /** The number or words. */
    value?: PopupValue;
    unit?: string;
    /** Several number and unit pairs on one line ("2 h 40 min"). */
    parts?: ReadonlyArray<readonly [string, string]>;
    /** Words rather than a number: smaller and allowed to wrap. */
    small?: boolean;
    /** A line under the value. */
    note?: string | null;
    /** The reading's colour on the map's scale, as a dot beside the label. */
    dot?: string;
}

const unitHtml = (unit: string | undefined): string => (unit ? `<span class="ew-pop__unit">${escapeHtml(unit)}</span>` : '');

function reading({ label, value, unit, parts, small, note, dot }: PopupReading): string {
    const text = parts
        ? parts.map(([number, suffix]) => `${escapeHtml(number)}${unitHtml(suffix)}`).join(' ')
        : `${content(value ?? '')}${unitHtml(unit)}`;
    return '<div>'
        + `<p class="ew-pop__label">${dot ? `<i class="ew-pop__dot"${vars({ '--pp-c': dot })}></i>` : ''}${escapeHtml(label)}</p>`
        + `<p class="ew-pop__value"${small ? ' data-small' : ''}>${text}</p>`
        + (note ? `<p class="ew-pop__sub">${escapeHtml(note)}</p>` : '')
        + '</div>';
}

/** One or more readings side by side on the raised band. `lead` keeps the first one on one line. */
export function popReadings(readings: ReadonlyArray<PopupReading>, { layout, ruled }: { layout?: 'lead'; ruled?: boolean } = {}): string {
    if (readings.length === 0) return '';
    return `<div class="ew-pop__read"${layout ? ` data-layout="${layout}"` : ''}${ruled ? ' data-ruled' : ''}>${readings.map(reading).join('')}</div>`;
}

export function popRow(label: PopupValue, value: PopupValue, { tone }: { tone?: 'warn' } = {}): string {
    return `<div class="ew-pop__row"><span>${content(label)}</span><span${tone ? ` data-tone="${tone}"` : ''}>${content(value)}</span></div>`;
}

export function popText(text: string, { clamp }: { clamp?: boolean } = {}): string {
    return `<p class="ew-pop__text"${clamp ? ' data-clamp' : ''}>${escapeHtml(text)}</p>`;
}

export function popSource(text: string): string {
    return `<p class="ew-pop__source">${escapeHtml(text)}</p>`;
}

export function popSwatch(color: string, shape: 'square' | 'round' | 'dot' = 'square'): string {
    return `<i class="ew-pop__swatch" data-shape="${shape}"${vars({ '--pp-c': color })}></i>`;
}

/** An arrow pointing `degrees` clockwise from north. */
export function popArrow(degrees: number, scale = 1): string {
    return `<span class="ew-pop__arrow"${vars({ '--pp-deg': `${degrees}deg`, '--pp-scale': scale })}>${popupIconSvg('up')}</span>`;
}

export interface PopupScaleStep {
    label: string;
    color: string;
    /** Official colours that also tint their label. */
    ink?: string;
}

/** A categorical risk scale with the current step lit. */
export function popScale(steps: ReadonlyArray<PopupScaleStep>, current: number, label: string): string {
    return `<div class="ew-pop__scale" role="img" aria-label="${escapeHtml(label)}">`
        + steps.map((step, index) => `<i${index === current ? ' data-on' : ''}${vars({ '--pp-c': step.color })}></i>`).join('')
        + '</div><div class="ew-pop__scale-labels" aria-hidden="true">'
        + steps.map((step, index) => `<span${index === current ? ' data-on' : ''}${vars({ '--pp-ink-step': step.ink })}>${escapeHtml(step.label)}</span>`).join('')
        + '</div>';
}

interface PopupBar {
    label: string;
    /** 0 to 100, or null when the feed sent nothing. */
    percent: number | null;
    color: string;
}

const clampPercent = (value: number): number => Math.max(0, Math.min(100, value));

export function popBar(percent: number, color?: string, from = 0): string {
    return `<div class="ew-pop__bar"><i${vars({ '--pp-pc': `${clampPercent(percent)}%`, '--pp-from': `${clampPercent(from)}%`, '--pp-c': color })}></i></div>`;
}

export function popBars(bars: ReadonlyArray<PopupBar>): string {
    return '<div class="ew-pop__bars">'
        + bars.map(({ label, percent, color }) => {
            const text = percent === null ? '—' : `${percent}%`;
            return `<div class="ew-pop__br" aria-label="${escapeHtml(label)}: ${percent === null ? 'Unavailable' : escapeHtml(text)}">`
                + `<span>${escapeHtml(label)}</span>${popBar(percent ?? 0, color)}<span>${escapeHtml(text)}</span></div>`;
        }).join('')
        + '</div>';
}

interface PopupListItem {
    /** Handed back to the popup's `onPick`. */
    id: string;
    title: string;
    subtitle?: string | null;
    color: string;
    shape?: 'square' | 'round' | 'dot';
}

export function popList(items: ReadonlyArray<PopupListItem>, { chevron }: { chevron?: boolean } = {}): string {
    return '<ul class="ew-pop__list">'
        + items.map((item) => `<li><button type="button" data-pop-item="${escapeHtml(item.id)}">`
            + popSwatch(item.color, item.shape)
            + `<span class="ew-pop__tx"><b>${escapeHtml(item.title)}</b>${item.subtitle ? `<small>${escapeHtml(item.subtitle)}</small>` : ''}</span>`
            + (chevron ? popupIconSvg('right', 'ew-pop__glyph ew-pop__chev') : '')
            + '</button></li>').join('')
        + '</ul>';
}

export function popFoot(body: string): string {
    return `<div class="ew-pop__foot">${body}</div>`;
}

/** A footer button for an action that stays on the page; `primary` fills it with the accent. */
export function popActionButton(label: string, action: string, { primary }: { primary?: boolean } = {}): string {
    return `<button type="button" class="ew-pop__btn"${primary ? ' data-primary' : ''} data-pop-action="${escapeHtml(action)}">${escapeHtml(label)}</button>`;
}

/** A text button styled as the popup's link, for actions that stay on the page. */
export function popActionLink(label: string, action: string): string {
    return `<button type="button" class="ew-pop__link" data-pop-action="${escapeHtml(action)}">${escapeHtml(label)}</button>`;
}

/** `href` must already be safe: a literal, or the result of `safeHttpUrl` before escaping. */
export function popExternalLink(label: string, href: string): string {
    return `<a class="ew-pop__link" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)} ${popupIconSvg('external')}</a>`;
}
