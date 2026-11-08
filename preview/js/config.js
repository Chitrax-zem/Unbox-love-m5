/*
 * Unbox Love — site configuration (PREVIEW BUILD)
 *
 * Migration note: in the Next.js app this becomes `src/config/site.ts`.
 * Anything marked OWNER-SUPPLIED must be filled in by the business owner.
 * No secrets belong in this file — the real app keeps secrets in server-side env vars.
 */
(function () {
  const UL = (window.UL = window.UL || {});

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
      // OWNER-SUPPLIED. Leave empty until the owner confirms; the UI shows
      // "not set yet" instead of inventing contact details.
      whatsappNumber: '', // digits only with country code, e.g. "91XXXXXXXXXX"
      email: '',
      phone: '',
    },

    shipping: {
      // PLACEHOLDER RULES — the owner decides the real ones. Money is in paise.
      flatPaise: 6900,
      freeAbovePaise: 99900,
      coverage: 'Pan India',
    },

    // Bump whenever the policy text changes; checkout records this + a timestamp.
    policyVersion: 'draft-0',

    lowStockThreshold: 3,
    maxQtyPerLine: 10,

    // Simulated network latency for the mock API (ms). Set to 0 to disable.
    apiDelayMs: 380,
  };
})();
