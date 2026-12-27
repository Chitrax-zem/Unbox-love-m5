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
  const dates: Daily[] = [];
  const trend: Point[] = [];
  const step = w.days === 90 ? 7 : 1;
  for (let i = 0; i < w.days; i++) {
    const day = w.start.getTime() + i * DAY;
    if (i % step === 0) {
      const end = Math.min(day + (step - 1) * DAY, w.today.getTime());
      trend.push({ label: dateLabel.format(day) + (step > 1 ? ' – ' + dateLabel.format(end) : ''), orders: 0, salesPaise: 0 });
    }
    const key = new Date(day + IST).toISOString().slice(0, 10);
    const d = daily.get(key);
    dates.push(d ?? { _id:key, orders:0, units:0, salesPaise:0, shippingPaise:0 });
    if (!d) continue;
    const point = trend[trend.length - 1];
    point.orders += d.orders;
    point.salesPaise += d.salesPaise;
    totals.orders += d.orders;
    totals.units += d.units;
    totals.salesPaise += d.salesPaise;
    totals.shippingPaise += d.shippingPaise;
  }
  return { ...totals, dates, trend, previousPaise: rows?.previous[0]?.salesPaise ?? 0,
    leaders: rows?.leaders ?? [], calendar: rows?.calendar[0] ?? { today: 0, week: 0, month: 0 } };
}

export type ExceptionDay = { _id:string; cancelled:number; pending:number; recorded:number; recordedPaise:number };
export type Interval = 'Daily' | 'Weekly' | 'Monthly';

export function reportRows(dates:Daily[], issues:ExceptionDay[], interval:Interval) {
  const byDate = new Map(issues.map(day=>[day._id,day]));
  const groups = new Map<string,Daily & ExceptionDay & {end:string}>();
  for (const d of dates) {
    const date = new Date(d._id+'T00:00:00Z');
    const monday = date.getTime() - ((date.getUTCDay()+6)%7)*DAY;
    const key = interval === 'Monthly' ? d._id.slice(0,7) :
      interval === 'Weekly' ? new Date(monday).toISOString().slice(0,10) : d._id;
    const row = groups.get(key) ?? {_id:d._id,end:d._id,orders:0,units:0,salesPaise:0,shippingPaise:0,
      cancelled:0,pending:0,recorded:0,recordedPaise:0};
    row.end = d._id;
    row.orders += d.orders;
    row.units += d.units;
    row.salesPaise += d.salesPaise;
    row.shippingPaise += d.shippingPaise;
    const issue = byDate.get(d._id);
    if (issue) {
      row.cancelled += issue.cancelled;
      row.pending += issue.pending;
      row.recorded += issue.recorded;
      row.recordedPaise += issue.recordedPaise;
    }
    groups.set(key,row);
  }
  return [...groups.values()];
}

export function reportCSV(rows:ReturnType<typeof reportRows>) {
  const money = (value:number) => (value/100).toFixed(2);
  return ['From IST,Through IST,Paid orders,Units,Product sales INR,Shipping INR,Order value INR,Average order INR,Cancelled,Refund pending,Refund recorded,Recorded refund order value INR',
    ...rows.map(r=>{
      const total = r.salesPaise+r.shippingPaise;
      return [r._id,r.end,r.orders,r.units,money(r.salesPaise),money(r.shippingPaise),money(total),
        r.orders ? money(Math.round(total/r.orders)) : '',r.cancelled,r.pending,r.recorded,money(r.recordedPaise)].join(',');
    })].join('\r\n')+'\r\n';
}
