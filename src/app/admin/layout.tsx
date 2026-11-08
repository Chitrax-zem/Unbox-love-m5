import type { ReactNode } from 'react';
import './admin.css';

export const metadata = { title: 'Unbox Love · Owner dashboard', robots: { index: false, follow: false } };

/** Shared by /admin/login and the guarded panel. Contains no data access. */
export default function AdminRoot({ children }: { children: ReactNode }) {
  return <div className="adm-root">{children}</div>;
}
