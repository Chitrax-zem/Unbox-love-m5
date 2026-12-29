import { it } from 'node:test';
import assert from 'node:assert/strict';
import { matchesInventory, stockPlan, planCSV } from '../../src/lib/admin/stock-plan';
import { MAX_STOCK } from '../../src/lib/catalogue/constants';

const gift = {id:'a',sku:'A01',name:'Gift',status:'published',pricePaise:1050};
const row = {id:'a',stock:0,watching:0};

it('omits unavailable snapshots, healthy stock and unpublished products',()=>{
  assert.deepEqual(stockPlan([gift],[]),[]);
  assert.deepEqual(stockPlan([gift],[{...row,stock:4,watching:20}]),[]);
  for (const status of ['draft','archived']) assert.deepEqual(stockPlan([{...gift,status}],[row]),[]);
});

it('prioritizes sold out gifts then watcher count, within stock limits',()=>{
  const products = ['a','b','c'].map(id=>({...gift,id}));
  const plan = stockPlan(products,[{...row,stock:3},{id:'b',stock:3,watching:MAX_STOCK+10},{...row,id:'c'}]);
  assert.deepEqual(plan.map(p=>[p.id,p.add]),[['c',4],['b',MAX_STOCK-3],['a',1]]);
});

it('quotes product names and neutralizes spreadsheet formulas',()=>{
  const csv = planCSV(stockPlan([{...gift,name:' =X("a",1)'}],[row]));
  assert.ok(csv.includes(`"' =X(""a"",1)"`));
  assert.ok(csv.endsWith(',0,0,4,10.50\r\n'));
});

it('blocks an export if any reviewed product changed, disappeared or was replaced', () => {
  const item = { ...gift, stock: 2 };
  const latest = { ...item, watching: 1 };
  assert.ok(matchesInventory([item], [latest]));
  assert.equal(matchesInventory([item], []), false);
  for (const patch of [{ id: 'b' }, { stock: 1 }, { name: 'Renamed' }, { sku: 'NEW' }, { pricePaise: 999 },
    { status: 'archived' }, { status: 'draft' }, { watching: -1 }]) {
    assert.equal(matchesInventory([item], [{ ...latest, ...patch }]), false);
  }
  assert.equal(matchesInventory([item, { ...item, id: 'b' }], [latest, latest]), false);
  const more = { ...latest, watching: 9 };
  assert.ok(matchesInventory([item], [more]));
  assert.notEqual(planCSV(stockPlan([item], [latest])), planCSV(stockPlan([item], [more])));
});
