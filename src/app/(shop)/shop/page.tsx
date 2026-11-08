import { ShopGrid } from './ShopGrid';

export const dynamic = 'force-dynamic';

export default function ShopPage() {
  return (<><h1>Shop</h1><p className="sh-muted">Real products from the catalogue. Add to your cart, then check out securely.</p><ShopGrid /></>);
}
