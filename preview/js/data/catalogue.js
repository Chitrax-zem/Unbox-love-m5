/*
 * MOCK CATALOGUE — every item below is a SAMPLE, not real inventory.
 *
 * The shape intentionally mirrors the planned Mongoose models
 * (Category, Product) so this file can later be replaced by database reads
 * or used as a seed script. Rules to keep the migration painless:
 *   - Money is an integer in paise (₹299 -> 29900).
 *   - `stock` is a whole number; 0 means "sold out".
 *   - `status` is 'draft' | 'published' | 'archived'.
 *   - `images` is an array of { url, alt }. When it is empty, the preview
 *     draws temporary SVG artwork from `art` instead. Add real photos by
 *     filling `images` — no other code changes are needed.
 *   - Names, descriptions, prices and stock below are PLACEHOLDERS that the
 *     owner will replace (in /admin once the real backend exists).
 */
(function () {
  const UL = (window.UL = window.UL || {});

  const PALETTES = {
    blushBox: { bg: '#FCE7EA', box: '#F6C1CC', lid: '#D4607E', ribbon: '#FFF8F1', bow: '#8C2F4B' },
  };

  UL.seed = {
    version: 1,

    categories: [
      {
        _id: 'cat_hampers', slug: 'gift-hampers', name: 'Gift Hampers',
        description: 'Boxes packed with love — ready-made or customised.',
        visible: true, order: 1,
        art: { kind: 'hamper', ...PALETTES.blushBox },
      },
      {
        _id: 'cat_keychains', slug: 'keychains-charms', name: 'Keychains & Charms',
        description: 'Tiny, cute things to carry everywhere.',
        visible: true, order: 2,
        art: { kind: 'strawberry', bg: '#FFE7EC', berry: '#E8506E', dark: '#B8304E', pair: true },
      },
      {
        _id: 'cat_decor', slug: 'candle-holders-decor', name: 'Candle Holders & Decor',
        description: 'Warm little glows for festive corners.',
        visible: true, order: 3,
        art: { kind: 'candle', bg: '#FFF1DC', petals: ['#E58A8A', '#B23A48', '#6FA3C7', '#F2A65A'] },
      },
      {
        _id: 'cat_bouquets', slug: 'crochet-bouquets', name: 'Crochet Bouquets',
        description: 'Flowers that never wilt.',
        visible: true, order: 4,
        art: { kind: 'tulip', bg: '#DFECF7', eye: true },
      },
      {
        _id: 'cat_jewellery', slug: 'jewellery', name: 'Jewellery',
        description: 'Festive sets and everyday sparkle.',
        visible: true, order: 5,
        art: { kind: 'dandiya', bg: '#FFE9D6' },
      },
    ],

    occasions: [
      { slug: 'birthday', name: 'Birthday', emoji: '🎂', blurb: 'Make their day sparkle' },
      { slug: 'diwali', name: 'Diwali', emoji: '🪔', blurb: 'Festive glow & gifting' },
      { slug: 'navratri', name: 'Navratri & Dandiya', emoji: '💃', blurb: 'Jewellery for garba nights' },
      { slug: 'friendship', name: 'Bestie Gifts', emoji: '💞', blurb: 'A little chaos, a lot of love' },
      { slug: 'anniversary', name: 'Love & Anniversary', emoji: '💌', blurb: 'Say it with a box' },
    ],

    products: [
      {
        _id: 'p_001', slug: 'pearl-strawberry-keychain-pair', sku: 'UL-SMP-001',
        name: 'Pearl Strawberry Keychain — Pair',
        categorySlug: 'keychains-charms', occasions: ['friendship', 'birthday'],
        description: 'Two cute strawberries with pearl detailing on a pearl-bead chain. A sweet little gift for a bestie — or for yourself. (Sample listing: replace this description.)',
        pricePaise: 29900, comparePricePaise: null, stock: 14, status: 'published',
        featured: true, isNew: true, customizable: true,
        variants: [{ label: 'Colour', options: ['Strawberry red', 'Blush pink'] }],
        details: { materials: 'To be confirmed by the owner', dimensions: 'To be confirmed by the owner', contents: '2 keychains', care: 'To be confirmed by the owner' },
        images: [], art: { kind: 'strawberry', bg: '#FFE7EC', berry: '#E8506E', dark: '#B8304E', pair: true },
        isSample: true,
      },
      {
        _id: 'p_002', slug: 'single-strawberry-charm', sku: 'UL-SMP-002',
        name: 'Single Strawberry Charm',
        categorySlug: 'keychains-charms', occasions: ['friendship'],
        description: 'One plump pearl-dotted strawberry on a gold-tone ring. (Sample listing: replace this description.)',
        pricePaise: 17900, comparePricePaise: null, stock: 3, status: 'published',
        featured: false, isNew: false, customizable: false,
        variants: [],
        details: { materials: 'To be confirmed by the owner', dimensions: 'To be confirmed by the owner', contents: '1 charm', care: 'To be confirmed by the owner' },
        images: [], art: { kind: 'strawberry', bg: '#FDF0D9', berry: '#F26B7A', dark: '#C94357', pair: false },
        isSample: true,
      },
      {
        _id: 'p_003', slug: 'blossom-tea-light-holder-set', sku: 'UL-SMP-003',
        name: 'Blossom Tea-Light Holder Set',
        categorySlug: 'candle-holders-decor', occasions: ['diwali', 'anniversary'],
        description: 'A set of four flower-shaped holders for tea-light candles — a pretty festive table centre. (Sample listing: replace this description.)',
        pricePaise: 79900, comparePricePaise: null, stock: 8, status: 'published',
        featured: true, isNew: false, customizable: true,
        variants: [],
        details: { materials: 'To be confirmed by the owner', dimensions: 'To be confirmed by the owner', contents: '4 holders (tea-lights may not be included — owner to confirm)', care: 'Never leave a lit candle unattended.' },
        images: [], art: { kind: 'candle', bg: '#FFF1DC', petals: ['#E58A8A', '#B23A48', '#6FA3C7', '#F2A65A'] },
        isSample: true,
      },
      {
        _id: 'p_004', slug: 'single-blossom-candle-holder', sku: 'UL-SMP-004',
        name: 'Single Blossom Candle Holder',
        categorySlug: 'candle-holders-decor', occasions: ['diwali'],
        description: 'One flower holder in your choice of colour. (Sample listing: replace this description.)',
        pricePaise: 22900, comparePricePaise: null, stock: 2, status: 'published',
        featured: false, isNew: true, customizable: false,
        variants: [{ label: 'Colour', options: ['Rose', 'Maroon', 'Sky blue', 'Marigold'] }],
        details: { materials: 'To be confirmed by the owner', dimensions: 'To be confirmed by the owner', contents: '1 holder', care: 'Never leave a lit candle unattended.' },
        images: [], art: { kind: 'candle', bg: '#FDEBEF', petals: ['#E58A8A', '#E58A8A', '#E58A8A', '#E58A8A'], single: true },
        isSample: true,
      },
      {
        _id: 'p_005', slug: 'evil-eye-tulip-bouquet', sku: 'UL-SMP-005',
        name: 'Evil Eye Tulip Bouquet',
        categorySlug: 'crochet-bouquets', occasions: ['birthday', 'friendship'],
        description: 'A bouquet of blue crochet tulips with a little evil-eye charm — wrapped up for birthdays and good-luck gifting. (Sample listing: replace this description.)',
        pricePaise: 54900, comparePricePaise: null, stock: 6, status: 'published',
        featured: true, isNew: true, customizable: true,
        variants: [{ label: 'Wrap', options: ['Ivory', 'Blush'] }],
        details: { materials: 'To be confirmed by the owner', dimensions: 'To be confirmed by the owner', contents: '3 tulips, wrap, charm', care: 'To be confirmed by the owner' },
        images: [], art: { kind: 'tulip', bg: '#DFECF7', eye: true },
        isSample: true,
      },
      {
        _id: 'p_006', slug: 'blush-tulip-bouquet', sku: 'UL-SMP-006',
        name: 'Blush Tulip Bouquet',
        categorySlug: 'crochet-bouquets', occasions: ['anniversary', 'birthday'],
        description: 'Soft pink crochet tulips in a ribboned wrap. (Sample listing: replace this description.)',
        pricePaise: 49900, comparePricePaise: null, stock: 5, status: 'published',
        featured: false, isNew: false, customizable: true,
        variants: [],
        details: { materials: 'To be confirmed by the owner', dimensions: 'To be confirmed by the owner', contents: '3 tulips, wrap', care: 'To be confirmed by the owner' },
        images: [], art: { kind: 'tulip', bg: '#FCE7EA', tulips: ['#F2A0B5', '#F7BFCC', '#E27C97'], tulip2: '#C75A78', eye: false },
        isSample: true,
      },
      {
        _id: 'p_007', slug: 'dandiya-nights-jewellery-set', sku: 'UL-SMP-007',
        name: 'Dandiya Nights Jewellery Set',
        categorySlug: 'jewellery', occasions: ['navratri'],
        description: 'A festive necklace and jhumka set made for garba nights. (Sample listing: replace this description.)',
        pricePaise: 69900, comparePricePaise: null, stock: 9, status: 'published',
        featured: true, isNew: true, customizable: true,
        variants: [{ label: 'Colour story', options: ['Magenta & teal', 'Royal blue & gold'] }],
        details: { materials: 'To be confirmed by the owner', dimensions: 'To be confirmed by the owner', contents: 'Necklace + earrings', care: 'Keep away from water and perfume.' },
        images: [], art: { kind: 'dandiya', bg: '#FFE9D6', main: '#C2185B', accent: '#00897B' },
        isSample: true,
      },
      {
        _id: 'p_008', slug: 'festive-jhumka-earrings', sku: 'UL-SMP-008',
        name: 'Festive Jhumka Earrings',
        categorySlug: 'jewellery', occasions: ['navratri', 'diwali'],
        description: 'Pearl-trimmed jhumkas to match any festive outfit. (Sample listing: replace this description.)',
        pricePaise: 34900, comparePricePaise: null, stock: 12, status: 'published',
        featured: false, isNew: false, customizable: false,
        variants: [],
        details: { materials: 'To be confirmed by the owner', dimensions: 'To be confirmed by the owner', contents: '1 pair', care: 'Keep away from water and perfume.' },
        images: [], art: { kind: 'jhumka', bg: '#FDEBEF', main: '#B23A48', accent: '#D9A86C' },
        isSample: true,
      },
      {
        _id: 'p_009', slug: 'birthday-love-hamper', sku: 'UL-SMP-009',
        name: 'Birthday Love Hamper',
        categorySlug: 'gift-hampers', occasions: ['birthday'],
        description: 'A pretty box of little surprises for a birthday. Contents vary — tell us what they love. (Sample listing: replace this description.)',
        pricePaise: 89900, comparePricePaise: null, stock: 7, status: 'published',
        featured: true, isNew: false, customizable: true,
        variants: [],
        details: { materials: 'To be confirmed by the owner', dimensions: 'To be confirmed by the owner', contents: 'To be confirmed by the owner', care: '—' },
        images: [], art: { kind: 'hamper', bg: '#FCE7EA', box: '#F6C1CC', lid: '#D4607E', ribbon: '#FFF8F1', bow: '#8C2F4B' },
        isSample: true,
      },
      {
        _id: 'p_010', slug: 'bestie-surprise-box', sku: 'UL-SMP-010',
        name: 'Bestie Surprise Box',
        categorySlug: 'gift-hampers', occasions: ['friendship'],
        description: 'A box of cute things for your favourite person. (Sample listing — marked sold out to preview that state.)',
        pricePaise: 64900, comparePricePaise: null, stock: 0, status: 'published',
        featured: false, isNew: false, customizable: true,
        variants: [],
        details: { materials: 'To be confirmed by the owner', dimensions: 'To be confirmed by the owner', contents: 'To be confirmed by the owner', care: '—' },
        images: [], art: { kind: 'hamper', bg: '#E8F1EA', box: '#BFD9C4', lid: '#6F9A74', ribbon: '#FFF8F1', bow: '#8C2F4B' },
        isSample: true,
      },
      {
        _id: 'p_011', slug: 'festive-diwali-hamper', sku: 'UL-SMP-011',
        name: 'Festive Diwali Hamper',
        categorySlug: 'gift-hampers', occasions: ['diwali'],
        description: 'A glowing festive hamper to share the season. (Sample listing: replace this description.)',
        pricePaise: 119900, comparePricePaise: null, stock: 4, status: 'published',
        featured: true, isNew: false, customizable: true,
        variants: [],
        details: { materials: 'To be confirmed by the owner', dimensions: 'To be confirmed by the owner', contents: 'To be confirmed by the owner', care: '—' },
        images: [], art: { kind: 'hamper', bg: '#FFF1DC', box: '#F2C48A', lid: '#B23A48', ribbon: '#FFF8F1', bow: '#8C2F4B' },
        isSample: true,
      },
      {
        _id: 'p_012', slug: 'custom-hamper-starter-box', sku: 'UL-SMP-012',
        name: 'Custom Hamper — Starter Box',
        categorySlug: 'gift-hampers', occasions: ['birthday', 'anniversary', 'friendship'],
        description: 'Start here for a hamper built around them. Tell us the occasion and we will suggest what goes inside. (Sample listing: replace this description.)',
        pricePaise: 129900, comparePricePaise: null, stock: 20, status: 'published',
        featured: false, isNew: true, customizable: true,
        variants: [],
        details: { materials: 'To be confirmed by the owner', dimensions: 'To be confirmed by the owner', contents: 'Agreed with you before payment', care: '—' },
        images: [], art: { kind: 'hamper', bg: '#EFE6F7', box: '#D8C4EC', lid: '#8C2F4B', ribbon: '#FFF8F1', bow: '#D4607E' },
        isSample: true,
      },
      {
        _id: 'p_013', slug: 'lavender-bow-hair-clip', sku: 'UL-SMP-013',
        name: 'Lavender Bow Hair Clip',
        categorySlug: 'jewellery', occasions: ['friendship'],
        description: 'DRAFT sample — not visible in the storefront. Use the admin preview to publish it.',
        pricePaise: 12900, comparePricePaise: null, stock: 10, status: 'draft',
        featured: false, isNew: false, customizable: false,
        variants: [],
        details: { materials: '', dimensions: '', contents: '', care: '' },
        images: [], art: { kind: 'jhumka', bg: '#EFE6F7', main: '#9B7BC4', accent: '#D9A86C' },
        isSample: true,
      },
    ],
  };
})();
