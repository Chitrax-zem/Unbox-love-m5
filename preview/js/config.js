/*
 * Unbox Love — site configuration (storefront)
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
  whatsappNumber: '918737968046',
  email: 'nmahi3460@gmail.com',
  phone: '8737968046',
},

    shipping: {
      // Display only. The shipping CHARGE is decided by the server (SHIPPING_FEE_PAISE) and shown in the cart.
      coverage: 'Pan India',
    },

    // Bump whenever the policy text changes. Shown in the checkout acknowledgement only; the backend does not store it yet.
    policyVersion: 'draft-0',

    lowStockThreshold: 3,
    maxQtyPerLine: 10,

  };
})();
