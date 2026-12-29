import { it } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { shopWorld } from './helpers/shop-fixtures';
import { Product } from '../../src/server/models/product';
import { handleStock } from '../../src/server/shop/stock-alerts';

const path = '/api/account/stock-alerts';
const productId = 'a'.repeat(24);
const body = {productId,watch:true};

it('guards stock alerts and private inventory separately',async()=>{
  const {request,deps} = await shopWorld();
  const provider = async()=>deps.auth;
  assert.equal((await handleStock(request(path,{who:'anon'}),provider)).status,401);
  assert.equal((await handleStock(request(path,{csrf:false,body}),provider)).status,403);
  assert.equal((await handleStock(request(path,{body:{...body,userId:'someone'}}),provider)).status,400);
  assert.equal((await handleStock(request('/api/admin/stock-watch?ids='+productId),provider,true)).status,403);
  assert.equal((await handleStock(request(path,{who:'owner'}),provider)).status,403);
});

it('uses the signed-in customer, an atomic set and only public availability',async t=>{
  const {request,deps,userA} = await shopWorld();
  const provider = async()=>deps.auth;
  const original = mongoose.connection.db;
  t.after(()=>{ Reflect.set(mongoose.connection,'db',original); });
  const ids = new Set<string>();
  Reflect.set(mongoose.connection,'db',{collection:()=>({
    findOne:({_id}:{_id:string})=>({products:_id===userA.id?[...ids]:[]}),
    updateOne:(filter:{_id:string},op:Record<string,{products:string}>)=>{
      assert.equal(filter._id,userA.id);
      if(op.$addToSet) ids.add(op.$addToSet.products);
      if(op.$pull) ids.delete(op.$pull.products);
      return {matchedCount:1};
    },
  })});
  let stock = 0;
  t.mock.method(Product,'exists',(where:unknown)=>{
    assert.deepEqual(where,{_id:productId,status:'published',stock:0});
    return stock===0;
  });
  t.mock.method(Product,'find',()=>({select:()=>({lean:()=>[{_id:productId,name:'Rose',slug:'rose',stock}]})}));
  for(let n=0;n<2;n++) assert.equal((await handleStock(request(path,{body}),provider)).status,200);
  assert.equal(ids.size,1);
  assert.deepEqual(await (await handleStock(request(path,{who:'b'}),provider)).json(),{items:[]});
  stock=12;
  assert.equal((await handleStock(request(path,{body}),provider)).status,409);
  assert.deepEqual(await (await handleStock(request(path),provider)).json(),
    {items:[{id:productId,name:'Rose',slug:'rose',available:true}]});
  await handleStock(request(path,{body:{productId,watch:false}}),provider);
  assert.equal(ids.size,0);
});

it('checks the owner’s export fields without returning customer identities', async t => {
  const { request, deps } = await shopWorld();
  const original = mongoose.connection.db;
  t.after(() => { Reflect.set(mongoose.connection, 'db', original); });
  Reflect.set(mongoose.connection, 'db', { collection: () => ({
    aggregate: () => ({ toArray: () => [{ _id: productId, count: 3 }] }),
  }) });
  const fields = { name: 'Rose', sku: 'ROS-1', pricePaise: 59900, status: 'archived', stock: 0 };
  t.mock.method(Product, 'find', () => ({
    select: (selection: string) => {
      for (const key of Object.keys(fields)) assert.ok(selection.split(' ').includes(key));
      return { lean: () => [{ _id: productId, ...fields, privateNote: 'sample' }] };
    },
  }));
  const res = await handleStock(request('/api/admin/stock-watch?ids=' + productId, { who: 'owner' }),
    async () => deps.auth, true);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(await res.json(), { items: [{ id: productId, ...fields, log: [], watching: 3 }] });
});
