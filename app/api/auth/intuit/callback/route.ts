import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { quickBooksApiOrigin } from '@/lib/quickbooks-environment';
import { cookies } from 'next/headers';
import { requireUser } from '@/lib/auth';
import { protectQboToken, qboOAuthState, qboTokenEncryptionKey } from '@/lib/qbo-token-protection';

/**
 * Helper to exchange authorization code for tokens using PKCE.
 */
async function exchangeCode(
  code: string,
  codeVerifier: string,
  redirectUri: string
): Promise<unknown> {
  const clientId = process.env.INTUIT_CLIENT_ID!;
  const clientSecret = process.env.INTUIT_CLIENT_SECRET!;
  const tokenUrl = 'https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer';

  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri,
    code_verifier: codeVerifier,
  });

  const authHeader = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');

  const res = await fetch(tokenUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Authorization: `Basic ${authHeader}`,
    },
    body: body.toString(),
  });
  if (!res.ok) {
    throw new Error(`Token exchange failed: ${res.status}`);
  }
  return res.json();
}

export async function GET(request: Request) {
  let user: Awaited<ReturnType<typeof requireUser>>;
  try {
    user = await requireUser();
  } catch {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }
  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const realmId = url.searchParams.get('realmId');

  if (!code || !state || !realmId) {
    return NextResponse.json({ error: 'Missing required query parameters' }, { status: 400 });
  }

  const expectedRealmId = process.env.INTUIT_REALM_ID;
  const previouslyAuthorizedRealms = new Set<string>([
    ...(Array.isArray(user.app_metadata?.qbo_realm_ids) ? user.app_metadata.qbo_realm_ids.filter((value: unknown): value is string => typeof value === 'string') : []),
    ...(typeof user.app_metadata?.realm_id === 'string' ? [user.app_metadata.realm_id] : []),
  ]);
  // Keep the isolated development realm guard for the first connection. Once
  // the signed-in account already owns a connected company, another realm may
  // be added only through this fresh Intuit consent callback.
  if (!/^\d+$/.test(realmId) || !expectedRealmId || (previouslyAuthorizedRealms.size === 0 && realmId !== expectedRealmId)) {
    return NextResponse.json({ error: 'QuickBooks company is not authorized' }, { status: 403 });
  }

  // Retrieve cookies from the request (async in Next.js). Await the Promise as required by Next.js 16.
  const cookieStore = await cookies();
  const storedState = cookieStore.get('intuit_oauth_state')?.value;
  const codeVerifier = cookieStore.get('intuit_code_verifier')?.value;

  // Temporary server‑side logging for debugging the OAuth flow

  if (state !== storedState) {
    return NextResponse.json({ error: 'Invalid OAuth state' }, { status: 400 });
  }
  if (!codeVerifier) {
    return NextResponse.json({ error: 'Missing PKCE verifier' }, { status: 400 });
  }
  if (state !== qboOAuthState(user.id, codeVerifier)) {
    return NextResponse.json({ error: 'QuickBooks connection was started by a different account. Start again.' }, { status: 400 });
  }

  try {
    const apiOrigin = quickBooksApiOrigin();
    const tokenKey = qboTokenEncryptionKey();
    const tokenData = await exchangeCode(code, codeVerifier, process.env.INTUIT_REDIRECT_URI!);
    if (!tokenData || typeof tokenData !== 'object' ||
        !('access_token' in tokenData) || !('refresh_token' in tokenData) || !('expires_in' in tokenData) ||
        typeof tokenData.access_token !== 'string' || !tokenData.access_token ||
        typeof tokenData.refresh_token !== 'string' || !tokenData.refresh_token ||
        !Number.isFinite(Number(tokenData.expires_in)) || Number(tokenData.expires_in) <= 0) {
      throw new Error('Invalid QuickBooks token response');
    }
    const company = await fetch(`${apiOrigin}/v3/company/${realmId}/companyinfo/${realmId}`, {
      headers: { Authorization: `Bearer ${tokenData.access_token}`, Accept: 'application/json' },
      cache: 'no-store',
      redirect: 'error',
    });
    if (!company.ok || !(await company.json())?.CompanyInfo?.Id) {
      const response = NextResponse.json({ error: 'QuickBooks company is not authorized' }, { status: 403 });
      response.cookies.delete('intuit_oauth_state');
      response.cookies.delete('intuit_code_verifier');
      return response;
    }
    const { data: membership, error: membershipLookupError } = await supabaseAdmin
      .from('qbo_company_memberships').select('user_id').eq('realm_id', realmId).eq('user_id', user.id).maybeSingle();
    if (membershipLookupError) throw membershipLookupError;
  const expiresIn = Number(tokenData.expires_in);
  // Store expires_at as an ISO timestamp string (compatible with the
  // timestamp with time zone column). Previously we stored epoch seconds,
  // which caused a "date/time field value out of range" error after the
  // migration changed the column type.
  const expiresAt = new Date(Date.now() + expiresIn * 1000).toISOString();

    const tokenTable = supabaseAdmin.from('quickbooks_tokens');
    const tokenRow = {
        realm_id: realmId,
        access_token: protectQboToken(tokenData.access_token, realmId, 'access_token', tokenKey),
        refresh_token: protectQboToken(tokenData.refresh_token, realmId, 'refresh_token', tokenKey),
        expires_at: expiresAt,
    };
    // A new connection may create a realm, but only an existing member may replace its tokens.
    const { error } = membership
      ? await tokenTable.upsert(tokenRow, { onConflict: 'realm_id' })
      : await tokenTable.insert(tokenRow);

    if (error) {
      if (!membership && error.code === '23505') {
        return NextResponse.json({ error: 'QuickBooks company is already connected' }, { status: 403 });
      }
      console.error('QuickBooks token persistence failed');
      return NextResponse.json({ error: 'Database error' }, { status: 500 });
    }

    const { error: membershipError } = await supabaseAdmin
      .from('qbo_company_memberships')
      .upsert({ user_id: user.id, realm_id: realmId }, { onConflict: 'user_id,realm_id' });
    if (membershipError) throw membershipError;

    // Bind the selected company to server-controlled user metadata.
    const { error: metadataError } = await supabaseAdmin.auth.admin.updateUserById(user.id, {
      app_metadata: { realm_id: realmId },
    });
    if (metadataError) throw metadataError;

    // Clear cookies
    // Use an absolute URL for the redirect as required by Next.js 16.
    const resp = NextResponse.redirect(new URL('/quickbooks', request.url));
    resp.cookies.delete('intuit_oauth_state');
    resp.cookies.delete('intuit_code_verifier');
    return resp;
  } catch {
    // Report failure explicitly; never make a failed OAuth exchange look successful.
    console.error('OAuth callback failed');
    const failureUrl = new URL('/quickbooks', request.url);
    failureUrl.searchParams.set('oauth', 'failed');
    const resp = NextResponse.redirect(failureUrl);
    resp.cookies.delete('intuit_oauth_state');
    resp.cookies.delete('intuit_code_verifier');
    return resp;
  }
}
