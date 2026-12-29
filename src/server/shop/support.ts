import mongoose from 'mongoose';
import { z } from 'zod';
import { Order } from '../models/order';
import { requireCsrf, requireOwner, requireUser } from '@/lib/auth/authz';
import type { AuthDeps } from '@/lib/auth/types';
import { readJsonBody } from '@/lib/auth/handlers';
import { checkLimits } from '@/lib/auth/rate-limit';

const id = z.string().regex(/^[a-f0-9]{24}$/);
const state = z.enum(['Open', 'Reviewing', 'Resolved']);
const topic = z.enum(['Cancellation', 'Return', 'Refund', 'Damaged item', 'Delivery', 'Other']);
const common = {orderId:id, version:z.number().int().min(0).max(99), message:z.string().trim().min(5).max(700)};
const customerInput = z.strictObject({...common, topic});
const ownerInput = z.strictObject({...common, status:state.exclude(['Open'])});
type Entry = {by:string; message:string; at:Date; label:string};
type Ticket = {
  _id:string; userId:string; number:string; version:number; status:string;
  topic:string; updated:Date; entries:Entry[];
};
const tickets = () => mongoose.connection.db!.collection<Ticket>('orderSupport');
const reply = (data:unknown,status=200) => Response.json(data,{status,headers:{'Cache-Control':'private, no-store'}});
const error = (message:string,status:number) => reply({error:{message}},status);
const conflict = () => error('This conversation changed. Refresh before replying.',409);
const view = (t:Ticket) => ({
  orderId:t._id, number:t.number, topic:t.topic, status:t.status, version:t.version, entries:t.entries,
});

export async function handleSupport(request:Request, provider:()=>Promise<AuthDeps>, owner=false) {
  try {
    const deps = await provider();
    const auth = await (owner ? requireOwner : requireUser)(deps,request);
    if (!auth.ok) return error(auth.message,auth.status);
    const user = auth.ctx.user;
    if (!owner && user.role !== 'customer') return error('Customer account required.',403);
    if (request.method === 'GET') {
      const params = new URL(request.url).searchParams;
      if (!owner) {
        const key = id.safeParse(params.get('orderId'));
        if (!key.success) return error('Invalid order.',400);
        const t = await tickets().findOne({_id:key.data,userId:user.id});
        return reply({ticket:t ? view(t) : null});
      }
      const filter = state.safeParse(params.get('status'));
      const page = z.coerce.number().int().min(1).max(10000).safeParse(params.get('page') ?? '1');
      if (!filter.success || !page.success) return error('Invalid filter.',400);
      const rows = await tickets().find({status:filter.data}).sort({updated:-1,_id:1})
        .skip((page.data-1)*10).limit(11).toArray();
      return reply({items:rows.slice(0,10).map(view),more:rows.length>10});
    }
    if (requireCsrf(deps,request,auth)) return error('Refresh and try again.',403);
    const body = await readJsonBody(request,4096);
    if (!body.ok) return reply(body.result.body,body.result.status);
    const parsed = (owner ? ownerInput : customerInput).safeParse(body.data);
    if (!parsed.success) return error('Check the request and use 5–700 characters.',400);
    const rate = await checkLimits(deps.limiter,[{rule:{name:'order-support',limit:owner?60:10,windowMs:60000},value:user.id}],Date.now());
    if (!rate.allowed) return error('Please wait a minute before sending another message.',429);
    const data = parsed.data;
    const {orderId:_id,version,message} = data;
    if (version >= 98 && !owner) return error('Conversation full. Please use the contact page.',409);
    const now = new Date();
    const status = 'status' in data ? data.status : 'Open';
    const entry = {by:owner?'Store':'Customer',message,at:now,label:'topic' in data?data.topic:status};
    if ('topic' in data) {
      const order = await Order.findOne({_id,userId:user.id}).select('orderNumber status history').lean();
      if (!order) return error('Order unavailable.',404);
      if (data.topic === 'Cancellation' && !['confirmed','processing'].includes(order.status)) {
        const delivered = order.history?.find(h => h.status === 'delivered')?.at;
        const elapsed = delivered instanceof Date ? now.getTime() - delivered.getTime() : NaN;
        if (order.status !== 'delivered' || !(elapsed >= 0 && elapsed <= 7 * 86400000))
          return error('Cancellation unavailable. For a delivery issue, choose Delivery or Damaged item.',409);
      }
      if (version === 0) {
        const t = {_id,userId:user.id,number:order.orderNumber,version:1,topic:data.topic,status,updated:now,entries:[entry]};
        try { await tickets().insertOne(t); }
        catch (err) {
          if ((err as {code?:number})?.code === 11000) return conflict();
          throw err;
        }
        return reply({ticket:view(t)});
      }
    }
    const saved = await tickets().findOneAndUpdate(
      {_id, version, ...(owner ? {} : {userId:user.id})},
      {$inc:{version:1},$set:{status,updated:now,...('topic' in data?{topic:data.topic}:{})},$push:{entries:entry}},
      {returnDocument:'after',includeResultMetadata:false});
    return saved ? reply({ticket:view(saved)}) : conflict();
  } catch { return error('Support unavailable. Refresh to check your request.',503); }
}
