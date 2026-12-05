import { NextResponse } from 'next/server';
import { getServerAuth } from '@/lib/auth';

function continueAt(request: Request, path: string) {
  return NextResponse.redirect(new URL(path, request.url), {
    status: 303,
    headers: { 'Cache-Control': 'no-store' },
  });
}

async function readInviteForm(request: Request) {
  if (request.headers.get('content-type')?.split(';', 1)[0] !== 'application/x-www-form-urlencoded' || !request.body) {
    throw new Error('Unsupported invitation form');
  }
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let data = '';
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) return new URLSearchParams(data + decoder.decode());
      size += chunk.value.byteLength;
      if (size > 8_192) {
        await reader.cancel();
        throw new Error('Invitation form too large');
      }
      data += decoder.decode(chunk.value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

export async function POST(request: Request) {
  try {
    const form = await readInviteForm(request);
    const token = form.get('token_hash');
    const password = form.get('password');
    if (typeof token !== 'string' || !/^[a-zA-Z0-9_-]{20,256}$/.test(token) ||
        typeof password !== 'string' || !password || password.length > 1_024) {
      return continueAt(request, '/join?error=invalid');
    }

    const { supabase } = await getServerAuth();
    const { data, error } = await supabase.auth.verifyOtp({ token_hash: token, type: 'invite' });
    if (error || !data.session || !data.user) return continueAt(request, '/join?error=invalid');

    const { error: passwordError } = await supabase.auth.updateUser({ password });
    if (passwordError) return continueAt(request, '/join?error=password');
    return continueAt(request, '/quickbooks');
  } catch {
    return continueAt(request, '/join?error=invalid');
  }
}
