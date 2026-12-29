import mongoose from 'mongoose';
import sharp from 'sharp';
import { z } from 'zod';
import { Order } from '../models/order';
import { Product } from '../models/product';
import { requireCsrf, requireOwner, requireUser } from '@/lib/auth/authz';
import { readJsonBody } from '@/lib/auth/handlers';
import { checkLimits } from '@/lib/auth/rate-limit';
import type { AuthDeps } from '@/lib/auth/types';

const id = z.string().regex(/^[a-f0-9]{24}$/);
export const submission = z.strictObject({
  productId: id, stars: z.number().int().min(1).max(5),
  comment: z.string().trim().min(1).max(800),
  photo: z.string().max(300000).regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/).optional(),
});
const revision = z.number().int().nonnegative().safe();
const edit = submission.extend({revision,removePhoto:z.boolean()});
const unchanged = (n:number) => n === 0 ? {$exists:false} : n;
const decision = z.strictObject({ revision:revision.default(0), key: z.string().regex(/^[a-f0-9]{24}:[a-f0-9]{24}$/),
  state: z.enum(['pending','approved','hidden']), next: z.enum(['approved','hidden']) });
type Review = Omit<z.infer<typeof submission>, 'photo'> & {
  revision?: number; _id: string; name: string; photo?: string; state: 'pending'|'approved'|'hidden'; created: Date;
};
// MongoDB's unique _id index serialises concurrent submissions, including repeat purchases.
export const keyFor = (user: string, product: string) => user + ':' + product;
const collection = () => mongoose.connection.db!.collection<Review>('productReviews');
export const delivered = (userId: string, productId: string) =>
  ({ userId, status: 'delivered' as const, 'items.productId': productId });

export async function thumbnail(photo: string) {
  const bytes = Buffer.from(photo.split(',')[1], 'base64');
  if (bytes.readUInt16BE(0) !== 0xffd8) throw Error('JPEG required');
  const output = await sharp(bytes, { limitInputPixels: 1500000 }).rotate()
    .resize(480,480,{ fit:'inside', withoutEnlargement:true }).jpeg({ quality:76 }).toBuffer();
  return 'data:image/jpeg;base64,' + output.toString('base64');
}

export async function moderationQueue(page: number, state?:Review['state']) {
  const rows = await collection().find(state ? {state} : {}).sort({ state: -1, created: -1, _id: 1 })
    .skip(page * 10).limit(11).toArray();
  return { more: rows.length > 10, rows: rows.slice(0,10).map(({_id,name,stars,comment,photo,state,revision=0}) =>
    ({ key:_id, name, stars, comment, photo, state, revision })) };
}

const json = (body: unknown, status = 200) => Response.json(body, {status,headers:{'Cache-Control':'private, no-store'}});
const fail = (message: string, status: number) => json({error:{message}}, status);
const invalid = () => fail('Check your rating, comment and photo.',400);

export async function ownReview(request:Request, deps:AuthDeps) {
  const auth = await requireUser(deps,request);
  if (!auth.ok) return fail(auth.message,auth.status);
  const user = auth.ctx.user;
  if (user.role !== 'customer') return fail('Customer account required.',403);
  const product = id.safeParse(new URL(request.url).searchParams.get('mine'));
  if (!product.success) return invalid();
  const row = await collection().findOne({_id:keyFor(user.id,product.data)});
  return json({review:row ? {stars:row.stars,comment:row.comment,state:row.state,
    hasPhoto:!!row.photo,revision:row.revision ?? 0} : null});
}

