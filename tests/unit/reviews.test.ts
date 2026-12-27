import { it } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import sharp from 'sharp';
import { shopWorld } from './helpers/shop-fixtures';
import { Order } from '../../src/server/models/order';
import { delivered, keyFor, submission, thumbnail, writeReview } from '../../src/server/shop/reviews';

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
      assert.deepEqual(filter,{_id:key,state:'pending'});
      assert.deepEqual(update,{$set:{state:'approved'}});
      return {matchedCount:1};
    },
  })});
  assert.equal((await submit()).status,201);
  assert.equal((await submit()).status,409);
  const approve = request('/api/admin/reviews',{who:'owner',body:{key,state:'pending',next:'approved'}});
  assert.equal((await writeReview(approve,deps.auth,true)).status,200);
});
