// Store the carrier key and waybill only. Links always come from this fixed list.
export const carriers = ['Delhivery', 'Blue Dart', 'DTDC', 'India Post', 'Other'] as const;
export type Shipment = { carrier: typeof carriers[number]; waybill: string };
const sites: Record<Shipment['carrier'], string | null> = {
  Delhivery: 'https://www.delhivery.com/tracking',
  'Blue Dart': 'https://www.bluedart.com/how-to-track',
  DTDC: 'https://www.dtdc.com/track-your-shipment/',
  'India Post': 'https://www.indiapost.gov.in/',
  Other: null,
};

export const waybillPattern = /^[A-Za-z0-9][A-Za-z0-9-]{3,39}$/;

export function shipmentInfo(value?: Shipment | null) {
  if (!value || !carriers.includes(value.carrier) ||
      typeof value.waybill !== 'string' || !waybillPattern.test(value.waybill)) return null;
  return { carrier: value.carrier, waybill: value.waybill, url: sites[value.carrier] };
}

// A reminder to check the courier, never a promised delivery date.
export function transitNote(order: {
  status: string; history: {status: string; at: string}[];
}, now = Date.now()) {
  if (order.status !== 'shipped') return '';
  const event = [...order.history].reverse().find(h => h.status === 'shipped');
  const days = event && Math.floor((now - Date.parse(event.at)) / 86400000);
  if (days === undefined || !Number.isFinite(days) || days < 0) return '';
  const age = days === 0 ? 'Dispatched less than a day ago' :
    days + (days === 1 ? ' day' : ' days') + ' since dispatch';
  return days >= 7 ? age + ' · Check with courier' : age;
}
