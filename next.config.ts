import type { NextConfig } from 'next';

// CSP is Report-Only: violations are reported in the browser console but nothing is blocked. Enforce it only after a clean soak.
// 'unsafe-eval' is needed only by React's development tooling, so it is added solely when !isProd (never in production).
const isProd = process.env.NODE_ENV === 'production';

const csp = [
  "default-src 'self'",
  // Next.js emits inline bootstrap scripts; without a per-request nonce they need 'unsafe-inline'. Tighten to a nonce when enforcing.
  `script-src 'self' 'unsafe-inline' https://checkout.razorpay.com${isProd ? '' : " 'unsafe-eval'"}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://res.cloudinary.com https://*.razorpay.com",
  "font-src 'self' data:",
  "connect-src 'self' https://*.razorpay.com",
  "frame-src 'self' https://*.razorpay.com",
  "form-action 'self' https://*.razorpay.com",
  "base-uri 'self'",
  "frame-ancestors 'none'",
  "object-src 'none'",
].join('; ');

const baselineHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  { key: 'Strict-Transport-Security', value: 'max-age=15552000' }, // 180 days; no includeSubDomains / preload until the domain is ready for it
  { key: 'Content-Security-Policy-Report-Only', value: csp },
];

// Netlify supplies these public URLs at build time. Its Functions may have only
// SITE_ID and SITE_NAME. Bake in no credentials, paths, query strings or other env.
const netlifyOrigins = process.env.NETLIFY === 'true'
  ? [process.env.DEPLOY_URL, process.env.DEPLOY_PRIME_URL]
      .filter((o) => o && /^https:\/\/[a-z0-9-]{1,63}\.netlify\.app$/.test(o))
      .join(' ')
  : '';

// Only the designated production build serves the clean storefront at /.
const productionStorefront = isProd && process.env.NETLIFY === 'true' &&
  process.env.CONTEXT === 'production' && process.env.SITE_NAME === 'unbox-love-production' &&
  process.env.SITE_ID === '04542e10-2a8e-4a3c-8279-413d53e1d66d';

const config: NextConfig = {
  async redirects() {
    return productionStorefront
      ? [{ source: '/preview/index.html', destination: '/', permanent: false }]
      : [];
  },
  env: {
    UL_PRODUCTION_STOREFRONT: String(productionStorefront),
    UL_NETLIFY_DEPLOY_ORIGINS: netlifyOrigins,
    // Functions lack CONTEXT at runtime. Only carry a public build classification.
    UL_NETLIFY_BUILD_CONTEXT: process.env.NETLIFY === 'true'
      ? (process.env.CONTEXT === 'production' ? 'production' : 'preview')
      : '',
  },
  outputFileTracingIncludes: { '/': ['./preview/index.html'], '/gifts/*': ['./preview/index.html'] },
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
      // Must stay first: applies to every path. Route-specific rules below add Cache-Control / X-Robots-Tag (different keys, so no conflict).
      { source: '/:path*', headers: baselineHeaders },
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
  // Image domains are not needed in next.config (the app uses plain <img>); Cloudinary is allowed in the CSP img-src instead.
};

export default config;
