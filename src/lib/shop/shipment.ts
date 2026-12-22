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
