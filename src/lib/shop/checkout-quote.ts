export type QuoteLine = {
  productId: string;
  quantity: number;
  unitPricePaise: number;
};

export type CheckoutQuote = {
  couponCode?: string;
  productOffPaise?: number;
  shippingOffPaise?: number;
  items: QuoteLine[];
  shippingPaise: number;
  totalPaise: number;
};

function normalize(input: unknown): CheckoutQuote | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return null;
  }

  const q = input as Record<string, unknown>;

  if (!Array.isArray(q.items) || q.items.length < 1 || q.items.length > 20) {
    return null;
  }

  const validMoney = (n: unknown): n is number =>
    typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;

  if (!validMoney(q.shippingPaise) || !validMoney(q.totalPaise)) {
    return null;
  }

  const productOffPaise = q.productOffPaise ?? 0;
  const shippingOffPaise = q.shippingOffPaise ?? 0;
  if (!validMoney(productOffPaise) || !validMoney(shippingOffPaise) ||
      (q.couponCode !== undefined && typeof q.couponCode !== 'string') ||
      (!!q.couponCode !== (productOffPaise + shippingOffPaise > 0))) return null;
  const items: QuoteLine[] = [];
  const seen = new Set<string>();
  let subtotal = 0;

  for (const raw of q.items) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;

    const { productId, quantity, unitPricePaise } = raw;

    if (
      typeof productId !== 'string' ||
      !productId ||
      productId.length > 128 ||
      seen.has(productId) ||
      typeof quantity !== 'number' ||
      !Number.isSafeInteger(quantity) ||
      quantity < 1 ||
      quantity > 10 ||
      !validMoney(unitPricePaise)
    ) return null;

    seen.add(productId);
    subtotal += quantity * unitPricePaise;

    if (!Number.isSafeInteger(subtotal)) return null;

    items.push({ productId, quantity, unitPricePaise });
  }

  if (
    !Number.isSafeInteger(subtotal + q.shippingPaise) ||
    productOffPaise > subtotal || subtotal - productOffPaise + q.shippingPaise !== q.totalPaise
  ) return null;

  items.sort((a, b) =>
    a.productId < b.productId ? -1 :
    a.productId > b.productId ? 1 : 0
  );

  return {
    couponCode: q.couponCode, productOffPaise, shippingOffPaise,
    items,
    shippingPaise: q.shippingPaise,
    totalPaise: q.totalPaise,
  };
}

export function matchesCheckoutQuote(
  reviewed: unknown,
  current: CheckoutQuote,
): boolean {
  const a = normalize(reviewed);
  const b = normalize(current);

  if (!a || !b) return false;

  return (
    a.couponCode === b.couponCode && a.productOffPaise === b.productOffPaise &&
    a.shippingOffPaise === b.shippingOffPaise &&
    a.shippingPaise === b.shippingPaise &&
    a.totalPaise === b.totalPaise &&
    a.items.length === b.items.length &&
    a.items.every((line, i) =>
      line.productId === b.items[i].productId &&
      line.quantity === b.items[i].quantity &&
      line.unitPricePaise === b.items[i].unitPricePaise
    )
  );
}
