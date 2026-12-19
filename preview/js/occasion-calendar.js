/*
 * Unbox Love - seasonal occasion calendar.
 * Update these rows for future festival campaigns.
 * Format:
 * [showFrom, festivalDate, emoji, title, subtitle,
 *  occasion slug from src/lib/catalogue/constants.ts]
 *
 * Dates use YYYY-MM-DD in Asia/Kolkata.
 * Verify festival dates before campaigns.
 * Wedding Season uses the supplied placeholder date.
 */
(function () {
  'use strict';

  const UL = (window.UL = window.UL || {});

  const rows = [
    ['2026-12-04','2026-12-25','\u{1F384}','Christmas','Little surprises, big smiles','christmas'],
    ['2026-12-11','2027-01-01','\u{1F386}','New Year','Start 2027 with a sparkle','new-year'],
    ['2026-12-26','2027-01-15','\u{1FA81}','Lohri & Sankranti','Festive treats for bright beginnings','lohri-sankranti'],
    ['2027-01-22','2027-02-11','\u{1F33C}','Vasant Panchami','Sunny yellow picks for spring','vasant-panchami'],
    ['2027-01-24','2027-02-14','\u{1F49D}',"Valentine's Week",'Seven days, seven ways to say it','valentines-week'],
    ['2027-02-22','2027-03-08','\u{1F337}',"Women's Day",'For the women who do it all','womens-day'],
    ['2027-03-04','2027-03-22','\u{1F308}','Holi','Colourful hampers for your gang','holi'],
    ['2027-04-18','2027-05-09','\u{1F490}',"Mother's Day",'For your first best friend','mothers-day'],
    ['2027-05-30','2027-06-20','\u{1F499}',"Father's Day",'For the quiet hero','fathers-day'],
    ['2027-07-11','2027-08-01','\u{1F495}','Friendship Day','For your partner in crime','friendship'],
    ['2027-07-21','2027-08-04','\u{1F33F}','Hariyali Teej','Green glam for Teej','hariyali-teej'],
    ['2027-07-23','2027-08-17','\u{1F9F5}','Raksha Bandhan','Gifts your sibling will love','raksha-bandhan'],
    ['2027-08-15','2027-08-25','\u{1F99A}','Janmashtami','Little joys for Kanha celebrations','janmashtami'],
    ['2027-08-21','2027-09-04','\u{1F33A}','Ganesh Chaturthi','Welcome Bappa with joy','ganesh-chaturthi'],
    ['2027-09-09','2027-09-30','\u{1F483}','Navratri & Dandiya','Jewellery for garba nights','navratri'],
    ['2027-09-29','2027-10-09','\u{1F3F9}','Dussehra','Celebrate the good','dussehra'],
    ['2027-09-27','2027-10-18','\u{1F319}','Karwa Chauth','Shine when the moon rises','karwa-chauth'],
    ['2027-09-29','2027-10-29','\u{1FA94}','Diwali','Festive glow & gifting','diwali'],
    ['2027-10-21','2027-10-31','\u{1F381}','Bhai Dooj','A treat for your bhai or behen','bhai-dooj'],
    ['2027-11-05','2027-12-15','\u{1F48D}','Wedding Season','Gifts for the bride & her squad','wedding-season'],
    ['2027-12-04','2027-12-25','\u{1F384}','Christmas','Little surprises, big smiles','christmas']
  ];

  const permanentSlugs = [
    'birthday', 'friendship', 'anniversary'
  ];

  const events = rows.map(
    ([showFrom, festivalDate, emoji, name, blurb, slug]) => ({
      showFrom, festivalDate, emoji, name, blurb, slug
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
    return '#/shop?occ=' + encodeURIComponent(event.slug);
  }

  UL.occasionCalendar = {
    find(slug) {
      return events.find(event => event.slug === slug);
    },
    istDate,
    seasonal,
    permanent,
    href,
    cards(now = new Date()) {
      const featured = seasonal(now);
      const used = new Set(featured.map(event => event.slug));
      return [...featured, ...permanent().filter(event => !used.has(event.slug))];
    }
  };
})();