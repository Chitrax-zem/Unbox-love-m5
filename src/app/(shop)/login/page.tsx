import { AuthForm } from './AuthForm';

export const dynamic = 'force-dynamic';

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const next = typeof sp.next === 'string' ? sp.next : '/shop';
  return (
    <div className="sh-card" style={{ maxWidth: 440, margin: '0 auto' }}>
      <h1>Sign in</h1>
      <p className="sh-muted">Sign in or create an account to keep a cart and place orders.</p>
      <AuthForm next={next} />
    </div>
  );
}
