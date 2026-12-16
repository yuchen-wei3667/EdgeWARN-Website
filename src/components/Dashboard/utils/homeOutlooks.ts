import type { ForecastBundle } from '@/components/Forecast/types';
import type { OutlookHit } from '../types';

type DisplayOutlook = OutlookHit | {
  kind: 'heat-cold';
  title: string;
  summary: string;
  technical: string;
  priority: number;
};

export function temperatureOutlook(forecast: ForecastBundle | null): DisplayOutlook | null {
  if (!forecast) return null;
  const candidates = forecast.daily.flatMap((day, dayIndex) => {
    const dayLabel = dayIndex === 0 ? 'Today' : day.day;
    const heat = day.high == null || day.high < 90 ? [] : [{
      kind: 'heat-cold' as const,
      title: day.high >= 105 ? 'Dangerous Heat' : day.high >= 100 ? 'High Heat' : 'Heat Risk',
      summary: `${dayLabel}: high near ${day.high}°F. Limit prolonged outdoor activity and stay hydrated.`,
      technical: `NWS forecast high · ${day.high}°F`,
      priority: day.high >= 105 ? 6 : day.high >= 100 ? 5 : day.high >= 95 ? 3 : 2,
      dayIndex,
    }];
    const cold = day.low == null || day.low > 32 ? [] : [{
      kind: 'heat-cold' as const,
      title: day.low <= 0 ? 'Extreme Cold' : day.low <= 15 ? 'Severe Cold' : 'Cold Risk',
      summary: `${dayLabel}: low near ${day.low}°F. Protect people, pets, and exposed pipes.`,
      technical: `NWS forecast low · ${day.low}°F`,
      priority: day.low <= 0 ? 6 : day.low <= 15 ? 5 : day.low <= 25 ? 3 : 2,
      dayIndex,
    }];
    return [...heat, ...cold];
  });
  if (!candidates.length) return null;
  const top = [...candidates].sort((a, b) => b.priority - a.priority || a.dayIndex - b.dayIndex)[0];
  return {
    kind: top.kind,
    title: top.title,
    summary: top.summary,
    technical: top.technical,
    priority: top.priority,
  };
}
