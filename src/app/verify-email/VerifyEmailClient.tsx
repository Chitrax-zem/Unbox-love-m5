'use client';

import Link from 'next/link';
import { useEffect } from 'react';

export default function VerifyEmailClient() {
  useEffect(() => {
    // Retire old bookmarks without reading, submitting or forwarding the fragment.
    window.history.replaceState(window.history.state, '', window.location.pathname);
  }, []);

  return (
    <main className="mx-auto flex min-h-[60vh] max-w-lg flex-col items-center justify-center px-6 py-16 text-center">
      <h1 className="text-2xl font-semibold">We now use email codes</h1>
      <p className="mt-4">This verification link is no longer active. Sign in with your password. If your email still needs verification, we’ll send you a six-digit code.</p>
      <Link className="mt-6 rounded-full bg-rose-800 px-6 py-3 text-white" href="/login">Sign in</Link>
      <a className="mt-4 underline" href="/preview/index.html#/login">Sign in on the storefront</a>
    </main>
  );
}
