import { isDeepStrictEqual as equal } from 'node:util';
import { Cart } from '../src/server/models/cart';
import { Category } from '../src/server/models/category';
import { Product } from '../src/server/models/product';
import { Order } from '../src/server/models/order';
import { PaymentEvent } from '../src/server/models/payment-event';
import { PaymentIssue } from '../src/server/models/payment-issue';
import { Session } from '../src/server/models/session';
import { RateLimitCounter } from '../src/server/models/rate-limit';
import { User } from '../src/server/models/user';
import { SHOP_INDEX_SPECS, checkCollection, type IndexInfo } from '../src/lib/shop/index-spec';
import { PRODUCTION_MONGO_HOST } from '../src/lib/mongo-host';

const models = [Cart,Category,Product,Order,PaymentEvent,PaymentIssue,Session,RateLimitCounter,User];
type Entry = IndexInfo & {hidden?:boolean; collation?:unknown};
export const expected = models.map(model => ({
  collection:model.collection.name,
  indexes:model.schema.indexes().map(([key,opts])=>({
    key, name:opts.name ?? Object.entries(key).flat().join('_'),
    unique:!!opts.unique, sparse:!!opts.sparse,
    expireAfterSeconds:opts.expireAfterSeconds, partialFilterExpression:opts.partialFilterExpression
  } as Entry))
}));

export function validatePlan() {
  for(const collection of new Set(SHOP_INDEX_SPECS.map(s=>s.collection))){
    const items=expected.find(m=>m.collection===collection)?.indexes ?? [];
    if(checkCollection(collection,items).length) throw Error('Shop schema mismatch');
  }
}
export function compare(want:Entry, existing:Entry[]) {
  const sameKey=(item:Entry)=>equal(Object.entries(item.key??{}),Object.entries(want.key??{}));
  const item=existing.find(i=>i.name===want.name);
  if(!item) return existing.some(sameKey)?'conflict':'missing';
  return sameKey(item) && !!item.unique===!!want.unique && !!item.sparse===!!want.sparse &&
    !item.hidden && !item.collation && equal(item.partialFilterExpression,want.partialFilterExpression) &&
    item.expireAfterSeconds===want.expireAfterSeconds ? 'present':'conflict';
}

// A separate, short-lived read-only credential must be supplied for a future audit.
// No generic or preview URI fallback. Accept no driver overrides or alternate hosts.
export function checkTarget(uri:string) {
  const u=new URL(uri);
  if(u.protocol!=='mongodb+srv:'||u.hostname!==PRODUCTION_MONGO_HOST||u.port||u.search||u.hash||
    !u.username||!u.password||u.pathname!=='/unbox_love') throw Error('Wrong audit target');
}
export async function audit(list:(collection:string)=>Promise<Entry[]>) {
  validatePlan();
  const rows=[];
  for(const {collection,indexes} of expected){
    const actual=await list(collection);
    for(const want of indexes) rows.push({collection,index:want.name,status:compare(want,actual)});
  }
  return rows;
}
