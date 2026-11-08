import { LoginForm } from './LoginForm';

export const dynamic = 'force-dynamic';

export default function AdminLoginPage() {
  return (
    <main className="adm-center">
      <div className="adm-card adm-card--narrow">
        <div className="adm-brand adm-brand--center">
          <span className="adm-brand__mark" aria-hidden="true">♡</span>
          <span><strong>Unbox Love</strong><small>Owner sign-in</small></span>
        </div>
        <LoginForm />
        <p className="adm-muted adm-small">This area is for the store owner only. Owner accounts are created privately by the site operator.</p>
      </div>
    </main>
  );
}