export async function readReviews(request: Request) {
  const params = new URL(request.url).searchParams;
  const ids = (params.get('ids') || '').split(',');
  if (!z.array(id).max(48).safeParse(ids).success) return invalid();
  const products = await Product.find({_id:{$in:ids},status:'published'}).select('_id').lean();
  const filter = {productId:{$in:products.map(p => String(p._id))},state:'approved' as const};
  const stats = await collection().aggregate([
    {$match:filter}, {$group:{_id:'$productId', average:{$avg:'$stars'}, count:{$sum:1}}}
  ]).toArray();
  if (!params.has('page')) return json({stats});
  const page = Number(params.get('page'));
  if (ids.length !== 1 || !Number.isSafeInteger(page) || page<0 || page>100000) return invalid();
  const sort = params.get('sort') ?? 'newest';
  const stars = params.get('stars');
  if (!['newest','highest','lowest'].includes(sort) || (stars !== null && !/^[1-5]$/.test(stars))) return invalid();
  const query = {...filter,...(stars ? {stars:Number(stars)} : {})};
  const order:Record<string,1|-1> = {};
  if (sort !== 'newest') order.stars = sort === 'highest' ? -1 : 1;
  order.created = -1;
  order._id = 1;
  const rows = await collection().find(query,{projection:{_id:0,stars:1,comment:1,photo:1}})
    .sort(order).skip(page*5).limit(6).toArray();
  return json({stats,rows:rows.slice(0,5),more:rows.length>5});
}

export async function writeReview(request: Request, deps: AuthDeps, admin: boolean) {
  const auth = await (admin ? requireOwner : requireUser)(deps, request);
  if (!auth.ok) return fail(auth.message,auth.status);
  if (requireCsrf(deps,request,auth)) return fail('Refresh the page and try again.',403);
  const user = auth.ctx.user;
  const body = await readJsonBody(request,admin ? 1024 : 310000);
  if (!body.ok) return json(body.result.body,body.result.status);
  if (admin) {
    const parsed = decision.safeParse(body.data);
    if (!parsed.success) return invalid();
    const {key,state,next} = parsed.data;
    const result = await collection().updateOne({_id:key,state,revision:unchanged(parsed.data.revision)},{$set:{state:next},$inc:{revision:1}});
    return result.matchedCount ? json({ok:true}) : fail('Review changed. Refresh to see its status.',409);
  }
  if (user.role !== 'customer' || !user.emailVerified) return fail('Use a verified customer account.',403);
  const change = request.method === 'PATCH' ? edit.safeParse(body.data) : null;
  const parsed = change ?? submission.safeParse(body.data);
  if (!parsed.success) return invalid();
  const rate = await checkLimits(deps.limiter,[{rule:{name:'review',limit:12,windowMs:60000},value:user.id}],Date.now());
  if (!rate.allowed) return fail('Please wait a minute before trying again.',429);
  const {productId,stars,comment,photo} = parsed.data;
  const order = await Order.findOne(delivered(user.id,productId)).select('items.productId items.name').lean();
  const item = order?.items.find(line => String(line.productId) === productId);
  if (!item) return fail('You can review this gift after delivery to your account.',403);
  const image = photo ? await thumbnail(photo).catch(() => null) : undefined;
  if (image === null) return invalid();
  if (change?.success) {
    const result = await collection().updateOne(
      {_id:keyFor(user.id,productId),revision:unchanged(change.data.revision)},
      {$set:{stars,comment,state:'pending',created:new Date(),...(image ? {photo:image} : {})},
       $inc:{revision:1},...(!image && change.data.removePhoto ? {$unset:{photo:'' as const}} : {})});
    return result.matchedCount ? json({ok:true}) : fail('Review changed. Reload before editing again.',409);
  }
  try {
    await collection().insertOne({_id:keyFor(user.id,productId),name:item.name,productId,stars,comment,
      ...(image ? {photo:image} : {}),created:new Date(),state:'pending'});
  } catch (err) {
    if ((err as {code?:number}).code === 11000) return fail('You already submitted a review for this gift.',409);
    throw err;
  }
  return json({ok:true},201);
}

export async function respond(work: () => Promise<Response>) {
  try { return await work(); } catch { return fail('Reviews are temporarily unavailable. Please try again.',503); }
}
