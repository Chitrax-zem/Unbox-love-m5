import mongoose from 'mongoose';
import { z } from 'zod';
import { Product } from '../models/product';
import { requireCsrf, requireOwner, requireUser } from '@/lib/auth/authz';
import type { AuthDeps } from '@/lib/auth/types';
import { readJsonBody } from '@/lib/auth/handlers';
import { checkLimits } from '@/lib/auth/rate-limit';

const id = z.string().regex(/^[a-f0-9]{24}$/);
const command = z.strictObject({ productId:id, watch:z.boolean() });
type List = { _id:string; products:string[] };
const lists = () => mongoose.connection.db!.collection<List>('stockAlerts');
const reply = (body:unknown,status=200) => Response.json(body,{status,headers:{'Cache-Control':'private, no-store'}});
const error = (message:string,status:number) => reply({error:{message}},status);

export async function handleStock(request:Request, provider:()=>Promise<AuthDeps>, owner=false) {
  try {
    const deps = await provider();
    const auth = await (owner ? requireOwner : requireUser)(deps,request);
    if (!auth.ok) return error(auth.message,auth.status);
    if (owner) {
      const ids = (new URL(request.url).searchParams.get('ids') || '').split(',');
      if (!z.array(id).max(100).safeParse(ids).success) return error('Invalid products.',400);
      const items = await Product.find({_id:{$in:ids}}).select('name sku status pricePaise stock stockLog').lean();
      const counts = await lists().aggregate<{_id:string; count:number}>([
        {$match:{products:{$in:ids}}},{$unwind:'$products'},{$match:{products:{$in:ids}}},
        {$group:{_id:'$products',count:{$sum:1}}},
      ]).toArray();
      return reply({items:items.map(p=>({id:String(p._id),name:p.name,sku:p.sku,
        status:p.status,pricePaise:p.pricePaise,stock:p.stock,log:p.stockLog || [],
        watching:counts.find(c=>c._id===String(p._id))?.count || 0}))});
    }
    const user = auth.ctx.user;
    if (user.role !== 'customer') return error('Customer account required.',403);
    const _id = user.id;
    if (request.method === 'GET') {
      const ids = (await lists().findOne({_id}))?.products || [];
      const products = ids.length ? await Product.find({_id:{$in:ids},status:'published'}).select('name slug stock').lean() : [];
      return reply({items:ids.map(productId=>{
        const p = products.find(row=>String(row._id)===productId);
        return p ? {id:productId,name:p.name,slug:p.slug,available:p.stock>0} : {id:productId,unavailable:true};
      })});
    }
    if (requireCsrf(deps,request,auth)) return error('Refresh and try again.',403);
    const body = await readJsonBody(request,1024);
    if (!body.ok) return reply(body.result.body,body.result.status);
    const parsed = command.safeParse(body.data);
    if (!parsed.success) return error('Invalid request.',400);
    const rate = await checkLimits(deps.limiter,[{rule:{name:'stock-alert',limit:30,windowMs:60000},value:_id}],Date.now());
    if (!rate.allowed) return error('Please try again in a minute.',429);
    const {productId,watch} = parsed.data;
    if (!watch) {
      await lists().updateOne({_id},{$pull:{products:productId}});
    } else {
      if (!await Product.exists({_id:productId,status:'published',stock:0})) return error('Availability changed. Refresh this gift.',409);
      await lists().updateOne({_id},{$setOnInsert:{products:[]}},{upsert:true});
      const saved = await lists().updateOne({_id,$or:[{'products.29':{$exists:false}},{products:productId}]},
        {$addToSet:{products:productId}});
      if (!saved.matchedCount) return error('Remove an alert before adding more than 30 gifts.',409);
    }
    return reply({watch});
  } catch { return error('Stock alerts unavailable. Please try again.',503); }
}
