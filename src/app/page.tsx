import { redirect } from 'next/navigation';

// STATUS: Milestone 1 stub, NOT executed (Next.js could not be installed here).
// The working storefront (the original preview) is served as static files from
// /preview/ — copied there from `preview/` by `scripts/sync-preview.mjs`.
// Each later milestone replaces one part of it with a real Next.js route; this
// redirect is removed when the React home page replaces it.
export default function Home() {
  redirect('/preview/index.html');
}
