import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {matchRobotBundle,requestRobotRepair,storeRobotChunk,robotProof} from '../lib/robot-bundle-repair.mjs';
import {bundleCompanionKeys} from '../lib/bundle-companion-inputs.mjs';
const {revision:id,listingId,sourceHash,members}=robotProof, at=1796556000000, CHUNK=2_000_000;
const plan={sourceHash},approvalHash=createHash('sha256').update(JSON.stringify(plan)).digest('hex'), state={
 phase:'published',type:'digital',sourceKind:'activity-book-bundle',metadata:{kind:'activity-book-bundle'},productId:id,
 listingId,publishedAt:at+1,sourceHash,plan,approvalHash,archiveKey:'uploads/'+id+'/original.zip'
};
function fixture(){
 const objects=new Map([['uploads/'+id+'/state',state],['claims/'+id+'/publish',{approvalHash,at}],['products/'+id+'/record',{phase:'published',currentRevision:id,etsyListingId:listingId}],['products/'+id+'/revisions/'+id,{id,phase:'published',listingId}]]);
 const store={async get(k){return objects.get(k)??null;},async set(k,v,o){if(o?.onlyIfNew&&objects.has(k))return {modified:false};objects.set(k,v);return {modified:true};},async setJSON(k,v,o){return this.set(k,v,o);},async *list({prefix}){yield {blobs:[...objects.keys()].filter(k=>k.startsWith(prefix)).map(key=>({key}))};}};
 return {store,objects};
}
test('Robot repair takes only the matching existing approved bundle and fresh web approval',async()=>{
 const {store,objects}=fixture();
 assert.ok(await matchRobotBundle(store));
 await assert.rejects(requestRobotRepair({store,approval:'no',chunkBytes:CHUNK}),/Confirm public/);
 await assert.rejects(requestRobotRepair({store,approval:'yes',chunkBytes:CHUNK}),/all three exact/);
 for(const member of members)for(const key of bundleCompanionKeys(member,id,CHUNK))objects.set(key,Buffer.alloc(0));
 const origin=[...objects.entries()];
 assert.deepEqual(await requestRobotRepair({store,approval:'yes',chunkBytes:CHUNK,clock:()=>at+2}),{phase:'queued',listingId});
 assert.deepEqual(await requestRobotRepair({store,approval:'yes',chunkBytes:CHUNK,clock:()=>at+3}),{phase:'queued',listingId});
 assert.equal(objects.size,origin.length+1);
 for(const [key,value] of origin)assert.strictEqual(objects.get(key),value);
 assert.equal(objects.get('companion-requests/'+id).requestedAt,at+2);
});
test('wrong Etsy mapping, revision, archive and chunk modifications are refused',async()=>{
 const {store,objects}=fixture();
 for(const wrong of [{...state,listingId:42},{...state,sourceHash:'f'.repeat(64)},{...state,phase:'ready_for_approval'}]){
  objects.set('uploads/'+id+'/state',wrong);
  assert.equal(await matchRobotBundle(store),null);
 }
 objects.set('uploads/'+id+'/state',state);
 const input=Buffer.alloc(CHUNK,1);
 await storeRobotChunk({store,age:'4-5',index:0,data:input,chunkBytes:CHUNK});
 await storeRobotChunk({store,age:'4-5',index:0,data:input,chunkBytes:CHUNK});
 await assert.rejects(storeRobotChunk({store,age:'4-5',index:0,data:Buffer.alloc(CHUNK,9),chunkBytes:CHUNK}),/differs/);
 await assert.rejects(storeRobotChunk({store,age:'7-8',index:0,data:input,chunkBytes:CHUNK}),/Invalid/);
});
