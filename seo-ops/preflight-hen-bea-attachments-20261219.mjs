/** Scoped, GET-only existing Etsy attachment check. No credentials are printed or exported.
 * Intended location: Poster_gen/seo-ops/preflight-hen-bea-attachments.mjs.
 * Use with the existing authorized Approved poster publication workflow only.
 */
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRemoteStore} from '../../site/lib/github-remote-store.mjs';
import {createEtsySession} from '../../site/lib/etsy-session.mjs';
import {etsySetup} from '../../site/lib/etsy-oauth.mjs';

const repo='sapiverpress-studio/Poster_gen';
const origin='https://sapiver-poster-gen-auth.netlify.app';
const shop=50893070;
const approved = new Map([
 [4632121550,/winter library/i],[4632986610,/make it again/i],
 [4629646903,/winter canal/i],[4630635389,/winter star hunt/i],
 [4629591258,/winter music parade/i],[4627729057,/woodland adventure/i],
 [4626688605,/christmas adventure/i]
]);
for (const [key,val] of Object.entries({
 GITHUB_REPOSITORY:repo,GITHUB_REF:'refs/heads/main',
 GITHUB_WORKFLOW:'Approved poster publication'
})) assert.equal(process.env[key],val,key);
assert.equal(process.env.ETSY_ATTACHMENT_PREFLIGHT,'v1');
const ev=JSON.parse(await readFile(process.env.GITHUB_EVENT_PATH,'utf8'));
const event=process.env.GITHUB_EVENT_NAME;
if(event==='workflow_dispatch'){assert.equal(ev.inputs?.seo_mode,'hen_bea_attachments_readonly');}
else {
 assert.equal(event,'schedule');
 assert.equal(ev.schedule,'24 9 19 12 *');
 assert.ok(Date.now()>=Date.parse('2026-12-19T09:24:00Z')&&Date.now()<Date.parse('2026-12-19T10:10:00Z'),'Scoped Etsy check is outside its one-time window');
}

assert.equal(ev.repository?.full_name,repo);
const endpoint=new URL(process.env.ACTIONS_ID_TOKEN_REQUEST_URL);
assert.ok(endpoint.protocol==='https:'&&(endpoint.hostname==='run-actions.githubusercontent.com'||endpoint.hostname.endsWith('.actions.githubusercontent.com')));
endpoint.searchParams.set('audience',origin+'/poster/github-worker');
let oidc,expires=0;
async function rpc(body){
  // No remote-store set/list/delete of any kind. OAuth state must already be usable.
  assert.ok(body.op==='bootstrap'||(body.op==='get'&&body.store==='sapiver-etsy-private'&&body.key==='primary'));
  if(!oidc||Date.now()>=expires){
    const i=await fetch(endpoint,{headers:{Authorization:'Bearer '+process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN},redirect:'error',signal:AbortSignal.timeout(15_000)});
    if(!i.ok)throw Error('oidc-'+i.status);
    oidc=(await i.json()).value;
    if(typeof oidc!=='string') throw Error('invalid-workflow-identity');
    expires=Date.now()+120_000;
  }
  const r=await fetch(origin+'/poster/github-worker',{method:'POST',headers:{Authorization:'Bearer '+oidc,'Content-Type':'application/json'},body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(45_000)});
  if(!r.ok)throw Error('worker-'+r.status);
  return r.json();
}
const boot=await rpc({op:'bootstrap'});
assert.ok(boot.secret&&boot.origin===origin&&boot.publicationEnabled===true);
const env=n=>n==='CANVA_CLIENT_SECRET'?boot.secret:n==='CANVA_SITE_ORIGIN'?origin:n==='CANVA_SETUP_PASSWORD'?'worker-unused-password':process.env[n];
const config=etsySetup(env);
const privateStore=createRemoteStore('sapiver-etsy-private',rpc);
const client=createEtsySession({
  store:{
    getWithMetadata:privateStore.getWithMetadata,
    setJSON:()=>{throw Error('seller-session-expired-No-refresh-permitted');},
    set:()=>{throw Error('seller-state-write-denied');}
  },
  config,
  request:(resource,options)=>{
    assert.equal(options.method??'GET','GET');
    const u=new URL(resource);
    assert.equal(u.origin,'https://openapi.etsy.com');
    const n=/^\/v3\/application\/(?:listings\/(\d+)|shops\/50893070\/listings\/(\d+)\/files)$/.exec(u.pathname);
    assert.ok(n && approved.has(Number(n[1]??n[2])));
    return fetch(u,options);
  }
});
try{
 const seller=await client.session();
 assert.equal(seller.shop_id,shop);
 assert.equal(seller.shop_name,'SapiverPrints');
}catch(e){
 console.error('HEN_BEA_ETSY_PREFLIGHT_BLOCKED '+(e?.message==='seller-session-expired-No-refresh-permitted'?'existing-owner-session-expired':'seller-connection-not-verified'));
 process.exit(1);
}
let failed=0;
for(const [id,pattern] of approved){
 try{
  const detail=await client.api('/listings/'+id);
  assert.ok(detail.listing_id===id&&detail.shop_id===shop&&detail.state==='active'&&(detail.listing_type??detail.type)==='download'&&pattern.test(detail.title));
  const a=await client.api('/shops/'+shop+'/listings/'+id+'/files');
  assert.ok(Array.isArray(a?.results)&&a.count===a.results.length&&a.results.length>=1&&a.results.length<=5);
  const attachments=a.results.map(f=>{
    assert.ok(f.listing_id===id&&Number.isSafeInteger(f.listing_file_id)&&Number.isSafeInteger(f.size_bytes)&&f.size_bytes>0);
    assert.ok(typeof f.filename==='string'&&f.filename.length<=180&&/^[A-Za-z0-9 _.,&()+–-]+\.(pdf|zip)$/i.test(f.filename));
    return {id:f.listing_file_id,name:f.filename,bytes:f.size_bytes,rank:Number.isSafeInteger(f.rank)?f.rank:null};
  });
  assert.equal(new Set(attachments.map(f=>f.id)).size,attachments.length);
  console.log('HEN_BEA_ETSY_GET_ONLY '+JSON.stringify({listingId:id,shopId:shop,attachments}));
 }catch(e){
  failed++;
  console.error('HEN_BEA_ETSY_PREFLIGHT_HOLD '+id+' '+(Number.isInteger(e?.etsyStatus)?'etsy-http-'+e.etsyStatus:'metadata-unverified'));
 }
}
if(failed)process.exitCode=1;
