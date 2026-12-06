import proof from './robot-bundle-repair-proof.json' with {type:'json'};
import {bundleCompanionKeys,bundleCompanionPrefix} from './bundle-companion-inputs.mjs';
import {createHash} from 'node:crypto';

export const robotProof=proof;
const READ={type:'json',consistency:'strong'},BINARY={type:'arrayBuffer',consistency:'strong'};
const sha=b=>createHash('sha256').update(b).digest('hex');
const FLAG='robot-building-4633521043';
export async function matchRobotBundle(store){
 const id=proof.revision, state=await store.get('uploads/'+id+'/state',READ);
 if(state?.phase!=='published'||state.type!=='digital'||state.sourceKind!=='activity-book-bundle'||state.metadata?.kind!==state.sourceKind||state.listingId!==proof.listingId||!Number.isFinite(state.publishedAt)||state.sourceHash!==proof.sourceHash||state.plan?.sourceHash!==proof.sourceHash||state.archiveKey!=='uploads/'+id+'/original.zip'||state.plan?.bundleCompanions||state.approvalHash!==sha(JSON.stringify(state.plan)))return null;
 const productId=state.productId||id;
 if(!/^[A-Za-z0-9_-]{32}$/.test(productId))return null;
 const [claim,product,rev]=await Promise.all([
  store.get('claims/'+id+'/publish',READ),store.get('products/'+productId+'/record',READ),store.get('products/'+productId+'/revisions/'+id,READ)
 ]);
 if(claim?.approvalHash!==state.approvalHash||!Number.isFinite(claim.at)||product?.phase!=='published'||product.currentRevision!==id||product.pendingRevision||product.etsyListingId!==proof.listingId||rev?.id!==id||rev.phase!=='published'||rev.listingId!==proof.listingId)return null;
 return state;
}
export async function storeRobotChunk({store,age,index,data,chunkBytes}){
 const m=proof.members.find(x=>x.age===age),i=Number(index);
 if(!m||!Number.isInteger(i)||i<0||i>=Math.ceil(m.bytes/chunkBytes)||data.byteLength!==Math.min(chunkBytes,m.bytes-i*chunkBytes))throw Error('Invalid Robot Building source chunk');
 const key=bundleCompanionPrefix(proof.revision,age)+i;
 const saved=await store.set(key,data,{onlyIfNew:true});
 if(saved?.modified!==true){
  const old=await store.get(key,BINARY);
  if(old===null||sha(Buffer.from(old))!==sha(Buffer.from(data)))throw Error('Saved chunk differs; do not overwrite it');
 }
}
export async function requestRobotRepair({store,approval,chunkBytes,clock=Date.now}){
 if(approval!=='yes')throw Error('Confirm public online use for these three editions');
 const state=await matchRobotBundle(store);
 if(!state)throw Error('The original Robot Building bundle no longer matches');
 const id=proof.revision,keys=new Set();
 for await(const page of store.list({prefix:'uploads/'+id+'/bundle-companions/',paginate:true}))for(const b of page.blobs)keys.add(b.key);
 if(proof.members.flatMap(m=>bundleCompanionKeys(m,id,chunkBytes)).some(key=>!keys.has(key)))throw Error('Upload all three exact originals first');
 const key='companion-requests/'+id,request={revision:id,approvalHash:state.approvalHash,sourceHash:proof.sourceHash,requestedAt:clock(),repair:FLAG,publicRepairApproved:true};
 await store.setJSON(key,request,{onlyIfNew:true});
 const saved=await store.get(key,READ);
 if(saved?.revision!==id||saved.approvalHash!==request.approvalHash||saved.sourceHash!==request.sourceHash||saved.repair!==FLAG||saved.publicRepairApproved!==true||!Number.isFinite(saved.requestedAt))throw Error('An incompatible companion request already exists');
 return {phase:'queued',listingId:proof.listingId};
}
