/** Calendar days in India. All amounts stay in integer paise. */
export const DAY = 86_400_000;
const IST = 330 * 60_000;
export type Period = 7 | 30 | 90;

export function reportingWindow(days: Period, now: Date) {
  const clock = new Date(now.getTime() + IST);
  const today = Date.UTC(clock.getUTCFullYear(), clock.getUTCMonth(), clock.getUTCDate()) - IST;
  const month = Date.UTC(clock.getUTCFullYear(), clock.getUTCMonth(), 1) - IST;
  const week = today - (clock.getUTCDay() + 6) % 7 * DAY;
  const start = today - (days - 1) * DAY;
  return {
    days, now, today: new Date(today), week: new Date(week), month: new Date(month),
    start: new Date(start), previous: new Date(start - days * DAY),
    previousEnd: new Date(now.getTime() - days * DAY),
  };
}

export type WindowDates = ReturnType<typeof reportingWindow>;
export type Point = { label: string; salesPaise: number; orders: number };
export type Daily = { _id: string; salesPaise: number; orders: number; units: number; shippingPaise: number };
export type Seller = { name: string; sku: string; units: number; salesPaise: number };
export type SalesRows = {
  daily: Daily[];
  leaders: Seller[];
  previous: { salesPaise: number }[];
  calendar: { today: number; week: number; month: number }[];
};

const dateLabel = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' });

export function summarizeSales(w: WindowDates, rows?: SalesRows) {
  const totals = { orders: 0, units: 0, salesPaise: 0, shippingPaise: 0 };
  const daily = new Map(rows?.daily.map(d => [d._id, d]));
  const trend: Point[] = [];
  const step = w.days === 90 ? 7 : 1;
  for (let i = 0; i < w.days; i++) {
    const day = w.start.getTime() + i * DAY;
    if (i % step === 0) {
      const end = Math.min(day + (step - 1) * DAY, w.today.getTime());
      trend.push({ label: dateLabel.format(day) + (step > 1 ? ' – ' + dateLabel.format(end) : ''), orders: 0, salesPaise: 0 });
    }
    const d = daily.get(new Date(day + IST).toISOString().slice(0, 10));
    if (!d) continue;
    const point = trend[trend.length - 1];
    point.orders += d.orders;
    point.salesPaise += d.salesPaise;
    totals.orders += d.orders;
    totals.units += d.units;
    totals.salesPaise += d.salesPaise;
    totals.shippingPaise += d.shippingPaise;
  }
  return { ...totals, trend, previousPaise: rows?.previous[0]?.salesPaise ?? 0,
    leaders: rows?.leaders ?? [], calendar: rows?.calendar[0] ?? { today: 0, week: 0, month: 0 } };
}
