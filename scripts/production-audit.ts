import mongoose from 'mongoose';
import {audit,checkTarget,expected,validatePlan} from './production-plan';
async function main(){
  validatePlan();
  const args=process.argv.slice(2);
  if(!args.length){
    console.log('Offline blueprint only. No database contacted.');
    for(const item of expected)console.log(item.collection,item.indexes.length);
    return;
  }
  if(args.length!==1||args[0]!=='--read-only')throw Error();
  const uri=process.env.PRODUCTION_AUDIT_URI ?? '';
  checkTarget(uri);
  const client=new mongoose.mongo.MongoClient(uri,{serverSelectionTimeoutMS:8000,socketTimeoutMS:10000});
  try {
    const db=client.db('unbox_love');
    const rows=await audit(async name=>{
      try{return await db.collection(name).listIndexes().toArray();}
      catch(e){if(e instanceof mongoose.mongo.MongoServerError && e.code===26)return [];throw e;}
    });
    console.table(rows);
    if(rows.some(row=>row.status!=='present'))process.exitCode=2;
  } finally {await client.close();}
}
main().catch(()=>{console.error('Audit incomplete. Check target, access and connectivity privately.');process.exitCode=1;});
