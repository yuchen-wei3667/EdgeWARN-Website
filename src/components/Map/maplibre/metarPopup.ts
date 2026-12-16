import { getSettings } from '@/hooks/useSettings';
import type { MetarEntry } from '@/types';
import { formatClock, formatPressureMb, formatTempC, formatWeekday, formatWindKnots } from '@/utils/units/displayUnits';
import { popCard, popExternalLink, popFoot, popHeader, popReadings, popRow } from '../popups/popupHtml';

const COVER_WORDS: Record<string, string> = {
    CLR: 'Clear', SKC: 'Clear', FEW: 'Few clouds', SCT: 'Scattered', BKN: 'Broken', OVC: 'Overcast', OVX: 'Sky obscured', VV: 'Sky obscured',
};

/** A number from one of the entry's text fields; null for a blank. */
function num(text: string | null | undefined): number | null {
    if (text === null || text === undefined || text.trim() === '') return null;
    const value = Number(text);
    return Number.isFinite(value) ? value : null;
}

/** "Calm", "SW 12 kt" or "Variable 4 kt", in the chosen wind unit. */
function windText(entry: MetarEntry): string | null {
    const speed = num(entry.wind?.speed);
    if (speed === null) return null;
    const units = getSettings();
    if (speed === 0) return 'Calm';
    const direction = /^\d+$/.test(entry.wind.direction ?? '') ? `${entry.wind.direction}° ` : 'Variable ';
    return `${direction}${formatWindKnots(speed, units)}`;
}

/** Station, temperature and dew point, then wind, gust, sky, sea-level pressure and weather where reported. */
export function metarPopupHtml(entry: MetarEntry): string {
    const units = getSettings();
    const observedMs = Date.parse(entry.observation_time);
    const temp = num(entry.temperature);
    const dew = num(entry.dewpoint);
    const wind = windText(entry);
    const gust = num(entry.wind?.gust);
    const sky = entry.cover ? COVER_WORDS[entry.cover] ?? entry.cover : null;
    const slp = typeof entry.slpHpa === 'number' && Number.isFinite(entry.slpHpa) ? entry.slpHpa : null;
    const rows = [
        wind ? popRow('Wind', wind) : '',
        gust !== null && gust > 0 ? popRow('Gust', formatWindKnots(gust, units)) : '',
        sky ? popRow('Sky', sky) : '',
        slp !== null ? popRow('Sea-level pressure', formatPressureMb(slp, units)) : '',
        entry.weather ? popRow('Weather', entry.weather) : '',
    ].join('');
    return popCard(
        popHeader({
            icon: 'therm',
            title: entry.station,
            subtitle: Number.isFinite(observedMs) ? `METAR · ${formatWeekday(observedMs, units)} ${formatClock(observedMs, units)}` : 'METAR',
        })
        + popReadings([
            { label: 'Temperature', value: temp === null ? '—' : formatTempC(temp, units) },
            { label: 'Dew point', value: dew === null ? '—' : formatTempC(dew, units) },
        ])
        + rows
        + popFoot(popExternalLink('View on Aviation Weather', `https://aviationweather.gov/data/metar/?ids=${encodeURIComponent(entry.station)}`)),
        { size: 'md' },
    );
}
