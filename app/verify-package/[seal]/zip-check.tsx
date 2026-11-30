'use client';

import { useRef, useState } from 'react';

export function ZipCheck({ expectedHash }: { expectedHash: string }) {
  const [message, setMessage] = useState('');
  const selection = useRef(0);
  async function verify(file: File | undefined) {
    const run = ++selection.current;
    if (!file) { setMessage(''); return; }
    setMessage('Checking your ZIP…');
    try {
      const bytes = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
      const hash = Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
      if (run === selection.current) setMessage(hash === expectedHash ? 'Verified. This is the exact ZIP sealed by Zevidt.' : 'This file differs from the ZIP sealed by Zevidt.');
    } catch {
      if (run === selection.current) setMessage('Could not read this file. Try again in a secure browser session.');
    }
  }
  return <div className="mt-6 rounded-xl border p-5">
    <label className="block font-medium" htmlFor="zip-check">Select your ZIP</label>
    <p className="my-2 text-sm">Your browser checks the file on this device.</p>
    <input id="zip-check" type="file" accept=".zip,application/zip" onChange={event => void verify(event.target.files?.[0])} />
    <p className="mt-3" role="status">{message}</p>
  </div>;
}
