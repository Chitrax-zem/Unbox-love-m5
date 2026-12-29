/*
 * Unbox Love — site configuration (storefront)
 *
 * Migration note: in the Next.js app this becomes `src/config/site.ts`.
 * Anything marked OWNER-SUPPLIED must be filled in by the business owner.
 * No secrets belong in this file — the real app keeps secrets in server-side env vars.
 */
(function () {
  const UL = (window.UL = window.UL || {});

  // Start the home artwork while the larger view scripts are still downloading.
  // Shared gifts use this same HTML shell without a hash.
  if (typeof document !== 'undefined' && document.currentScript?.src &&
      !document.documentElement.dataset.gift && ['', '/'].includes(location.hash.slice(1).split('?')[0])) {
    const link = document.createElement('link');
    link.rel = 'preload';
    link.as = 'image';
    link.fetchPriority = 'high';
    link.href = new URL('../gift-box.webp', document.currentScript.src).href;
    document.head.append(link);
  }

  UL.config = {
    brand: {
      name: 'Unbox Love',
      tagline: 'a little box, a lot of love',
      // Taken from the public Instagram bio.
      bioLine: 'your sign to gift them something cute',
      instagramHandle: '_unboxlove26',
      instagramUrl: 'https://www.instagram.com/_unboxlove26/',
      // OWNER-SUPPLIED: path to the official logo (e.g. "assets/logo.png").
      // While empty, a clearly temporary ribbon-box mark + wordmark is shown.
      logoSrc: '',
    },

    contact: {
  whatsappNumber: '918737968046',
  email: 'unboxloveofficial.in@gmail.com',
  phone: '8737968046',
},

    shipping: {
      // Display only. The shipping CHARGE is decided by the server (SHIPPING_FEE_PAISE) and shown in the cart.
      coverage: 'Pan India',
    },

    // Bump whenever the policy text changes. Shared by policy pages and checkout.
    policyVersion: '1.0',

    lowStockThreshold: 3,
    maxQtyPerLine: 10,

  };
})();
