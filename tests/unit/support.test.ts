import { it } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { shopWorld } from './helpers/shop-fixtures';
import { Order } from '../../src/server/models/order';
import { handleSupport } from '../../src/server/shop/support';

const path = '/api/support';
const admin = '/api/admin/support';
const orderId = 'a'.repeat(24);
const body = { orderId, version:0, topic:'Cancellation', message:'Please cancel this order.' };
const answer = { orderId, version:1, status:'Reviewing', message:'We will check this.' };

it('keeps support private and checks role, CSRF and permitted fields',async()=>{
  const {request,deps} = await shopWorld();
  const provider = async()=>deps.auth;
  assert.equal((await handleSupport(request(path,{who:'anon'}),provider)).status,401);
  assert.equal((await handleSupport(request(admin),provider,true)).status,403);
  assert.equal((await handleSupport(request(path,{who:'owner'}),provider)).status,403);
  assert.equal((await handleSupport(request(path,{body,csrf:false}),provider)).status,403);
  assert.equal((await handleSupport(request(admin,{who:'owner',body:answer,csrf:false}),provider,true)).status,403);
  for (const extra of [{status:'Resolved'},{message:'   '},{userId:'someone'},{message:'a'.repeat(701)}]) {
    assert.equal((await handleSupport(request(path,{body:{...body,...extra}}),provider)).status,400);
  }
});

it('checks order ownership and rejects duplicates and stale replies',async t=>{
  const {request,deps,userA} = await shopWorld();
  const provider = async()=>deps.auth;
  const original = mongoose.connection.db;
  t.after(()=>{ Reflect.set(mongoose.connection,'db',original); });
  let status = 'shipped';
  let at = new Date(0);
  t.mock.method(Order,'findOne',({userId}:{userId:string})=>({select:()=>({lean:()=>
    userId === userA.id ? {status,orderNumber:'UL-TEST',history:[{status:'delivered',at}]} : null})}));
  type Row = {userId:string;version:number;entries:unknown[]};
  let saved:Row | undefined;
  Reflect.set(mongoose.connection,'db',{collection:()=>({
    insertOne(row:Row) {
      if (saved) throw {code:11000};
      saved = row;
    },
    findOne(q:{userId:string}) { return saved?.userId === q.userId ? saved : null; },
    findOneAndUpdate(q:{version:number},op:{$set:object;$push:{entries:unknown}}) {
      if (!saved || saved.version !== q.version) return null;
      saved.version++;
      saved.entries.push(op.$push.entries);
      return Object.assign(saved,op.$set);
    },
  })});
  const create = () => handleSupport(request(path,{body}),provider);
  assert.equal((await handleSupport(request(path,{who:'b',body}),provider)).status,404);
  assert.equal((await create()).status,409);
  status = 'delivered';
  assert.equal((await create()).status,409);
  at = new Date(Date.now()-6*86400000);
  assert.equal((await create()).status,200);
  saved = undefined;
  status = 'confirmed';
  assert.equal((await create()).status,200);
  assert.equal((await create()).status,409);
  const url = path+'?orderId='+orderId;
  assert.deepEqual(await (await handleSupport(request(url,{who:'b'}),provider)).json(),{ticket:null});
  const update = () => handleSupport(request(admin,{who:'owner',body:answer}),provider,true);
  assert.equal((await update()).status,200);
  assert.equal((await update()).status,409);
  const read = await handleSupport(request(url),provider);
  assert.match(read.headers.get('cache-control') || '',/no-store/);
  const {ticket} = await read.json();
  assert.equal(ticket.userId,undefined);
  assert.equal(ticket.status,'Reviewing');
  assert.equal(ticket.entries.length,2);
  assert.equal(ticket.entries[1].message,answer.message);
});
