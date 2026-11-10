/*
 * Presentation-only taxonomy for the storefront. NO products, prices, stock or ids live here.
 *
 *  - occasions: display labels for the gifting occasions. The slugs mirror OCCASIONS in
 *    src/lib/catalogue/constants.ts (the backend validates them; there is no occasions endpoint).
 *  - categoryArt: which temporary SVG illustration (see art.js) to draw for a category slug when a product
 *    has no photo. Categories themselves (names, descriptions, order) always come from GET /api/categories.
 */
(function () {
  const UL = (window.UL = window.UL || {});

  UL.taxonomy = {
    occasions: [
      { slug: 'birthday', name: 'Birthday', emoji: '🎂', blurb: 'Make their day sparkle' },
      { slug: 'diwali', name: 'Diwali', emoji: '🪔', blurb: 'Festive glow & gifting' },
      { slug: 'navratri', name: 'Navratri & Dandiya', emoji: '💃', blurb: 'Jewellery for garba nights' },
      { slug: 'friendship', name: 'Bestie Gifts', emoji: '💞', blurb: 'A little chaos, a lot of love' },
      { slug: 'anniversary', name: 'Love & Anniversary', emoji: '💌', blurb: 'Say it with a box' },
    ],
    categoryArt: {
      'gift-hampers': { kind: 'hamper', bg: '#FCE7EA', box: '#F6C1CC', lid: '#D4607E', ribbon: '#FFF8F1', bow: '#8C2F4B' },
      'keychains-charms': { kind: 'strawberry', bg: '#FFE7EC', berry: '#E8506E', dark: '#B8304E', pair: true },
      'candle-holders-decor': { kind: 'candle', bg: '#FFF1DC', petals: ['#E58A8A', '#B23A48', '#6FA3C7', '#F2A65A'] },
      'crochet-bouquets': { kind: 'tulip', bg: '#DFECF7', eye: true },
      'jewellery': { kind: 'dandiya', bg: '#FFE9D6' },
    },
    defaultArt: { kind: 'hamper' },
  };
})();
