import { type NextRequest, NextResponse } from 'next/server';

const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS']);

export function proxy(request: NextRequest) {
  if (safeMethods.has(request.method)) return NextResponse.next();

  const origin = request.headers.get('origin');
  const fetchSite = request.headers.get('sec-fetch-site');
  // Next can normalize a loopback hostname internally. Host reflects the
  // authority the browser requested and cannot be set by browser JavaScript.
  const host = request.headers.get('host');
  const requestOrigin = host ? request.nextUrl.protocol + '//' + host.toLowerCase() : request.nextUrl.origin;

  // Browser writes must be same-origin. Origin-less server clients still
  // go through each route's existing authentication and authorization.
  if ((origin !== null && origin !== requestOrigin) ||
      fetchSite === 'cross-site' || fetchSite === 'same-site') {
    return NextResponse.json({ error: 'Cross-origin request rejected' }, { status: 403 });
  }

  return NextResponse.next();
}

export const config = { matcher: '/api/:path*' };
