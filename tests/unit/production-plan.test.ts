import assert from 'node:assert/strict';
import {it} from 'node:test';
import {audit,expected,compare,checkTarget} from '../../scripts/production-plan';
import {recoveryStatus} from '../../scripts/recovery-report';
import {PRODUCTION_MONGO_HOST} from '../../src/lib/mongo-host';
it('checks all nine schemas against synthetic metadata',async()=>{
  assert.equal(expected.length,9);
  const rows=await audit(async name=>expected.find(e=>e.collection===name)!.indexes);
  assert.equal(rows.length,27);
  assert.ok(rows.every(row=>row.status==='present'));
});
it('detects missing indexes without creating them',async()=>{
  assert.ok((await audit(async()=>[])).every(row=>row.status==='missing'));
});
it('does not hide metadata failures',async()=>{await assert.rejects(audit(async()=>{throw Error('unavailable');}));});
it('detects ordering, naming, uniqueness, expiry, visibility and filter conflicts',()=>{
  const spec={name:'fixture',key:{a:1,b:1},unique:true};
  for(const change of [{key:{b:1,a:1}},{name:'other'},{unique:false},{hidden:true},{expireAfterSeconds:0},{partialFilterExpression:{a:1}}])
    assert.equal(compare(spec,[{...spec,...change}]),'conflict');
});
it('rejects preview, alternate host, missing credentials and connection overrides before any connection',()=>{
  const base='mongodb+srv://fixture:fixture@'+PRODUCTION_MONGO_HOST+'/unbox_love';
  checkTarget(base);
  for(const bad of ['',base+'_preview',base+'?tls=false',base.replace(PRODUCTION_MONGO_HOST,'example.invalid'),base.replace('fixture:fixture@','')])
    assert.throws(()=>checkTarget(bad));
});
const ok={scanned:2,released:1,alreadyHandled:0,notDue:1,errors:0,deferred:0,truncated:false};
it('distinguishes a complete report from a partial run',()=>{
  assert.equal(recoveryStatus(200,{report:ok}),'complete');
  assert.equal(recoveryStatus(200,{report:{...ok,deferred:1}}),'review');
  for(const change of [{errors:1},{truncated:true}])assert.equal(recoveryStatus(200,{report:{...ok,...change}}),'incomplete');
});
it('rejects failed and malformed reports',()=>{
  assert.equal(recoveryStatus(503,{report:ok}),'failed');
  for(const report of [undefined,{}, {...ok,scanned:-1},{...ok,released:4}])assert.equal(recoveryStatus(200,{report}),'invalid');
});
