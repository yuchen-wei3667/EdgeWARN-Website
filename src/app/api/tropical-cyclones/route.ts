import { NextResponse } from 'next/server';
import { loadCycloneForecasts } from '@/utils/api/tropical-cyclones';

export async function GET() {
    try {
        const data = await loadCycloneForecasts();
        return NextResponse.json(data, { headers: { 'Cache-Control': 'public, s-maxage=300' } });
    } catch (error) {
        console.error('[Tropical Cyclones] NOAA forecast request failed:', error);
        return NextResponse.json({ error: 'NOAA tropical cyclone forecasts are temporarily unavailable.' }, {
            status: 502, headers: { 'Cache-Control': 'no-store' },
        });
    }
}
