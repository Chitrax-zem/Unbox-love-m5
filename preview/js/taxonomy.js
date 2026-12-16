/*
 * Presentation-only taxonomy for the storefront. NO products, prices, stock or ids live here.
 *
 *  - occasions: display labels for the gifting occasions. The slugs mirror OCCASIONS in
 *    src/lib/catalogue/constants.ts (the backend validates them; there is no occasions endpoint).
 *  - categoryArt / categoryArtRules / artFor: which temporary SVG illustration (see art.js) to draw for a category
 *    (by exact slug, then by keyword) when it or a product has no photo. Categories themselves (names, descriptions, order) always come from GET /api/categories.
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
    /*
     * Keyword fallback, used only when the slug is not an exact key of categoryArt above (slugs are chosen by the owner
     * in the admin, so they can differ). artFor(slug, name) tests every rule against the COMBINED text "<slug> <name>":
     * both are lower-cased, stripped of accents and reduced to words (every run of non-letters/digits becomes one space,
     * so slug "key-chains", name "Key Chains" and "KEY_CHAINS" all read as "key chains"). Keywords must be WHOLE words
     * (optionally with a plural "s"/"es"), so "candlelight" is not a candle and "hampered" is not a hamper.
     * The FIRST matching rule wins, so the order matters:
     *   1. specific products (jewellery, hamper, candle, keychain, bouquet), then
     *   2. the crochet collection, then crochet and handmade (materials / generic words), then
     *   3. the loose word "flower", so "Crochet Flowers" is crochet art but plain "Flowers" is a tulip.
     * "charm" alone is NOT a keyword (it can mean a bag, hair or bracelet charm); only keychains/key rings are.
     *
     * What is known about the data (this file never reads the database):
     *   - Slugs CONFIRMED by source or export: 'gift-hampers' and 'jewellery' (preview navigation links);
     *     'keychains-charms' (docs/API.md example); 'handmade-gifts' and 'crochet-collection' (Project A catalogue
     *     export, where their names are "Handmade Gifts" and "Crochet-Collection"). The first three are exact keys
     *     below; the last two are resolved by the keyword rules.
     *   - Exact keys 'candle-holders-decor' and 'crochet-bouquets' are pre-existing and are not confirmed against a database.
     *   - Names such as Crochet Gifts, Candles, Keychains and Bouquets are the intended home-page category names. Their
     *     slugs are UNKNOWN, so they are matched through the combined text (usually the name) and no slug is assumed.
     * Two categories that match the same rule intentionally share one illustration; no match gets defaultArt.
     */
    categoryArtRules: [
      { test: /\bjewell?(?:ery|ry|eries|ries)\b|\bjewels?\b|\b(?:earrings?|necklaces?|bracelets?|bangles?|jhumkas?)\b/, art: { kind: 'dandiya', bg: '#FFE9D6' } },
      { test: /\bhampers?\b/, art: { kind: 'hamper', bg: '#FCE7EA', box: '#F6C1CC', lid: '#D4607E', ribbon: '#FFF8F1', bow: '#8C2F4B' } },
      { test: /\bcandles?\b/, art: { kind: 'candle', bg: '#FFF1DC', petals: ['#E58A8A', '#B23A48', '#6FA3C7', '#F2A65A'] } },
      { test: /\bkey ?(?:chains?|rings?)\b|\bstrawberr(?:y|ies)\b/, art: { kind: 'strawberry', bg: '#FFE7EC', berry: '#E8506E', dark: '#B8304E', pair: true } },
      { test: /\bbouquets?\b|\btulips?\b/, art: { kind: 'tulip', bg: '#DFECF7', eye: true } },
      { test: /\bcrochet collections?\b|\bcollections? crochet\b/, art: { kind: 'yarn' } },
      { test: /\bcrochet\b/, art: { kind: 'crochet' } },
      { test: /\bhand ?made\b/, art: { kind: 'handmade' } },
      { test: /\bflowers?\b/, art: { kind: 'tulip', bg: '#DFECF7', eye: true } },
    ],
  };
  /** The illustration for a category: exact slug first, then the keyword rules above (first match wins), then the default. */
  UL.taxonomy.artFor = (slug, name) => {
    const t = UL.taxonomy;
    if (slug && Object.prototype.hasOwnProperty.call(t.categoryArt, slug)) return t.categoryArt[slug];
    const key = `${slug || ''} ${name || ''}`.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ');
    const rule = t.categoryArtRules.find((r) => r.test.test(key));
    return rule ? rule.art : t.defaultArt;
  };
})();
