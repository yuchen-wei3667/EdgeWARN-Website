import { NextRequest, NextResponse } from 'next/server';
import { checkNWSRawAlertForEAS } from '@edgewarn/web-utils/alerts/nws';

export async function GET(request: NextRequest) {
  const alertId = request.nextUrl.searchParams.get('id');
  // Must start with a letter or digit, so `.` and `..` cannot climb out of /alerts/ on api.weather.gov.
  if (!alertId || !/^[A-Za-z0-9][A-Za-z0-9:._-]{0,179}$/.test(alertId)) {
    return NextResponse.json({ error: 'Invalid alert ID' }, { status: 400 });
  }

  try {
    const result = await checkNWSRawAlertForEAS(alertId);
    return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ error: 'NWS text product is unavailable' }, { status: 502 });
  }
}
