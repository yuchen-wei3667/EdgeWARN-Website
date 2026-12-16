import { NextResponse, type NextRequest } from 'next/server';
import { GUIDE_PATH, isGuideRequest } from '@/utils/models/export/guideRequest';

/**
 * `/automation/models` with no arguments (or `?help=1`) answers with the JSON usage guide; every other request
 * reaches the page. The URL the caller typed stays as it is. This is the repo's only proxy: the matcher below
 * keeps it to that one path.
 */
export function proxy(request: NextRequest) {
    if (!isGuideRequest(request.nextUrl.search)) return NextResponse.next();
    const url = request.nextUrl.clone();
    url.pathname = GUIDE_PATH;
    url.search = '';
    return NextResponse.rewrite(url);
}

// Next reads the matcher statically, so it is a literal, not AUTOMATION_MODELS_PATH.
export const config = { matcher: '/automation/models' };
