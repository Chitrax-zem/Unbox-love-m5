import type { NextConfig } from 'next';

const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false, // don't advertise the framework
  // Pin the Turbopack root to this project. Without it Next.js infers the root from the nearest
  // lockfile and can pick a stray package-lock.json in a parent folder (e.g. the home directory).
  // `npm run dev|build` always run with the project root as the working directory.
  turbopack: { root: process.cwd() },
  // Owner dashboard and customer account/shop pages: never cache or index. (Pages are already dynamic; the API handlers also send no-store.
  // This makes it explicit at the framework level so a future change cannot silently make them cacheable.)
  async headers() {
    const privateHeaders = [
      { key: 'Cache-Control', value: 'private, no-store, max-age=0' },
      { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
    ];
    return [
      { source: '/admin', headers: privateHeaders },
      { source: '/admin/:path*', headers: privateHeaders },
      { source: '/api/admin/:path*', headers: privateHeaders },
      // Milestone 5: carts, checkout, orders, payments and the cron endpoint are per-customer / secret-guarded: never cached, never indexed.
      { source: '/cart', headers: privateHeaders },
      { source: '/checkout', headers: privateHeaders },
      { source: '/orders', headers: privateHeaders },
      { source: '/orders/:path*', headers: privateHeaders },
      { source: '/login', headers: privateHeaders },
      { source: '/api/cart/:path*', headers: privateHeaders },
      { source: '/api/checkout', headers: privateHeaders },
      { source: '/api/orders/:path*', headers: privateHeaders },
      { source: '/api/payments/:path*', headers: privateHeaders },
      { source: '/api/cron/:path*', headers: privateHeaders },
    ];
  },
  // Other security headers and CSP are added in Milestone 8; image domains are not needed (the dashboard uses plain <img>).
};

export default config;
