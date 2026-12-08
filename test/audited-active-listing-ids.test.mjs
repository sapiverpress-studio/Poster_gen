import assert from 'node:assert/strict';
import test from 'node:test';
import {auditedListingIdsResponse} from '../lib/audited-active-listing-ids.mjs';
const clock=1800000000000, req=new Request('https://example.com');
const snapshot={version:1,shopId:50893070,checkedAt:clock-50,activeCountVerified:105,listings:[
 ...Array.from({length:105},(_,i)=>({id:4635000000+i,state:'active',sku:['private'],supplierProductId:'private'})),
 {id:4635999999,state:'draft',title:'private'}]};
const run=(s=snapshot,r=req)=>auditedListingIdsResponse(r,{async get(key){assert.equal(key,'catalogue/audit');return s}},clock);
test('exports exactly 105 audited active IDs and no private fields',async()=>{
 const res=await run(), body=await res.json();
 assert.equal(res.status,200);
 assert.deepEqual(Object.keys(body),['version','shop','shopId','checkedAt','ids']);
 assert.equal(body.ids.length,105);
 assert.ok(!body.ids.includes(4635999999));
});
test('fails closed for stale, future, wrong-shop, duplicate, partial or unaudited snapshots',async()=>{
 for(const changes of [{checkedAt:clock-3600010},{checkedAt:clock+1},{shopId:1},{activeCountVerified:106},
 {activeCountVerified:undefined},{listings:[...snapshot.listings.slice(0,104),snapshot.listings[0]]}]){
  assert.equal((await run({...snapshot,...changes})).status,503);
 }
 assert.equal((await run(snapshot,new Request(req,{method:'POST'}))).status,405);
});
