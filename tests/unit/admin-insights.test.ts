import assert from 'node:assert/strict';
import { it } from 'node:test';
import { reportCSV, reportRows, DAY, reportingWindow, summarizeSales, type SalesRows } from '../../src/lib/admin/insights';

it('starts the day and week at Monday midnight in India, even when UTC is Sunday', () => {
  const at = new Date('2026-12-27T18:30:00Z');
  const w = reportingWindow(7, at);
  assert.deepEqual(w.today, at);
  assert.deepEqual(w.week, at);
  assert.equal(w.month.toISOString(), '2026-11-30T18:30:00.000Z');
  assert.equal(w.start.toISOString(), '2026-12-21T18:30:00.000Z');
  const before = reportingWindow(7, new Date(at.getTime() - 1));
  assert.equal(before.week.toISOString(), '2026-12-20T18:30:00.000Z');
});

it('starts a new IST year and compares the same elapsed time for each range', () => {
  for (const days of [7, 30, 90] as const) {
    const w = reportingWindow(days, new Date('2026-12-31T19:12:23.123Z'));
    assert.equal(w.month.toISOString(), '2026-12-31T18:30:00.000Z');
    assert.equal(w.start.getTime() - w.previous.getTime(), days * DAY);
    assert.equal(w.now.getTime() - w.previousEnd.getTime(), days * DAY);
    assert.equal(w.today.getTime() - w.start.getTime(), (days - 1) * DAY);
  }
});

const sample: SalesRows = {
  daily: [
    { _id: '2026-12-26', orders: 1, salesPaise: 129950, units: 3, shippingPaise: 5000 },
    { _id: '2026-12-20', orders: 2, salesPaise: 10050, units: 2, shippingPaise: 0 },
  ],
  previous: [{ salesPaise: 49000 }],
  calendar: [{ today: 129950, week: 129950, month: 200000 }],
  leaders: [{ name: 'Hamper', sku: 'G-1', units: 3, salesPaise: 129950 }],
};

it('fills gaps and separates shipping, paid orders, items and calendar sales', () => {
  const data = summarizeSales(reportingWindow(7, new Date('2026-12-26T10:30:00Z')), sample);
  assert.deepEqual(data.trend.map(p => p.orders), [2, 0, 0, 0, 0, 0, 1]);
  assert.equal(data.orders, 3);
  assert.equal(data.units, 5);
  assert.equal(data.shippingPaise, 5000);
  assert.equal(data.salesPaise, 140000);
  assert.equal(data.calendar.month, 200000);
  assert.equal(data.previousPaise, 49000);
  assert.equal(data.leaders[0].sku, 'G-1');
});

it('includes every date once in the 90-day chart, including its short final interval', () => {
  const w = reportingWindow(90, new Date('2026-12-26T12:00:00Z'));
  const daily = Array.from({ length: 90 }, (_, i) => ({
    ...sample.daily[0], _id: new Date(w.start.getTime() + (i + 0.5) * DAY).toISOString().slice(0, 10),
  }));
  const data = summarizeSales(w, { ...sample, daily });
  assert.deepEqual(data.trend.map(p => p.orders), [...Array(12).fill(7), 6]);
  assert.equal(data.trend.reduce((sum, p) => sum + p.salesPaise, 0), 90 * 129950);
});

it('keeps empty periods at zero without invented sales or leaders', () => {
  const data = summarizeSales(reportingWindow(30, new Date('2026-12-26T12:00:00Z')));
  assert.equal(data.trend.length, 30);
  assert.ok(data.trend.every(p => p.orders === 0 && p.salesPaise === 0));
  assert.deepEqual(data.leaders, []);
  assert.deepEqual(data.calendar, { today: 0, week: 0, month: 0 });
});

it('exports complete IST ranges including empty days and refund-only days', () => {
  const { dates } = summarizeSales(reportingWindow(7, new Date('2026-12-31T18:30:00Z')));
  assert.equal(dates.length,7);
  assert.equal(dates[0]._id,'2026-12-26');
  const issues = [{_id:'2027-01-01',cancelled:1,pending:0,recorded:1,recordedPaise:501}];
  const weeks = reportRows(dates, issues, 'Weekly');
  assert.deepEqual(weeks.map(w=>w._id),['2026-12-26','2026-12-28']);
  assert.equal(weeks[1].recorded,1);
  assert.equal(weeks[0].end,'2026-12-27');
  const months = reportRows(dates,issues,'Monthly');
  assert.equal(months.length,2);
  assert.equal(months[0].end,'2026-12-31');
  assert.ok(reportCSV(months).endsWith('2027-01-01,2027-01-01,0,0,0.00,0.00,0.00,,1,0,1,5.01\r\n'));
});

it('calculates a weighted average including shipping and rounds to a paisa', () => {
  const dates = [
    {_id:'2026-12-21',orders:2,units:3,salesPaise:10000,shippingPaise:50},
    {_id:'2026-12-22',orders:1,units:2,salesPaise:20000,shippingPaise:0},
  ];
  assert.match(reportCSV(reportRows(dates,[],'Weekly')), /,3,5,300.00,0.50,300.50,100.17,/);
  assert.equal(reportRows(dates,[],'Daily').length,2);
});
