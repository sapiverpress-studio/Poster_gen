import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRemoteStore} from '../../site/lib/github-remote-store.mjs';
import {createEtsySession} from '../../site/lib/etsy-session.mjs';
import {etsySetup} from '../../site/lib/etsy-oauth.mjs';

const repo='sapiverpress-studio/Poster_gen';
const origin='https://sapiver-poster-gen-auth.netlify.app';
const shop=50893070;
const approved = new Map([
 [
  4639960105,
  "Hen & Bea Post a Letter - Print Ready Pack"
 ],
 [
  4638433843,
  "Hen & Bea’s Kitchen Band - Print Ready Pack (Digital Download)"
 ],
 [
  4637668198,
  "Hen & Bea’s Pond Dipping Adventure - Print Ready Pack"
 ],
 [
  4636854750,
  "Hen & Bea Sounds Side by Side Printable SATPIN Phonics PDF - Print Ready Pack"
 ],
 [
  4636854573,
  "Hen & Bea First Sounds Printable SATPIN Phonics PDF - Print Ready Pack"
 ],
 [
  4636853809,
  "Hen & Bea One More Letter Printable SATPIN Phonics PDF - Print Ready Pack"
 ],
 [
  4636852344,
  "Hen & Bea SATPIN Word Explorers Printable Phonics PDF - Print Ready Pack"
 ],
 [
  4636765832,
  "Hen & Bea Catch the Bus - Print Ready Pack"
 ],
 [
  4635059255,
  "Hen and Bea's Allotment Day - Print Ready Pack"
 ],
 [
  4634203548,
  "Hen & Bea’s Railway Station Adventure - Print Ready Pack"
 ],
 [
  4633521043,
  "Hen and Bea: Robot Building - Print Ready Pack"
 ],
 [
  4632986610,
  "Hen & Bea Make It Again"
 ],
 [
  4632121550,
  "Hen & Bea’s Winter Library Visit - Siblings Pack"
 ],
 [
  4630635389,
  "Hen & Bea’s Winter Star Hunt - Winter Stargazing Printable Activity Pack"
 ],
 [
  4629646903,
  "Hen & Bea’s Winter Canal Walk Printable Kids Activity Book –"
 ],
 [
  4629591258,
  "Hen & Bea’s Winter Music Parade - Printable Kids Activity Pack"
 ],
 [
  4627729057,
  "Hen & Bea’s Woodland Adventure - Kids Printable Activity Pack."
 ],
 [
  4626688605,
  "Hen & Bea’s Christmas Adventure - Kids Printable Activity Pack."
 ]
]);
const mode='hen_bea_unpublish_18';
const own='/shops/'+shop+'/listings';
const publicActive=own+'/active';
const inactive=new Set(['inactive','edit']);
const absent=new Set(['inactive','edit','expired','draft','sold_out']);
const normalize=value=>String(value??'').normalize('NFKD').replace(/&(?:amp|#0*38);/gi,'&').replace(/&(?:apos|lsquo|rsquo|#0*39|#x27|#0*821[67]);/gi,"'").replace(/&(?:ndash|mdash|#0*821[12]);/gi,'-').toLowerCase().replace(/\s*&\s*/g,' and ').replace(/[^a-z0-9]+/g,' ').trim();
const looksLikePack=s=>/\bhen and bea\b/.test(s)||/\b(?:activity pack|phonics pack|print ready pack|worksheet pack|siblings pack|activity book)\b/.test(s);
const protectedArt=s=>/\b(?:poster|posters|wall art|print trio|art print|art prints|physical print|physical prints|seamless|canvas print|canvas prints)\b/.test(s);
const checkTarget=(entry,id)=>{
 assert.ok(entry?.listing_id===id && entry.shop_id===shop && (entry.listing_type??entry.type)==='download');
 assert.equal(normalize(entry.title),normalize(approved.get(id)));
};
const sameSaleFields=(a,b)=>{
 for(const key of ['title','description','price','listing_type','type','shop_section_id','should_auto_renew','quantity','tags']){
  if(key in a && key in b)assert.deepEqual(a[key],b[key],key);
 }
};
const status=e=>Number.isInteger(e?.etsyStatus)?'etsy-http-'+e.etsyStatus:'verification-failed';
const rejectedRead=e=>[400,404,422].includes(e?.etsyStatus);
const label=(phase,e)=>console.log('ETSY_PACK_CHECK '+phase+' '+status(e));
const inventoryRoutes=[
 {name:'seller-active-25',path:own,state:'active',limit:25},
 {name:'public-active-25',path:publicActive,limit:25},
 {name:'public-active-100',path:publicActive,limit:100}
];
const inventoryQuery=(route,offset)=>route.path+'?'+new URLSearchParams({
 ...(route.state?{state:route.state}:{}),limit:String(route.limit),offset:String(offset)
});
async function snapshot(client,route){
 const rows=new Map();
 let count;
 for(let offset=0;offset<=4000;offset+=route.limit){
  let page;
  try {page=await client.api(inventoryQuery(route,offset));}
  catch(e){label('catalogue-'+route.name+'-offset-'+offset,e);throw e;}
  assert.ok(Array.isArray(page.results)&&Number.isSafeInteger(page.count)&&page.count>=0&&page.count<=4000);
  if(offset===0)count=page.count;
  assert.equal(page.count,count,'Inventory changed while checking');
  for(const row of page.results){
   assert.ok(row.shop_id===shop&&row.state==='active'&&Number.isSafeInteger(row.listing_id)&&!rows.has(row.listing_id));
   rows.set(row.listing_id,row);
  }
  if(rows.size===count)return rows;
  assert.ok(page.results.length===route.limit&&rows.size<count);
 }
 throw Error('inventory-incomplete');
}
async function currentActive(client){
 for(const route of inventoryRoutes){
  try{return {rows:await snapshot(client,route),route};}
  catch(e){if(!rejectedRead(e)||route===inventoryRoutes.at(-1))throw e;}
 }
}
async function readListing(client,id,phase){
 try{return await client.api('/listings/'+id);}
 catch(e){
  label(phase+'-individual-'+id,e);
  if(!rejectedRead(e))throw e;
  try{
   const data=await client.api('/listings/batch?listing_ids='+id);
   assert.ok(data.results?.length===1);
   checkTarget(data.results[0],id);
   return data.results[0];
  }catch(f){label(phase+'-batch-'+id,f);throw f;}
 }
}
async function run(client, log=console.log){
 const {rows:before,route}=await currentActive(client);
 log('ETSY_PACK_CATALOGUE_ROUTE '+route.name);
 const unknown=[...before.values()].filter(x=>!approved.has(x.listing_id)&&looksLikePack(normalize(x.title))&&!protectedArt(normalize(x.title)));
 if(unknown.length){
  for(const x of unknown)log('ETSY_OTHER_PACK_NEEDS_REVIEW '+x.listing_id);
  throw Error('new-possibly-in-scope-listing');
 }
 let pre=[];
 for(const id of approved.keys()){
  const row=before.get(id);
  if(row){checkTarget(row,id);const detail=await readListing(client,id,'preflight');
   checkTarget(detail,id);assert.equal(detail.state,'active');pre.push(detail);
  }else log('ETSY_PACK_NOT_ACTIVE_AT_START '+id);
 }
 assert.ok(before.size-pre.length>0,'Would leave the store empty');
 log('ETSY_PACK_PREFLIGHT '+JSON.stringify({active:before.size,toDeactivate:pre.length,untouched:before.size-pre.length}));
 let completed=[];
 let problem;
 for(const detail of pre){
  const id=detail.listing_id;
  try {
   const exact=await readListing(client,id,'before-change');
   checkTarget(exact,id);
   if(exact.state==='active'){
    const changed=await client.api(own+'/'+id,{method:'PATCH',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:'state=inactive'});
    if(changed){checkTarget(changed,id);assert.ok(inactive.has(changed.state));sameSaleFields(detail,changed);}
   }else assert.ok(absent.has(exact.state));
   const verified=await readListing(client,id,'after-change');
   checkTarget(verified,id); assert.ok(absent.has(verified.state)); sameSaleFields(detail,verified);
   completed.push(id);
   log('ETSY_PACK_INACTIVE_VERIFIED '+id+' '+verified.state);
  } catch(e) {problem={id,reason:status(e)};log('ETSY_PACK_STOPPED '+JSON.stringify(problem)); break;}
 }
 const after=await snapshot(client,route);
 const remaining=[...after.keys()].filter(id=>approved.has(id));
 const untouched=[...before.values()].filter(x=>!approved.has(x.listing_id));
 let missingUntouched=0;
 for(const x of untouched){
  const next=after.get(x.listing_id);
  if(!next){missingUntouched++;continue;}
  sameSaleFields(x,next);
 }
 log('ETSY_PACK_FINAL '+JSON.stringify({previousActive:before.size,nowActive:after.size,confirmed:completed.length,remainingApproved:remaining,untouchedVerified:untouched.length-missingUntouched,missingUntouched,problem:problem??null}));
 assert.ok(!problem&&!remaining.length&&!missingUntouched);
}
async function main(){
 for(const [key,val] of Object.entries({
  GITHUB_REPOSITORY:repo,GITHUB_REF:'refs/heads/main',
  GITHUB_WORKFLOW:'Approved poster publication',GITHUB_EVENT_NAME:'workflow_dispatch',
  GITHUB_ACTOR:'sapiverpress-studio',GITHUB_RUN_ATTEMPT:'1'
 }))assert.equal(process.env[key],val,key);
 assert.ok(Date.now()>=Date.parse('2026-12-19T10:34:00Z')&&Date.now()<Date.parse('2026-12-21T00:00:00Z'),'Authorised deactivation run has expired');
 const ev=JSON.parse(await readFile(process.env.GITHUB_EVENT_PATH,'utf8'));
 assert.equal(ev.repository?.full_name,repo);assert.equal(ev.inputs?.seo_mode,mode);
 const endpoint=new URL(process.env.ACTIONS_ID_TOKEN_REQUEST_URL);
 assert.ok(endpoint.protocol==='https:'&&(endpoint.hostname==='run-actions.githubusercontent.com'||endpoint.hostname.endsWith('.actions.githubusercontent.com')));
 endpoint.searchParams.set('audience',origin+'/poster/github-worker');
 let oidc,expires=0;
 async function rpc(body){
  const tokenRefresh=(body.op==='set'&&(/^refresh\/[0-9]+\/[0-9]+$/.test(body.key)||body.key==='primary'));
  assert.ok(body.op==='bootstrap'||(body.store==='sapiver-etsy-private'&&((body.op==='get'&&body.key==='primary')||tokenRefresh)));
  if(!oidc||Date.now()>=expires){
   const i=await fetch(endpoint,{headers:{Authorization:'Bearer '+process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN},redirect:'error',signal:AbortSignal.timeout(15_000)});
   if(!i.ok)throw Error('worker-identity-unavailable');
   oidc=(await i.json()).value;
   if(typeof oidc!=='string')throw Error('invalid-workflow-identity');
   expires=Date.now()+120000;
  }
  const r=await fetch(origin+'/poster/github-worker',{method:'POST',headers:{Authorization:'Bearer '+oidc,'Content-Type':'application/json'},body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(30000)});
  if(!r.ok)throw Error('seller-worker-unavailable');
  return r.json();
 }
 const boot=await rpc({op:'bootstrap'});
 assert.ok(boot.secret&&boot.origin===origin&&boot.publicationEnabled===true);
 const env=n=>n==='CANVA_CLIENT_SECRET'?boot.secret:n==='CANVA_SITE_ORIGIN'?origin:n==='CANVA_SETUP_PASSWORD'?'worker-unused-password':process.env[n];
 const config=etsySetup(env);
 const privateStore=createRemoteStore('sapiver-etsy-private',rpc);
 const client=createEtsySession({store:privateStore,config,request:(resource,options)=>{
  const u=new URL(resource), method=options.method??'GET';
  if(u.origin==='https://api.etsy.com'&&u.pathname==='/v3/public/oauth/token'&&method==='POST')return fetch(u,options);
  assert.equal(u.origin,'https://openapi.etsy.com');
  const path=u.pathname.replace(/^\/v3\/application/,'');
  if(method==='PATCH'){
   const id=Number(path.slice(own.length+1));
   assert.ok(path===own+'/'+id&&approved.has(id)&&!u.search&&options.body==='state=inactive');
  }else {
   assert.equal(method,'GET');
   const id=Number(path.split('/').pop());
   const offset=Number(u.searchParams.get('offset'));
   const allowedInventory=Number.isInteger(offset)&&offset>=0&&offset<=4000&&inventoryRoutes.some(route=>offset%route.limit===0&&path+u.search===inventoryQuery(route,offset));
   const exactBatchId=Number(u.searchParams.get('listing_ids'));
   const allowedBatch=path==='/listings/batch'&&approved.has(exactBatchId)&&u.search==='?listing_ids='+exactBatchId;
   assert.ok(allowedInventory||allowedBatch||(path==='/listings/'+id&&approved.has(id)&&!u.search));
  }
  return fetch(u,options);
 }});
 const seller=await client.session();
 assert.ok(seller.shop_id===shop&&seller.shop_name==='SapiverPrints');
 await run(client);
}
try{await main();}catch(e){
 console.error('ETSY_PACK_BATCH_NOT_VERIFIED '+status(e));process.exitCode=1;
}
