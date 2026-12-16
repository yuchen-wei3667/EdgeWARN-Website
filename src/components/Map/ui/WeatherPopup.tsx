import Link from 'next/link';
import type { NWSForecastPeriod } from '@edgewarn/web-utils/net';
import { formatLocationParam, withLocationParam } from '@/components/Dashboard/utils/locationParam';
import { trackEvent } from '@/utils/analytics';
import { PopupIcon } from '../popups/PopupFrame';
import type { PopupIconName } from '../popups/popupIcons';
import { useSettings } from '@/hooks/useSettings';
import { convertWindLabel, fahrenheitLabel } from '@/components/Forecast/daily-details/units';

interface WeatherPopupProps {
    loading: boolean;
    error: string | null;
    locationName?: string;
    forecast?: NWSForecastPeriod[];
    coordinates: { lat: number; lon: number };
    /** "HRRR sounding": a link to /sounding for this point; absent when no map model can give one. */
    sounding?: { href: string; label: string } | null;
    onRetry: () => void;
}

const DAY_ROWS = 4;

function forecastIcon(shortForecast: string): PopupIconName {
    if (/snow|sleet|flurr|ice|wintry/i.test(shortForecast)) return 'snow';
    if (/rain|shower|storm|drizzle/i.test(shortForecast)) return 'rain';
    if (/cloud|overcast|fog|haze/i.test(shortForecast)) return 'cloud';
    return 'sun';
}

/** The days after the current period, each with its high and the low of the night that follows. */
function days(forecast: NWSForecastPeriod[]) {
    return forecast
        .map((period, index) => ({ period, night: forecast[index + 1] }))
        .filter(({ period }, index) => index > 0 && period.isDaytime)
        .slice(0, DAY_ROWS);
}

export function WeatherPopup({ loading, error, locationName, forecast, coordinates, sounding = null, onRetry }: WeatherPopupProps) {
    const { settings } = useSettings();
    const position = `${Math.abs(coordinates.lat).toFixed(2)}°${coordinates.lat >= 0 ? 'N' : 'S'} ${Math.abs(coordinates.lon).toFixed(2)}°${coordinates.lon >= 0 ? 'E' : 'W'}`;
    const header = (
        <div className="ew-pop__head">
            <div className="ew-pop__icon"><PopupIcon name="pin" /></div>
            <div className="ew-pop__tx">
                <h3 className="ew-pop__title">{locationName || 'Local forecast'}</h3>
                <p className="ew-pop__sub">{position}</p>
            </div>
            <button type="button" className="ew-pop__x" data-pop-close="" aria-label="Close"><PopupIcon name="x" /></button>
        </div>
    );
    const frame = (body: React.ReactNode) => <div className="ew-pop" data-size="mdw">{header}{body}</div>;

    if (loading) {
        return frame(
            <>
                <div className="ew-pop__read" role="status">
                    <div><p className="ew-pop__label">Getting the forecast</p><span className="ew-pop__skel" data-w="value" /></div>
                </div>
                {Array.from({ length: DAY_ROWS }, (_, index) => (
                    <div key={index} className="ew-pop__row"><span className="ew-pop__skel" data-w="label" /><span className="ew-pop__skel" data-w="short" /></div>
                ))}
            </>,
        );
    }

    if (error) {
        return frame(
            <>
                <div className="ew-pop__read" data-tone="error" role="alert">
                    <div><p className="ew-pop__label">Forecast unavailable</p><p className="ew-pop__sub">{error}</p></div>
                </div>
                <div className="ew-pop__foot"><button type="button" className="ew-pop__btn" onClick={onRetry}>Try again</button></div>
            </>,
        );
    }

    if (!forecast || forecast.length === 0) return null;

    const current = forecast[0];
    // NWS sends °F and mph; both follow Settings › Units.
    const temp = (period: NWSForecastPeriod) => (period.temperatureUnit === 'C'
        ? fahrenheitLabel(period.temperature * 9 / 5 + 32, settings)
        : fahrenheitLabel(period.temperature, settings)).replace('°', '');
    const dashboardHref = withLocationParam('/dashboard', formatLocationParam(coordinates.lat, coordinates.lon));

    return frame(
        <>
            <div className="ew-pop__read">
                <div>
                    <p className="ew-pop__label">{current.name}</p>
                    <p className="ew-pop__value">{temp(current)}<span className="ew-pop__unit">°{settings.tempUnit}</span></p>
                    <p className="ew-pop__sub">{current.shortForecast}</p>
                </div>
                <div>
                    <p className="ew-pop__label">Wind</p>
                    <p className="ew-pop__value" data-small="">{current.windDirection} {convertWindLabel(current.windSpeed, settings)}</p>
                </div>
            </div>
            {days(forecast).map(({ period, night }) => (
                <div key={period.number} className="ew-pop__row">
                    <span title={period.shortForecast}><PopupIcon name={forecastIcon(period.shortForecast)} />{period.name}</span>
                    <span>{temp(period)}°{night && !night.isDaytime && <span className="ew-pop__low">{temp(night)}°</span>}</span>
                </div>
            ))}
            <div className="ew-pop__foot">
                <Link
                    href={dashboardHref}
                    onClick={() => trackEvent('map_open_dashboard_cell', { has_forecast: true })}
                    className="ew-pop__link"
                >
                    Open dashboard
                </Link>
                {sounding && (
                    <Link
                        href={sounding.href}
                        onClick={() => trackEvent('map_open_sounding', { source: 'weather_popup' })}
                        className="ew-pop__link"
                        data-model=""
                    >
                        <PopupIcon name="chart" />{sounding.label}
                    </Link>
                )}
            </div>
        </>,
    );
}
