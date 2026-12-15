// Owner-authorized single replacement on the existing Etsy listing.
// Only use the existing signed publication worker. Never log seller credentials.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createRemoteStore} from '../../site/lib/github-remote-store.mjs';
import {createEtsySession} from '../../site/lib/etsy-session.mjs';
import {etsySetup} from '../../site/lib/etsy-oauth.mjs';
const origin='https://sapiver-poster-gen-auth.netlify.app';
const listingId=4636854573, expectedShop=50893070, oldId=1544013663577;
const oldName='01_First_Sounds_Updated_A4.pdf', newName='01_First_Sounds_Illustrated_A4.pdf';
const sha='8aac1f43bbf1048702de8469f76ff9b353242a0e3fa8593a4486466b9a50eb2c', size=16879367;
const baseKey='uploads/8aac1f43bbf1048702de8469f76ff9b35/';
const receiptKey=baseKey+'state';
const deadline=Date.parse('2026-12-15T18:10:00Z');
assert.equal(process.env.GITHUB_REPOSITORY,'sapiverpress-studio/Poster_gen');
assert.equal(process.env.GITHUB_REF,'refs/heads/main');
assert.equal(process.env.GITHUB_WORKFLOW,'Approved poster publication');
assert.equal(process.env.GITHUB_EVENT_NAME,'workflow_dispatch');
if(Date.now()>=deadline){console.log('FIRST_SOUNDS_ETSY_EXPIRED');process.exit(0);}
async function rpc(body){
 const u=new URL(process.env.ACTIONS_ID_TOKEN_REQUEST_URL);
 assert.ok(u.protocol==='https:'&&(u.hostname==='run-actions.githubusercontent.com'||u.hostname.endsWith('.actions.githubusercontent.com')));
 u.searchParams.set('audience',origin+'/poster/github-worker');
 const ir=await fetch(u,{headers:{Authorization:'Bearer '+process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN},redirect:'error',signal:AbortSignal.timeout(15000)});
 if(!ir.ok)throw Error('identity-'+ir.status);
 const res=await fetch(origin+'/poster/github-worker',{method:'POST',redirect:'error',signal:AbortSignal.timeout(55000),headers:{Authorization:'Bearer '+(await ir.json()).value,'Content-Type':'application/json'},body:JSON.stringify(body)});
 if(!res.ok)throw Error('bridge-'+res.status);
 return res.json();
}
let stage='get-approved-file';
try{
 const uploads=createRemoteStore('sapiver-poster-uploads',rpc);
 const previous=await uploads.get(receiptKey,{type:'json'});
 if(previous?.phase==='complete'){assert.equal(previous.listingId,listingId);assert.equal(previous.sha,sha);console.log('FIRST_SOUNDS_ETSY_ALREADY_VERIFIED '+previous.file);process.exit(0);}
 const pdf=Buffer.concat(await Promise.all([0,1,2,3].map(async i=>Buffer.from(await uploads.get(baseKey+'delivery/'+i,{type:'arrayBuffer'})))));
 assert.ok(pdf&&pdf.byteLength===size&&createHash('sha256').update(new Uint8Array(pdf)).digest('hex')===sha);
 stage='seller-authenticated-worker';
 const boot=await rpc({op:'bootstrap'});
 assert.ok(boot.secret&&boot.origin===origin&&boot.publicationEnabled===true);
 const env=n=>n==='CANVA_CLIENT_SECRET'?boot.secret:n==='CANVA_SITE_ORIGIN'?origin:n==='CANVA_SETUP_PASSWORD'?'worker-unused-password':process.env[n];
 const client=createEtsySession({store:createRemoteStore('sapiver-etsy-private',rpc),config:etsySetup(env)});
 const seller=await client.session();
 assert.ok(seller.shop_name==='SapiverPrints'&&seller.shop_id===expectedShop);
 stage='inspect-exact-active-listing';
 const filePath='/shops/'+expectedShop+'/listings/'+listingId+'/files';
 const details=()=>client.api('/listings/'+listingId);
 const images=async()=>(await client.api('/listings/'+listingId+'/images')).results.map(a=>[a.listing_image_id,a.rank,a.alt_text]).sort((a,b)=>a[1]-b[1]);
 const files=async()=>{const x=await client.api(filePath);assert.ok(Array.isArray(x?.results)&&x.count===x.results.length);return x.results;};
 const before=await details(), gallery=await images();
 assert.ok(before.listing_id===listingId&&before.shop_id===expectedShop&&before.state==='active'&&before.listing_type==='download'&&/First Sounds/i.test(before.title)&&before.price.currency_code==='GBP'&&before.price.amount/before.price.divisor===2.49);
 assert.ok(gallery.length>0);
 const isNew=f=>f.filename===newName&&f.size_bytes===size&&f.listing_id===listingId&&Number.isSafeInteger(f.listing_file_id)&&f.listing_file_id!==oldId;
 const isOld=f=>f.filename===oldName&&f.size_bytes===8135309&&f.listing_id===listingId&&f.listing_file_id===oldId;
 const usable=a=>a.length>=1&&a.length<=2&&a.every(f=>isNew(f)||isOld(f))&&a.filter(isNew).length<=1&&a.filter(isOld).length<=1;
 const current=await files();assert.ok(usable(current));
 let newFile=current.find(isNew);
 if(!newFile){
  stage='append-corrected-before-removing-old';
  assert.ok(current.length===1&&current.every(isOld));
  const body=new FormData();
  body.set('file',new Blob([pdf],{type:'application/pdf'}),newName);
  body.set('name',newName);body.set('rank','1');
  const uploaded=await client.api(filePath,{method:'POST',body});
  assert.ok(isNew(uploaded));
  newFile=uploaded;
 }
 stage='remove-only-original-after-readback';
 const listed=await files();
 assert.ok(usable(listed)&&listed.some(x=>isNew(x)&&x.listing_file_id===newFile.listing_file_id));
 if(listed.some(isOld))await client.api(filePath+'/'+oldId,{method:'DELETE'});
 stage='verify-updated-file-with-listing-still-active';
 const latest=await files(), after=await details();
 assert.ok(latest.length===1&&latest.every(x=>isNew(x)&&x.listing_file_id===newFile.listing_file_id));
 for(const k of ['listing_id','shop_id','state','listing_type','title','description','tags','shop_section_id','taxonomy_id','price','shipping_profile_id','readiness_state_id','return_policy_id','has_variations'])assert.deepEqual(after[k],before[k]);
 assert.deepEqual(await images(),gallery);
 await uploads.setJSON(receiptKey,{phase:'complete',listingId,sha,file:newFile.listing_file_id,verifiedAt:Date.now()},{onlyIfNew:true});
 console.log('ETSY_FIRST_SOUNDS_UPDATED '+listingId+' '+newFile.listing_file_id+' '+size);
}catch(e){
 const hint=Number.isInteger(e?.etsyStatus)?'etsy-http-'+e.etsyStatus:/^(?:bridge|identity)-\d{3}$/.test(e?.message??'')?e.message:'verification-stopped';
 console.error('ETSY_FIRST_SOUNDS_HOLD '+stage+' '+hint);
 process.exitCode=1;
}
