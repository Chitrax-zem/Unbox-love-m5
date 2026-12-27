import { it } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import sharp from 'sharp';
import { shopWorld } from './helpers/shop-fixtures';
import { Order } from '../../src/server/models/order';
import { ownReview, readReviews, moderationQueue, delivered, keyFor, submission, thumbnail, writeReview } from '../../src/server/shop/reviews';

const productId = 'a'.repeat(24);
const body = {productId, stars:5, comment:'Beautiful!'};

it('accepts only one to five whole stars and customer-supplied fields', () => {
  for (const stars of [0,6,2.5,'4']) assert.equal(submission.safeParse({...body,stars}).success,false);
  for (const extra of [{state:'approved'},{comment:'   '},{photo:'https://example.org/x'}])
    assert.equal(submission.safeParse({...body,...extra}).success,false);
});

it('bounds and re-encodes photos without retaining metadata',async () => {
  const jpg = await sharp({create:{width:640,height:300,channels:3,background:'pink'}}).withMetadata().jpeg().toBuffer();
  const photo = await thumbnail('data:image/jpeg;base64,'+jpg.toString('base64'));
  const meta = await sharp(Buffer.from(photo.split(',')[1],'base64')).metadata();
  assert.equal(meta.width,480);
  assert.equal(meta.exif,undefined);
  await assert.rejects(thumbnail('data:image/jpeg;base64,QQ=='));
});

it('checks session, CSRF, delivered ownership, uniqueness and moderation', async t => {
  const {request,deps,userA} = await shopWorld();
  const submit = () => writeReview(request('/api/reviews',{body}),deps.auth,false);
  assert.equal((await writeReview(request('/api/reviews',{body,who:'anon'}),deps.auth,false)).status,401);
  assert.equal((await writeReview(request('/api/reviews',{body,csrf:false}),deps.auth,false)).status,403);
  assert.equal((await writeReview(request('/api/admin/reviews',{body}),deps.auth,true)).status,403);
  let eligible = false;
  const find = (filter:unknown) => {
    assert.deepEqual(filter,delivered(userA.id,productId));
    return {select:()=>({lean:async()=>eligible ? {items:[{productId,name:'Gift'}]} : null})};
  };
  t.mock.method(Order,'findOne',find);
  assert.equal((await submit()).status,403);
  eligible = true;
  const original = mongoose.connection.db;
  t.after(()=>{ Reflect.set(mongoose.connection,'db',original); });
  const key = keyFor(userA.id,productId);
  let saved = false;
  Reflect.set(mongoose.connection,'db',{collection:()=>({
    async insertOne(doc:{_id:string;state:string}) {
      assert.equal(doc._id,key);
      assert.equal(doc.state,'pending');
      if (saved) throw {code:11000};
      saved = true;
    },
    async updateOne(filter:unknown,update:unknown) {
      assert.deepEqual(filter,{_id:key,state:'pending',revision:{$exists:false}});
      assert.deepEqual(update,{$set:{state:'approved'},$inc:{revision:1}});
      return {matchedCount:1};
    },
  })});
  assert.equal((await submit()).status,201);
  assert.equal((await submit()).status,409);
  const approve = request('/api/admin/reviews',{who:'owner',body:{key,state:'pending',next:'approved'}});
  assert.equal((await writeReview(approve,deps.auth,true)).status,200);
});

it('edits only the signed-in review, removes its photo and rejects stale approval',async t=>{
  const {request,deps,userA} = await shopWorld();
  const original = mongoose.connection.db;
  t.after(()=>{ Reflect.set(mongoose.connection,'db',original); });
  const key = keyFor(userA.id,productId);
  t.mock.method(Order,'findOne',()=>({select:()=>({lean:()=>({items:[{productId,name:'Gift'}]})})}));
  Reflect.set(mongoose.connection,'db',{collection:()=>({
    findOne:({_id}:{_id:string})=>_id===key?{_id,stars:4,comment:'Old',state:'pending',photo:'private',revision:2}:null,
    updateOne(filter:{_id:string;revision:number},op:unknown) {
      assert.equal(filter._id,key);
      if (filter.revision!==2) return {matchedCount:0};
      assert.deepEqual(op,{$set:{stars:5,comment:'Beautiful!',state:'pending',created:(op as {$set:{created:Date}}).$set.created},
        $inc:{revision:1},$unset:{photo:''}});
      return {matchedCount:1};
    }
  })});
  const path = '/api/reviews?mine='+productId;
  assert.deepEqual(await (await ownReview(request(path,{who:'b'}),deps.auth)).json(),{review:null});
  assert.deepEqual(await (await ownReview(request(path),deps.auth)).json(),
    {review:{stars:4,comment:'Old',state:'pending',hasPhoto:true,revision:2}});
  const patch = (csrf:boolean)=>writeReview(request('/api/reviews',{method:'PATCH',csrf,body:{...body,revision:2,removePhoto:true}}),deps.auth,false);
  assert.equal((await patch(false)).status,403);
  assert.equal((await patch(true)).status,200);
  const old = request('/api/admin/reviews',{who:'owner',body:{key,revision:1,state:'pending',next:'approved'}});
  assert.equal((await writeReview(old,deps.auth,true)).status,409);
});

it('filters approved ratings before paging and keeps the product average',async t=>{
  const {Product} = await import('../../src/server/models/product');
  t.mock.method(Product,'find',()=>({select:()=>({lean:()=>[{_id:productId}]})}));
  const original = mongoose.connection.db;
  t.after(()=>{ Reflect.set(mongoose.connection,'db',original); });
  const stats = [{average:4.3,count:12}];
  const cursor = {sort(order:unknown){assert.deepEqual(order,{stars:1,created:-1,_id:1});return this;},
    skip(n:number){assert.equal(n,5);return this;},limit(n:number){assert.equal(n,6);return this;},
    toArray:()=>Array(6).fill({stars:5})};
  Reflect.set(mongoose.connection,'db',{collection:()=>({
    aggregate:()=>({toArray:()=>stats}),
    find(filter:unknown) {
      assert.deepEqual(filter,{productId:{$in:[productId]},state:'approved',stars:5});
      return cursor;
    }
  })});
  const url='https://local.test/api/reviews?ids='+productId+'&page=1&sort=lowest&stars=';
  assert.equal((await readReviews(new Request(url+'6'))).status,400);
  const result=await (await readReviews(new Request(url+'5'))).json();
  assert.deepEqual(result.stats,stats);
  assert.equal(result.rows.length,5);
  assert.equal(result.more,true);
});

it('filters the owner queue before pagination and returns the revision',async t=>{
  const original = mongoose.connection.db;
  t.after(()=>{ Reflect.set(mongoose.connection,'db',original); });
  const cursor = {sort(){return this;},skip(){return this;},limit(){return this;},
    toArray:()=>[{state:'pending',revision:3}]};
  Reflect.set(mongoose.connection,'db',{collection:()=>({find(filter:unknown){
    assert.deepEqual(filter,{state:'pending'});return cursor;
  }})});
  assert.equal((await moderationQueue(0,'pending')).rows[0].revision,3);
});
