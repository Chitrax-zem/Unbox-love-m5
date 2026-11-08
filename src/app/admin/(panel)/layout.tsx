import type { ReactNode } from 'react';
import { requireOwnerPage } from '@/server/admin/guard';
import { Denied } from '../_components/Denied';
import { Sidebar } from '../_components/Sidebar';

export const dynamic = 'force-dynamic';

/** The panel shell. It checks the owner itself AND every page checks again (layouts are not a security boundary). */
export default async function PanelLayout({ children }: { children: ReactNode }) {
  const g = await requireOwnerPage();
  if (!g.ok) return <Denied reason={g.denied} />;
  return (
    <div className="adm-shell">
      <Sidebar csrfToken={g.csrfToken} ownerName={g.user.name} />
      <main className="adm-main" id="main">{children}</main>
    </div>
  );
}
