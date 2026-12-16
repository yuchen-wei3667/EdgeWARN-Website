'use client';

import { createContext, useContext, useCallback, useState, type ReactNode } from 'react';
import { useSettings } from '@/hooks/useSettings';
import { trackEvent } from '@/utils/analytics';
import type { ForecastVariable } from '@/components/Forecast/daily-details/types';

type Preferences = ReturnType<typeof useSettings> & { preferredVariable: ForecastVariable; setPreferredVariable: (variable: ForecastVariable) => void };
const Context = createContext<Preferences | null>(null);

export function DailyForecastPreferences({ children }: { children: ReactNode }) {
  const settings = useSettings();
  const [preferredVariable, setPreferredVariableRaw] = useState<ForecastVariable>('temperature');
  const setPreferredVariable = useCallback((variable: ForecastVariable) => {
    trackEvent('dashboard_forecast_prefs', { changed: 'cards' });
    setPreferredVariableRaw(variable);
  }, []);
  return <Context.Provider value={{ ...settings, preferredVariable, setPreferredVariable }}>{children}</Context.Provider>;
}

export function useForecastPreferences() {
  const context = useContext(Context);
  if (!context) throw new Error('Forecast preferences require DailyForecastPreferences.');
  return context;
}
