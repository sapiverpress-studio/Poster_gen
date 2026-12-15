import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {createRemoteStore} from '../../site/lib/github-remote-store.mjs';
import {createEtsySession} from '../../site/lib/etsy-session.mjs';
import {etsySetup} from '../../site/lib/etsy-oauth.mjs';
const origin='https://sapiver-poster-gen-auth.netlify.app';
const opts='uploads/9e573ce2a1774128a538cad68185e741/state';
const shopId=50893070;
const approved=new Set([4636854573,4636854750,4636853809,4636852344,4635059255,4636765832,4637668198,4626688605,4627729057,4630635389,4629591258]);
assert.equal(process.env.GITHUB_REPOSITORY,'sapiverpress-studio/Poster_gen');
assert.equal(process.env.GITHUB_REF,'refs/heads/main');
assert.equal(process.env.GITHUB_WORKFLOW,'Approved poster publication');
assert.equal(process.env.GITHUB_EVENT_NAME,'workflow_dispatch');
const releaseDeadline=Date.parse('2026-12-17T12:00:00Z');
if(Date.now()>=releaseDeadline)throw new Error('HEN_BEA_PACK_REPAIR_EXPIRED: The approved Hen & Bea batch expired. No listing files were changed.');
const ep=new URL(process.env.ACTIONS_ID_TOKEN_REQUEST_URL);
assert.ok(ep.protocol==='https:'&&(ep.hostname==='run-actions.githubusercontent.com'||ep.hostname.endsWith('.actions.githubusercontent.com')));
ep.searchParams.set('audience',origin+'/poster/github-worker');
let auth, expires=0;
async function rpc(body){
 if(!auth||Date.now()>expires){
  const id=await fetch(ep,{headers:{Authorization:'Bearer '+process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN},redirect:'error',signal:AbortSignal.timeout(15000)});
  if(!id.ok)throw Error('identity-'+id.status);
  auth=(await id.json()).value;expires=Date.now()+120000;
 }
 const r=await fetch(origin+'/poster/github-worker',{method:'POST',headers:{Authorization:'Bearer '+auth,'Content-Type':'application/json'},body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(55000)});
 if(!r.ok)throw Error('bridge-'+r.status);return r.json();
}
const files=createRemoteStore('sapiver-poster-uploads',rpc);
const info=await files.get(opts,{type:'json'});
assert.ok(info?.release==='hen-bea-qa-release-v1'&&Array.isArray(info.files)&&info.files.length===19);
const sorted=new Map();
for(const m of info.files){
 assert.ok(approved.has(m.listing)&&m.canAppend===true&&m.expectFiles>=1&&m.expectFiles<=4&&m.rank>=1&&m.rank<=m.expectFiles);
 assert.match(m.sha,/^[0-9a-f]{64}$/);assert.equal(m.label,m.sha.slice(0,32));
 assert.ok(Number.isSafeInteger(m.size)&&m.size>100&&m.size<=20_000_000&&m.pieces>=1&&m.pieces<=5&&['pdf','zip'].includes(m.kind));
 for(const name of [m.oldName,m.newName])assert.match(name,/^[a-z0-9_-][a-z0-9 ._-]+\.(pdf|zip)$/i);
 assert.notEqual(m.oldName,m.newName);
 if(!sorted.has(m.listing))sorted.set(m.listing,[]);
 const batch=sorted.get(m.listing);assert.ok(!batch.some(x=>x.rank===m.rank||x.newName===m.newName));batch.push(m);
}
assert.equal(sorted.size,11,'Unexpected number of approved listings; no Etsy changes made');
const boot=await rpc({op:'bootstrap'});
assert.ok(boot.secret&&boot.origin===origin&&boot.publicationEnabled===true);
const env=n=>n==='CANVA_CLIENT_SECRET'?boot.secret:n==='CANVA_SITE_ORIGIN'?origin:n==='CANVA_SETUP_PASSWORD'?'worker-unused-password':process.env[n];
const client=createEtsySession({store:createRemoteStore('sapiver-etsy-private',rpc),config:etsySetup(env)});
const seller=await client.session();
assert.ok(seller.shop_id===shopId&&seller.shop_name==='SapiverPrints');
let complete=0, held=0;
for(const [listing,batch] of sorted){
 let phase='read-current-active-listing';
 try{
  const details=()=>client.api('/listings/'+listing);
  const imageIds=async()=>(await client.api('/listings/'+listing+'/images')).results.map(a=>[a.listing_image_id,a.rank,a.alt_text]).sort((a,b)=>a[1]-b[1]);
  const f='/shops/'+shopId+'/listings/'+listing+'/files';
  const list=async()=>{const x=await client.api(f);assert.ok(Array.isArray(x?.results)&&x.count===x.results.length);return x.results;};
  const before=await details(),pics=await imageIds(),original=await list();
  assert.ok(before.listing_id===listing&&before.shop_id===shopId&&before.state==='active'&&before.listing_type==='download'&&before.price.currency_code==='GBP');
  assert.ok(pics.length&&original.length>=batch[0].expectFiles&&original.length<=batch[0].expectFiles+1);
  const isNew=(q,m)=>q.filename===m.newName&&q.listing_id===listing&&q.size_bytes===m.size;
  const isOld=(q,m)=>q.filename===m.oldName&&q.listing_id===listing&&(m.oldSize==null||q.size_bytes===m.oldSize)&&(m.oldId==null||q.listing_file_id===m.oldId);
  const unchanged=original.filter(q=>!batch.some(m=>isOld(q,m)||isNew(q,m))).map(q=>q.listing_file_id).sort();
  assert.equal(unchanged.length,batch[0].expectFiles-batch.length,'Unexpected seller attachment state');
  for(const m of batch){
   const seen=original.filter(q=>isOld(q,m)||isNew(q,m));
   assert.ok(seen.length>0&&seen.length<=2&&seen.filter(q=>isOld(q,m)).length<=1&&seen.filter(q=>isNew(q,m)).length<=1,'Incorrect starting file slot');
  }
  for(const m of batch.sort((a,b)=>a.rank-b.rank)){
   phase='prepare-'+m.id;
   let current=await list(),old=current.find(q=>isOld(q,m)),next=current.find(q=>isNew(q,m));
   if(!next){
    assert.ok(old&&current.length<5);
    const blocks=[];
    for(let i=0;i<m.pieces;i++){
     const b=await files.get('uploads/'+m.label+'/delivery/'+i,{type:'arrayBuffer'});
     assert.ok(b);blocks.push(Buffer.from(b));
    }
    const bytes=Buffer.concat(blocks);
    assert.equal(bytes.length,m.size);assert.equal(createHash('sha256').update(bytes).digest('hex'),m.sha);
    phase='upload-'+m.id;
    const form=new FormData();
    form.set('file',new Blob([bytes],{type:m.kind==='pdf'?'application/pdf':'application/zip'}),m.newName);
    form.set('name',m.newName);form.set('rank',String(m.rank));
    next=await client.api(f,{method:'POST',body:form});
    assert.ok(isNew(next,m)&&next.listing_file_id!==old.listing_file_id);
    await delay(300);
   }
   current=await list();assert.ok(current.some(a=>isNew(a,m)&&a.listing_file_id===next.listing_file_id));
   phase='remove-prior-'+m.id;
   old=current.find(q=>isOld(q,m));
   if(old)await client.api(f+'/'+old.listing_file_id,{method:'DELETE'});
   current=await list();
   assert.ok(!current.some(q=>isOld(q,m))&&current.some(q=>isNew(q,m)&&q.listing_file_id===next.listing_file_id));
   console.log('HEN_BEA_ETSY_FILE_VERIFIED '+listing+' '+m.id+' '+next.listing_file_id+' '+m.size);
  }
  phase='verify-unchanged-listing';
  const updated=await list(),after=await details();
  assert.equal(updated.length,batch[0].expectFiles);
  assert.deepEqual(updated.filter(q=>!batch.some(m=>isNew(q,m))).map(q=>q.listing_file_id).sort(),unchanged);
  for(const k of ['listing_id','shop_id','state','listing_type','title','description','tags','shop_section_id','taxonomy_id','price','shipping_profile_id','readiness_state_id','return_policy_id','has_variations'])assert.deepEqual(after[k],before[k]);
  assert.deepEqual(await imageIds(),pics);
  complete++;
  console.log('HEN_BEA_ETSY_LISTING_VERIFIED '+listing+' '+batch.length);
 }catch(e){held++;console.error('HEN_BEA_ETSY_LISTING_HOLD '+listing+' '+phase+' '+(Number.isInteger(e?.etsyStatus)?'etsy-http-'+e.etsyStatus:/^(bridge|identity)-\d{3}$/.test(e?.message??'')?e.message:'verification-stopped'));}
}
console.log('HEN_BEA_ETSY_RELEASE_RESULTS '+JSON.stringify({complete,held}));
if(held)process.exitCode=1;
