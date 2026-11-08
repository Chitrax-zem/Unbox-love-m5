'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { adminFetch } from './api';

export function LogoutButton({ csrfToken }: { csrfToken: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function logout() {
    setBusy(true);
    await adminFetch<unknown>(csrfToken, 'POST', '/api/auth/logout');
    router.replace('/admin/login'); // leave even if the request failed: the cookie is cleared server-side on success
    router.refresh();
  }
  return (
    <button type="button" className="adm-nav__link adm-nav__link--button" onClick={logout} disabled={busy}>
      <span aria-hidden="true" className="adm-nav__icon">⎋</span>{busy ? 'Signing out…' : 'Logout'}
    </button>
  );
}
