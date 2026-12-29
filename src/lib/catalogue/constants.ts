/**
 * Catalogue constants shared by validation, query building and the models.
 * Pure — no framework imports.
 */

// Stored IDs stay stable even when a campaign changes its display name.
export const OCCASIONS = [
  'birthday', 'friendship', 'anniversary', 'christmas',
  'new-year', 'lohri-sankranti', 'vasant-panchami', 'valentines-week',
  'womens-day', 'holi', 'mothers-day', 'fathers-day',
  'hariyali-teej', 'raksha-bandhan', 'janmashtami', 'ganesh-chaturthi',
  'navratri', 'dussehra', 'karwa-chauth', 'diwali',
  'bhai-dooj', 'wedding-season',
] as const;
export type Occasion = (typeof OCCASIONS)[number];
export const OCCASION_LABEL: Record<Occasion, string> = {
  'birthday': "Birthday",
  'friendship': "Bestie Gifts (Friendship Day)",
  'anniversary': "Love & Anniversary",
  'christmas': "Christmas",
  'new-year': "New Year",
  'lohri-sankranti': "Lohri & Sankranti",
  'vasant-panchami': "Vasant Panchami",
  'valentines-week': "Valentine's Week",
  'womens-day': "Women's Day",
  'holi': "Holi",
  'mothers-day': "Mother's Day",
  'fathers-day': "Father's Day",
  'hariyali-teej': "Hariyali Teej",
  'raksha-bandhan': "Raksha Bandhan",
  'janmashtami': "Janmashtami",
  'ganesh-chaturthi': "Ganesh Chaturthi",
  'navratri': "Navratri & Dandiya",
  'dussehra': "Dussehra",
  'karwa-chauth': "Karwa Chauth",
  'diwali': "Diwali",
  'bhai-dooj': "Bhai Dooj",
  'wedding-season': "Wedding Season",
};

export const PRODUCT_STATUSES = ['draft', 'published', 'archived'] as const;
export type ProductStatus = (typeof PRODUCT_STATUSES)[number];

/** Sort names match the preview's shop dropdown. */
export const SORTS = ['featured', 'newest', 'price-asc', 'price-desc', 'name'] as const;
export type Sort = (typeof SORTS)[number];

/** All money is integer paise. ₹10,00,000 is a sanity ceiling, not a business rule. */
export const MAX_PRICE_PAISE = 100_000_000;
export const MAX_STOCK = 9999; // same cap as the preview's admin form

/** Same value as `UL.config.lowStockThreshold` in the preview. */
export const LOW_STOCK_THRESHOLD = 3;

export const DEFAULT_PAGE_SIZE = 12;
export const MAX_PAGE_SIZE = 48;
export const MAX_PAGE = 1000;
export const MAX_SEARCH_LENGTH = 80;
export const MAX_SEARCH_WORDS = 5;
export const MAX_IMAGES = 8;
