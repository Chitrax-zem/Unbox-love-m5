/*
 * Unbox Love - seasonal occasion calendar.
 * Update these rows for future festival campaigns.
 * Format:
 * [showFrom, festivalDate, emoji, title, subtitle,
 *  existing occasion slug, search keyword]
 *
 * Dates use YYYY-MM-DD in Asia/Kolkata.
 * Verify festival dates before campaigns.
 * Wedding Season uses the supplied placeholder date.
 */
(function () {
  'use strict';

  const UL = (window.UL = window.UL || {});

  const rows = [
    ['2026-12-04','2026-12-25','\u{1F384}','Christmas','Little surprises, big smiles','','Christmas'],
    ['2026-12-11','2027-01-01','\u{1F386}','New Year','Start 2027 with a sparkle','','New Year'],
    ['2026-12-26','2027-01-15','\u{1FA81}','Lohri & Sankranti','Festive treats for bright beginnings','','Sankranti'],
    ['2027-01-22','2027-02-11','\u{1F33C}','Vasant Panchami','Sunny yellow picks for spring','','Vasant Panchami'],
    ['2027-01-24','2027-02-14','\u{1F49D}',"Valentine's Week",'Seven days, seven ways to say it','','Valentine'],
    ['2027-02-22','2027-03-08','\u{1F337}',"Women's Day",'For the women who do it all','',"Women's Day"],
    ['2027-03-04','2027-03-22','\u{1F308}','Holi','Colourful hampers for your gang','','Holi'],
    ['2027-04-18','2027-05-09','\u{1F490}',"Mother's Day",'For your first best friend','',"Mother's Day"],
    ['2027-05-30','2027-06-20','\u{1F499}',"Father's Day",'For the quiet hero','',"Father's Day"],
    ['2027-07-11','2027-08-01','\u{1F495}','Friendship Day','For your partner in crime','friendship',''],
    ['2027-07-21','2027-08-04','\u{1F33F}','Hariyali Teej','Green glam for Teej','','Teej'],
    ['2027-07-23','2027-08-17','\u{1F9F5}','Raksha Bandhan','Gifts your sibling will love','','Rakhi'],
    ['2027-08-15','2027-08-25','\u{1F99A}','Janmashtami','Little joys for Kanha celebrations','','Janmashtami'],
    ['2027-08-21','2027-09-04','\u{1F33A}','Ganesh Chaturthi','Welcome Bappa with joy','','Ganesh'],
    ['2027-09-09','2027-09-30','\u{1F483}','Navratri & Dandiya','Jewellery for garba nights','navratri',''],
    ['2027-09-29','2027-10-09','\u{1F3F9}','Dussehra','Celebrate the good','','Dussehra'],
    ['2027-09-27','2027-10-18','\u{1F319}','Karwa Chauth','Shine when the moon rises','','Karwa Chauth'],
    ['2027-09-29','2027-10-29','\u{1FA94}','Diwali','Festive glow & gifting','diwali',''],
    ['2027-10-21','2027-10-31','\u{1F381}','Bhai Dooj','A treat for your bhai or behen','','Bhai Dooj'],
    ['2027-11-05','2027-12-15','\u{1F48D}','Wedding Season','Gifts for the bride & her squad','','Wedding'],
    ['2027-12-04','2027-12-25','\u{1F384}','Christmas','Little surprises, big smiles','','Christmas']
  ];

  const permanentSlugs = [
    'birthday', 'friendship', 'anniversary'
  ];

  const supportedSlugs = new Set([
    'birthday', 'friendship', 'anniversary',
    'diwali', 'navratri'
  ]);

  const events = rows.map(
    ([showFrom, festivalDate, emoji, name, blurb, slug, search]) => ({
      showFrom, festivalDate, emoji, name, blurb, slug, search
    })
  );

  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  });

  function istDate(now = new Date()) {
    const parts = formatter.formatToParts(now);
    const get = type => parts.find(p => p.type === type).value;
    return `${get('year')}-${get('month')}-${get('day')}`;
  }

  function byFestival(a, b) {
    return a.festivalDate.localeCompare(b.festivalDate);
  }

  function seasonal(now = new Date()) {
    const today = istDate(now);

    const active = events.filter(event =>
      event.showFrom <= today &&
      event.festivalDate >= today
    ).sort(byFestival);

    const upcoming = events.filter(event =>
      event.showFrom > today &&
      event.festivalDate >= today
    ).sort(byFestival);

    return [...active, ...upcoming]
      .slice(0, 3)
      .sort(byFestival);
  }

  function permanent() {
    return permanentSlugs.map(slug => {
      const original = UL.db.occasions.find(
        item => item.slug === slug
      );

      if (!original) {
        throw new Error('Missing permanent occasion: ' + slug);
      }

      return { ...original };
    });
  }

  function href(event) {
    if (supportedSlugs.has(event.slug)) {
      return '#/shop?occ=' + encodeURIComponent(event.slug);
    }

    if (event.search) {
      return '#/shop?q=' + encodeURIComponent(event.search);
    }

    return '#/shop';
  }

  UL.occasionCalendar = {
    istDate,
    seasonal,
    permanent,
    href,
    cards(now = new Date()) {
      return [...seasonal(now), ...permanent()];
    }
  };
})();