import Link from 'next/link';

export default async function JoinPage({ searchParams }: {
  searchParams: Promise<{ token_hash?: string | string[]; error?: string | string[] }>;
}) {
  const { token_hash: token, error } = await searchParams;
  const hasInvite = !error && typeof token === 'string' && /^[a-zA-Z0-9_-]{20,256}$/.test(token);
  return (
    <main className="mx-auto max-w-xl px-6 py-16">
      <h1 className="text-3xl font-semibold">Accept your Booktsall invitation</h1>
      {hasInvite ? (
        <form action="/api/auth/invite" method="post" className="mt-6 grid gap-4">
          <input type="hidden" name="token_hash" value={token} />
          <label className="grid gap-2">
            Choose a password
            <input required type="password" name="password" autoComplete="new-password" className="rounded-lg border px-4 py-3" />
          </label>
          <button className="rounded-lg bg-[#3e6ae1] px-4 py-3 font-semibold text-white">Accept invitation</button>
        </form>
      ) : (
        <p className="mt-5" role="status">
          {error === 'password'
            ? 'Your invitation was accepted. Use password reset from the sign-in page to finish setting up your account.'
            : 'This invitation is missing or expired. Ask your firm for a new invitation.'}
        </p>
      )}
      <Link className="mt-5 inline-block underline" href="/login">Go to sign in</Link>
    </main>
  );
}
