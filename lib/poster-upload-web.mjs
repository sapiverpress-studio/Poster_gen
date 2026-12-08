import {robotProof,matchRobotBundle,storeRobotChunk,requestRobotRepair} from './robot-bundle-repair.mjs';
import {normalizeBundleCompanions,bundleCompanionKeys,bundleCompanionPrefix} from './bundle-companion-inputs.mjs';
import {companionRequested,queueCompanionRequest} from './companion-request.mjs';
import {progressSummary} from './product-progress.mjs';
import {handleArtworkFirst} from './etsy-artwork-first-web.mjs';
import {handleCurrentSeo} from './etsy-current-seo-web.mjs';
import {renderOwnerPage} from './owner-page.mjs';
import {productMetadata,PRINT_SECTIONS,ETSY_LISTING_IMAGE_LIMIT} from './product-metadata.mjs';
import {validatedShopSections} from './etsy-section-snapshot.mjs';
import {latestSeoAudit} from './catalogue-seo.mjs';
import {cataloguePage,SEASONS} from './catalogue-page.mjs';
import {folderCatalogue,studioHome} from './catalogue-folders.mjs';
import {approveVisibilityPlan,visibilityKey} from './catalogue-visibility.mjs';
import {approveA3Removal,sizeChangeKey} from './catalogue-sizes.mjs';
import {linkExistingBulkProducts,BULK_ETS_IDS} from './existing-supplier-links.mjs';
import {recordRevision,recordKey,listProducts,newId,validId} from './product-records.mjs';
import {monthlyUploadStatus,reserveMonthlyUpload} from './monthly-upload-limit.mjs';
import {finishStoredPoster,prepareStoredPoster} from './stored-posters.mjs';
import {reviewBody,uploadBody,bulkCollectionBody,dashboardBody,metadataFields,supplierStatusBody,mockupDownloadControls} from './product-web.mjs';
import {randomBytes} from 'node:crypto';
import {unseal,seal,equal,acceptedRequestContext} from './oauth.mjs';
import {etsySetup} from './etsy-oauth.mjs';
import {identityFromFilename,approvedPrintSizes,PRICES,SIZES,FRAMES,TAGS} from './poster-template.mjs';
import {POSTER_PRINT_SIZES} from '../public/poster-print-format.mjs';
import {CHUNK_BYTES,assetKey,hashBytes} from './uploaded-poster.mjs';
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const json=(v,status=200)=>Response.json(v,{status,headers:{'Cache-Control':'no-store'}});
function page(body,csrf,type='physical',section=null){const active=section||(body.startsWith('<h2>Products</h2>')?'products':'upload');const title=active==='home'?'Dashboard':active==='catalogue'?'Shop catalogue':active==='bulk'?'Bulk collection upload':active==='products'?'Upload history':'Prepare your next product';return new Response(renderOwnerPage({title,body,csrf,productType:type,active}),{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; connect-src 'self'; img-src 'self' blob: https://i.etsystatic.com; script-src 'self'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",'X-Content-Type-Options':'nosniff'}});}
export function createPosterUploadHandler({env,uploads,client,request=fetch,clock=()=>Date.now(),dispatchJob,queue}) {
 return async(req,context)=>{
  const u=new URL(req.url),path=u.pathname;
  let cfg,owner;
  try{cfg=etsySetup(env);const cookie=(req.headers.get('cookie')||'').split(';').map(s=>s.trim()).find(s=>s.startsWith('__Host-poster_owner='))?.slice('__Host-poster_owner='.length);owner=unseal(cookie,cfg.secret,'poster-owner');if(!owner.csrf||!Number.isFinite(owner.expiry)||owner.expiry<clock())throw Error('expired');}
  catch{
   if(path.startsWith('/poster/catalog/')||(path.startsWith('/poster/uploads')&&!path.endsWith('/approve')))return json({code:'studio_session_required',error:'Your product-studio session has expired. Reopen the studio, then retry. Saved uploads are retained.'},401);
   return new Response(null,{status:303,headers:{Location:'/poster/workflow','Cache-Control':'no-store'}});
  }
  if(path==='/poster/woodland-six'&&req.method==='GET'){
   const {woodlandSixStatus}=await import('./woodland-six-bulk.mjs'),state=await woodlandSixStatus({uploads});
   return page('<h2>British Woodland Verses — six original posters, two separate trios</h2>'+
    '<p>Export all six original verses and illustrations: Trio 1 Fox, Robin, Hedgehog; Trio 2 Badger, Red Squirrel, Roe Deer (Doe). No artwork is regenerated. Each physical set contains three separate unframed A4 prints. Fox, Robin and Hedgehog already have PrintShrimp supplier products: do not create new supplier records for them.</p>'+
    '<p>The ZIP will contain six verified original 3394 × 4800 PNG files, six independent listing descriptions and two different trio manifests, each with 13 tags. Individual products are A5/A4 only. Export is not Etsy publication.</p>'+
    '<div id="woodland-tools" data-csrf="'+esc(owner.csrf)+'" data-phase="'+esc(state.phase)+'"><button id="woodland-start" type="button">Export six original posters</button> <button id="woodland-download" type="button" hidden>Download verified 14-file ZIP</button><p id="woodland-status" role="status">'+esc(state.phase)+'</p></div>'+
    '<p><a href="https://www.canva.com/d/W9rppYgajQcX030" target="_blank" rel="noopener noreferrer">Check six original designs in Canva</a> · <a href="/poster/bulk">Bulk uploader</a></p>'+
    '<script type="module" src="/woodland-six.mjs"></script>',owner.csrf,'physical');
  }
  if(path==='/poster/woodland-six/status'&&req.method==='GET'){
   const {woodlandSixStatus}=await import('./woodland-six-bulk.mjs');return json(await woodlandSixStatus({uploads}));
  }
  if(path==='/poster/woodland-six/manifest'&&req.method==='GET'){
   const {woodlandSixManifest}=await import('./woodland-six-bulk.mjs');
   try{return json(await woodlandSixManifest({uploads}));}catch{return json({error:'Originals not verified'},409);}
  }
  if(path==='/poster/woodland-six/chunk'&&req.method==='GET'){
   const {woodlandSixChunk}=await import('./woodland-six-bulk.mjs');
   try{return await woodlandSixChunk({uploads,slug:u.searchParams.get('slug'),part:Number(u.searchParams.get('part'))});}catch{return json({error:'Original PNG chunk unavailable'},409);}
  }
  if(path==='/poster/woodland-six/download'&&req.method==='GET')return new Response(null,{status:303,headers:{Location:'/poster/woodland-six','Cache-Control':'no-store'}});
  if((path==='/poster/woodland-six/start'||path==='/poster/woodland-six/finish')&&req.method==='POST'){
   if(!equal(req.headers.get('x-poster-csrf')||'',owner.csrf))return json({error:'Request denied'},403);
   try{
    const {accessToken}=await import('../netlify/functions/canva-print-check.mjs');
    const {woodlandSixStart,woodlandSixFinish}=await import('./woodland-six-bulk.mjs');
    const token=await accessToken({clientId:env('CANVA_CLIENT_ID'),clientSecret:cfg.secret});
    const args={uploads,token,request,clock};
    return json(path.endsWith('/start')?await woodlandSixStart(args):await woodlandSixFinish(args),202);
   }catch(error){return json({error:String(error.message||'Canva six-poster export unavailable').slice(0,190)},409);}
  }
  if(path==='/poster/woodland'&&req.method==='GET'){
   const {woodlandStatus}=await import('./woodland-verse-bulk.mjs');
   const state=await woodlandStatus({uploads});
   return page('<h2>Recover original Woodland Verses</h2>'+
    '<p>Export the original Badger, Red Squirrel and Roe Deer poems and images directly from your copied Canva design, no regeneration. All three listings are A4/A5, with 13 tags including a bedroom wall-art room term. Nothing is published to Etsy until you approve it in the bulk uploader.</p>'+
    '<p>Each full-resolution Canva PNG is verified at 3394 × 4800 pixels. Pixel dimensions do not guarantee the underlying artwork is truly sharp; inspect the export at actual print size before listing.</p>'+
    '<div id="woodland-tools" data-csrf="'+esc(owner.csrf)+'" data-phase="'+esc(state.phase)+'"><button id="woodland-start" type="button">Export originals and package</button> <a id="woodland-download" href="/poster/woodland/download" hidden>Download three-poster ZIP</a><p id="woodland-status" role="status">'+esc(state.phase)+'</p></div>'+
    '<p><a href="https://www.canva.com/d/x2rpetQ2IR2qKx6" target="_blank" rel="noopener noreferrer">View original three-page Canva project</a> · <a href="/poster/bulk">Open existing bulk uploader</a></p>'+
    '<script type="module" src="/woodland-verse.mjs"></script>',owner.csrf,'physical');
  }
  if(path==='/poster/woodland/status'&&req.method==='GET'){
   const {woodlandStatus}=await import('./woodland-verse-bulk.mjs');
   return json(await woodlandStatus({uploads}));
  }
  if(path==='/poster/woodland/download'&&req.method==='GET'){
   const {woodlandDownload}=await import('./woodland-verse-bulk.mjs');
   try{return await woodlandDownload({uploads});}catch{return json({error:'Three original PNGs are not verified yet'},409);}
  }
  if((path==='/poster/woodland/start'||path==='/poster/woodland/finish')&&req.method==='POST'){
   if(!equal(req.headers.get('x-poster-csrf')||'',owner.csrf))return json({error:'Request denied'},403);
   try{
    const {accessToken}=await import('../netlify/functions/canva-print-check.mjs');
    const {woodlandStart,woodlandFinish}=await import('./woodland-verse-bulk.mjs');
    const token=await accessToken({clientId:env('CANVA_CLIENT_ID'),clientSecret:cfg.secret});
    const args={uploads,token,request,clock};
    return json(path.endsWith('/start')?await woodlandStart(args):await woodlandFinish(args),202);
   }catch(error){return json({error:String(error.message||'Canva export unavailable').slice(0,190)},409);}
  }
  async function progress(a){const job=queue&&/^jobs\/[A-Za-z0-9_-]{32}$/.test(a.workerJobKey||'')?await queue.get(a.workerJobKey,{type:'json',consistency:'strong'}):null;const trigger=queue&&job?await queue.get('dispatch/'+a.workerJobKey.slice(5),{type:'json',consistency:'strong'}):null;return progressSummary(a,job,trigger,clock());}
  if(path==='/poster/lead-images'||path.startsWith('/poster/lead-images/')){
   return handleArtworkFirst({req,path,uploads,owner,dispatch,clock,page,esc});
  }
  if(path==='/poster/seo/current'||path.startsWith('/poster/seo/current/'))
   return handleCurrentSeo({req,path,uploads,owner,dispatch,env,request,clock,page,esc});
  if(path==='/poster/seo'&&req.method==='GET')return page('<h2>Audit every Etsy listing</h2><p>Read ALL active SapiverPrints listings using your existing seller connection and compare titles and tags with the proposal JSON. No SKUs, prices, options, images or supplier orders change.</p><p><a href="/poster/seo/current">Open current all-listing visual SEO analysis (physical prints and digital downloads)</a></p><p>The proposed changes for all 20 listings are already loaded in the app. Review the comparison and every artwork warning before confirming. If the catalogue has changed, the audit will stop rather than overlook new listings.</p><button id="seo-audit" type="button">Compare every Etsy listing</button><p id="seo-status" role="status"></p><div id="seo-results"></div><p><strong>Review only:</strong> this screen cannot apply title or tag edits until the seller-authenticated update workflow is separately verified. Use the catalogue page for PrintShrimp delivery checks.</p><p><a href="/poster/catalogue">Open catalogue and PrintShrimp delivery audit</a></p><script type="module" src="/poster-seo.mjs"></script>',owner.csrf,'physical');
  if(path==='/poster/home'&&req.method==='GET'){
   const audit=await uploads.get('catalogue/audit',{type:'json',consistency:'strong'});
   let monthly;try{monthly=await monthlyUploadStatus({uploads,clock});}catch{monthly=null;}
   const storedCount=(await listProducts(uploads)).filter(p=>p.phase==='stored'&&p.storeOnly===true&&!p.etsyListingId).length;
   return page(studioHome({catalogue:audit,monthly,storedCount})+'<p><a href="/poster/lead-images">Review Etsy artwork-first listing images</a></p>',owner.csrf,'physical','home');
  }
  if(path==='/poster/products'&&req.method==='GET')return page(dashboardBody(await listProducts(uploads),Object.fromEntries(u.searchParams)),owner.csrf,'physical','products');
  async function deliveryAuditStatus(){
   const current=await uploads.get('catalogue/audit-status',{type:'json',consistency:'strong'});
   if(current?.phase!=='pending')return current||{phase:'not_checked'};
   const receipt=queue&&/^jobs\/[A-Za-z0-9_-]{32}$/.test(current.jobKey||'')?await queue.get(current.jobKey,{type:'json',consistency:'strong'}):null;
   let phase='pending';
   if(receipt?.phase==='needs_investigation')phase='needs_investigation';
   else if(receipt?.phase==='complete')phase='worker_finished_no_result';
   else if(!receipt||!['queued','running'].includes(receipt.phase)){if(!Number.isFinite(current.checkedAt)||clock()-current.checkedAt>240000)phase='worker_delayed';}
   return {...current,phase};
  }
  async function websiteFolders(){
   const folders=[];
   for await(const p of uploads.list({prefix:'catalogue/website-folders/',paginate:true})){
    for(const b of p.blobs){
     const v=await uploads.get(b.key,{type:'json',consistency:'strong'});
     if(v&&typeof v.title==='string'&&/^[a-z0-9-]{1,48}$/.test(b.key.split('/').at(-1)))folders.push(v.title);
    }
   }
   return folders.sort((a,b)=>a.localeCompare(b,'en'));
  }
  if(path==='/poster/catalogue'&&req.method==='GET'){
   const status=await deliveryAuditStatus();
   const audit=await uploads.get('catalogue/audit',{type:'json',consistency:'strong'});
   const labels={};
   if(audit?.listings)await Promise.all(audit.listings.map(async row=>{const record=await uploads.get('catalogue/labels/'+row.id,{type:'json',consistency:'strong'});labels[row.id]=record?.seasons||[];}));
   const repair=await uploads.get('catalogue/repair-status',{type:'json',consistency:'strong'});
   const section=u.searchParams.get('section')||'',season=u.searchParams.get('season')||'',folder=u.searchParams.get('folder')||'';
   const stored=(await listProducts(uploads)).filter(p=>p.phase==='stored'&&p.storeOnly===true&&!p.etsyListingId);
   const folders=await websiteFolders();
   return page(folderCatalogue({audit,status,labels,section,season,folder,stored,folders,clock}),owner.csrf,'physical','catalogue');
  }
  if(path==='/poster/catalogue/audit'&&req.method==='GET'){
   const status=await deliveryAuditStatus(),audit=status?.phase==='available'?await uploads.get('catalogue/audit',{type:'json',consistency:'strong'}):null;
   const labels={};
   if(audit?.listings)await Promise.all(audit.listings.map(async row=>{const record=await uploads.get('catalogue/labels/'+row.id,{type:'json',consistency:'strong'});labels[row.id]=record?.seasons||[];}));
   const repair=await uploads.get('catalogue/repair-status',{type:'json',consistency:'strong'});
   return page(cataloguePage({audit,status,labels,repair}),owner.csrf,'physical','catalogue');
  }
  if(path==='/poster/catalogue/visibility/status'&&req.method==='GET'){
   const id=u.searchParams.get('id');
   if(!/^[A-Za-z0-9_-]{32}$/.test(id||''))return json({error:'Invalid listing change'},400);
   const result=await uploads.get(visibilityKey(id),{type:'json',consistency:'strong'});
   if(!result)return json({error:'Listing change not found'},404);
   return json({phase:result.phase,verified:result.results?.length||0,total:result.plan?.items?.length||0,attemptingId:result.phase==='needs_investigation'?result.attemptingId:null});
  }
  if(path==='/poster/catalogue/sizes/status'&&req.method==='GET'){
   const id=u.searchParams.get('id');
   if(!/^[A-Za-z0-9_-]{32}$/.test(id||''))return json({error:'Invalid size update'},400);
   const result=await uploads.get(sizeChangeKey(id),{type:'json',consistency:'strong'});
   if(!result)return json({error:'Size update not found'},404);
   return json({phase:result.phase,verified:result.results?.length||0,total:result.plan?.items?.length||0,attemptingId:result.phase==='needs_investigation'?result.attemptingId:null});
  }
  if(path==='/poster/catalogue/status'&&req.method==='GET'){
   const status=await deliveryAuditStatus();
   return json({phase:status.phase,checkedAt:status.checkedAt||null,summary:status.phase==='available'?status.summary:null,...(status.phase==='needs_investigation'&&status.diagnostic?{diagnostic:status.diagnostic}:{})});
  }
  if(path==='/poster/catalogue/repair/status'&&req.method==='GET'){
   const repair=await uploads.get('catalogue/repair-status',{type:'json',consistency:'strong'});
   if(!repair)return json({phase:'not_started'});
   const phase=repair.phase==='pending'&&clock()-repair.createdAt>600000?'worker_delayed':repair.phase;
   return json({phase,listingId:repair.listingId||null,targetProfileId:repair.phase==='complete'?repair.targetProfileId:null});
  }
  async function activeShopSections(){
   const catalog=await uploads.get('template/catalog',{type:'json',consistency:'strong'});
   if(!Number.isSafeInteger(catalog?.shopId)||catalog.shopId<=0)throw Error('Etsy shop catalogue has not been synchronised');
   const stored=await uploads.get('template/sections',{type:'json',consistency:'strong'});
   try{return {sections:validatedShopSections(stored,{shopId:catalog.shopId,clock}),checkedAt:stored.checkedAt};}
   catch{
    // Existing signed-worker audits contain all real Etsy sections, including empty ones.
    const audit=await uploads.get('catalogue/audit',{type:'json',consistency:'strong'});
    return {sections:validatedShopSections(audit,{shopId:catalog.shopId,clock}),checkedAt:audit.checkedAt};
   }
  }
  if(path==='/poster/bulk/sections/streak'&&req.method==='GET'){
   const state=await uploads.get('streak-section/status',{type:'json',consistency:'strong'});
   return json(state||{phase:'not_started',title:'Streak'});
  }
  if(path==='/poster/bulk/sections/trio'&&req.method==='GET'){
   const state=await uploads.get('trio-section/status',{type:'json',consistency:'strong'});
   return json(state||{phase:'not_started',title:'Trio Collection'});
  }
  if(path==='/poster/bulk/sections'&&req.method==='GET'){
   try{return json({phase:'available',...(await activeShopSections())});}
   catch{return json({phase:'needs_refresh',error:'Etsy shop sections need refreshing. Run the catalogue audit, then return here.'},409);}
  }
  if(path==='/poster/bulk/status'&&req.method==='GET'){
   try{const status=await monthlyUploadStatus({uploads,clock});return json({limit:status.limit,used:status.used,remaining:status.remaining,month:status.month});}
   catch{return json({error:'Monthly capacity could not be checked'},503);}
  }
  // Owner-only, read-only check before discarding a stalled browser session.
  // It never deletes product records, reserves listing slots or contacts Etsy.
  if(path==='/poster/bulk/restart-check'&&req.method==='POST'){
   if(!equal(req.headers.get('x-poster-csrf')||'',owner.csrf)||
      !acceptedRequestContext(req.headers.get('origin'),cfg.origin,req.headers.get('sec-fetch-site')))
    return json({error:'Request denied'},403);
   try{
    const raw=await req.text();if(Buffer.byteLength(raw)>2500)throw Error('Invalid restart request');
    const body=JSON.parse(raw),filenames=body.filenames;
    if(!Array.isArray(filenames)||filenames.length<1||filenames.length>6||
       filenames.some(name=>typeof name!=='string'||!/^SP-[A-Z0-9-]{1,18}-[A-F0-9]{8}\.png$/.test(name))||
       new Set(filenames).size!==filenames.length)throw Error('Invalid saved artwork identities');
    const expected=new Set(filenames);
    const products=await listProducts(uploads);
    let matches=products.filter(p=>(p.files||[]).some(f=>expected.has(f.name)));
    // A creation can have written its upload asset before its product record.
    // Check BOTH stores so an orphaned or uncertain creation blocks restart too.
    if(!matches.length){
     let inspected=0;
     for await(const page of uploads.list({prefix:'uploads/',paginate:true})){
      for(const blob of page.blobs){
       if(++inspected>15000)throw Error('Too many saved assets to verify restart safely');
       if(!/^uploads\/[A-Za-z0-9_-]{32}\/state$/.test(blob.key))continue;
       const a=await uploads.get(blob.key,{type:'json',consistency:'strong'});
       if(a&&expected.has(a.filename))matches.push({productId:a.productId||blob.key.split('/')[1],metadata:a.metadata,phase:a.phase});
      }
     }
    }
    return json({safeToRestart:matches.length===0,matchCount:matches.length,
      notice:matches.length?'Matching product records exist. Open Products to review; a fresh upload could duplicate them.':'No matching saved product or upload asset was found. The stalled browser session may be cleared.'});
   }catch(error){return json({safeToRestart:false,error:String(error.message||'Cannot verify restart').slice(0,190)},409);}
  }
  if(path==='/poster/bulk'&&req.method==='GET'){
   let monthly;try{monthly=await monthlyUploadStatus({uploads,clock});}catch{monthly=null;}
   let sectionInfo;
   try{sectionInfo=await activeShopSections();}catch{sectionInfo=null;}
   return page(bulkCollectionBody({monthly,sectionInfo,websiteFolders:await websiteFolders()})+
    '<p><a href="/poster/catalogue/international">Review international Etsy delivery (existing listings)</a></p>',owner.csrf,'physical','bulk');
  }
  async function dispatch(id,action,approvalHash){if(dispatchJob)return dispatchJob(id,action,approvalHash);const token=seal({id,action,approvalHash,expiry:clock()+600000},cfg.secret,'poster-upload-run');context.waitUntil(request(cfg.origin+'/poster/upload-run',{method:'POST',redirect:'error',signal:AbortSignal.timeout(20000),headers:{'Content-Type':'text/plain'},body:token}).then(async r=>{if(r.status!==202)await uploads.setJSON('dispatch/'+id+'/'+action,{phase:'failed'});}).catch(async()=>{await uploads.setJSON('dispatch/'+id+'/'+action,{phase:'uncertain'});}));}
  if(path==='/poster/upload'&&req.method==='GET'){
   const id=u.searchParams.get('id');
   if(id){if(!/^[A-Za-z0-9_-]{32}$/.test(id))return json({error:'Invalid upload'},400);const a=await uploads.get(assetKey(id),{type:'json',consistency:'strong'});if(!a)return json({error:'Upload not found'},404);
    if(a.phase==='stored')return page('<h2>Stored privately: '+esc(a.metadata?.name||a.filename)+'</h2><p>This poster is not listed on Etsy. Its original artwork and details are saved on your website. No monthly listing slot has been consumed.</p><p>Website folder: '+esc(a.metadata?.websiteFolder||a.metadata?.sectionTitle||'Uncategorised')+' · Future Etsy section: '+esc(a.metadata?.sectionTitle||'Not set')+'</p><p><a href="/poster/catalogue">Browse catalogue folders</a></p><button type="button" id="prepare-stored" data-id="'+id+'">Switch ON for first time — prepare Etsy review</button><p id="stored-status" role="status"></p><script type="module" src="/stored-poster.mjs"></script>',owner.csrf,'physical');
    if(a.type==='physical_bundle'&&a.phase==='needs_investigation'){
     const {trioPreparationRetryEligible}=await import('./trio-prepare-recovery.mjs');
     const canRetry=trioPreparationRetryEligible(a)&&!(await uploads.get('claims/'+id+'/trio-preparation-retry-once',{type:'json',consistency:'strong'}));
     const members=(a.memberIds||[]).filter(validId).map((memberId,n)=>'<li><a href="/poster/upload?id='+memberId+'">Individual poster '+(n+1)+'</a></li>').join('');
     const diagnostic=await uploads.get('trio-prepare-audit/'+id,{type:'json',consistency:'strong'});
     const staleDiagnostic=diagnostic?.id===id&&diagnostic.phase==='queued'&&Number.isFinite(diagnostic.queuedAt)&&clock()-diagnostic.queuedAt>=180000;
     const canRediagnose=staleDiagnostic&&!(await uploads.get('claims/'+id+'/trio-audit-redrive-once',{type:'json',consistency:'strong'}));
     const report=diagnostic?.id===id?
      '<h3>Read-only trio diagnostic</h3><p><strong>'+esc(diagnostic.phase==='ready'?'Preparation checks passed':diagnostic.phase==='queued'?'Diagnostic requested':'Preparation blocked')+'</strong></p>'+
      '<p>Stage: '+esc(diagnostic.stage||'pending')+' · Reason: '+esc(diagnostic.reason||'Awaiting worker result')+'</p>'+
      (diagnostic.phase==='queued'?canRediagnose?
       '<p>The previous diagnostic worker has not returned a result. You may run the read-only diagnostic once more without changing the trio.</p><form method="post" action="/poster/uploads/'+id+'/diagnose-trio"><input type="hidden" name="csrf" value="'+esc(owner.csrf)+'"><button type="submit">Retry read-only diagnostic</button></form>':
       '<p>Refresh this page to see the worker result. No merchant products are being created.</p>':''):
      '<h3>Inspect the underlying problem</h3><form method="post" action="/poster/uploads/'+id+'/diagnose-trio"><input type="hidden" name="csrf" value="'+esc(owner.csrf)+'"><button type="submit">Diagnose saved trio (read-only)</button></form><p>This checks the existing Etsy and PrintShrimp references without changing listings, supplier products or retry locks.</p>';
     const form=canRetry?'<form method="post" action="/poster/uploads/'+id+'/retry-trio-prepare"><input type="hidden" name="csrf" value="'+esc(owner.csrf)+'"><button type="submit">Recheck this saved trio (once)</button></form><p>This reuses the same trio and SKU. Preparation checks the existing Etsy and supplier products without creating listings, supplier bundles or orders. If it fails again, manual reconciliation is required.</p>':'<p>The saved trio is locked for manual reconciliation. Do not upload the ZIP again or try the poster correction form.</p>';
     return page('<h2>Optional trio — preparation stopped safely</h2><p>Your three individual colour listings are separate. This screen concerns only the optional three-print collection.</p><p>Existing trio SKU: <strong>'+esc(a.sku||'Not recorded')+'</strong></p><p role="alert">'+esc(a.failureCode||'Preparation could not be verified.')+'</p><h3>Original individual poster records</h3><ul>'+members+'</ul>'+report+form+'<p><a href="/poster/bulk">Return to bulk upload</a></p>',owner.csrf,'physical');
    }
    if(a.phase==='needs_investigation'&&a.failureAction==='prepare'&&!a.listingId){const taxonomy=await uploads.get('template/taxonomy',{type:'json',consistency:'strong'});return page('<p role="alert">'+esc(a.failureCode)+'</p><p>Correct the details below. If the archive itself is invalid, upload a corrected file.</p><form id="product-configure-form" data-upload="'+id+'">'+metadataFields(a.metadata||{},taxonomy?.nodes||[])+'<button>Prepare corrected review</button></form><p id="upload-status"></p><script type="module" src="/poster-upload.mjs"></script>',owner.csrf,a.type);}
    if(a.phase!=='ready_for_approval'){const current=await progress(a);return page('<p>Status: <strong>'+esc(a.phase)+'</strong></p><p id="product-stage" role="status">'+esc(current.label)+'</p><p id="product-progress-note">'+esc(current.note)+'</p><p id="product-progress-time">Elapsed: '+current.elapsedSeconds+' seconds</p><p><a id="worker-run-link" href="'+esc(current.runUrl||'https://github.com/sapiverpress-studio/Poster_gen/actions/workflows/poster-publication.yml')+'" target="_blank" rel="noopener noreferrer">View worker runs</a></p>'+(a.listingId?'<p>Etsy listing ID: '+esc(a.listingId)+'</p>':'')+(a.etsyUrl?'<p><a href="'+esc(a.etsyUrl)+'">View Etsy listing</a></p>':'')+(a.failureCode?'<p role="alert">'+esc(a.failureCode)+'</p>':'')+supplierStatusBody(a)+((a.type==='physical'||a.type==='physical_bundle')&&a.plan?
 mockupDownloadControls(id,a.metadata?.name||a.plan?.identity?.name||'Poster',a.type==='physical_bundle'?'trio':'poster'):'')+
 '<p><a href="/poster/upload?id='+id+'">Refresh status</a> · <a href="/poster/upload">Upload another poster</a></p><p id="upload-status" data-upload="'+id+'" data-phase="'+esc(a.phase)+'"></p><script type="module" src="/poster-upload.mjs"></script><script type="module" src="/mockup-download-ui.mjs"></script>',owner.csrf,a.type);}
    const taxonomy=await uploads.get('template/taxonomy',{type:'json',consistency:'strong'});return page(reviewBody(a,id,owner.csrf,env('POSTER_PUBLICATION_ENABLED')==='true',taxonomy?.nodes||[],env('POSTER_BUNDLE_ACTIVATION_ENABLED')==='true'),owner.csrf,a.type);
   }
   const defaults=await uploads.get('template/settings',{type:'json',consistency:'strong'}),catalog=await uploads.get('template/catalog',{type:'json',consistency:'strong'}),catalogStatus=await uploads.get('template/catalog-status',{type:'json',consistency:'strong'}),taxonomy=await uploads.get('template/taxonomy',{type:'json',consistency:'strong'});let update;if(u.searchParams.has('update')){const id=u.searchParams.get('update');if(!validId(id))return json({error:'Invalid product'},400);update=await uploads.get(recordKey(id),{type:'json',consistency:'strong'});if(!update)return json({error:'Product not found'},404);}
   let monthly;
   try{monthly=await monthlyUploadStatus({uploads,clock});}catch{monthly=null;}
   let sections;try{sections=(await activeShopSections()).sections.map(x=>x.title);}catch{}
   return page(uploadBody({defaults,catalog,catalogStatus,taxonomy:taxonomy?.nodes||[],update,monthly,storedDefault:u.searchParams.get('store')==='1',websiteFolders:await websiteFolders(),verifiedShopSections:sections}),owner.csrf);
  }
  const match=/^\/poster\/uploads\/([A-Za-z0-9_-]{32})(?:\/(chunks|mockups|preview-input)\/(\d+)|\/(finish|approve|configure|retry-trio-prepare|diagnose-trio))?$/.exec(path);
  // Every mutation uses the same HttpOnly owner session and a separate CSRF value.
  if(req.method!=='GET'&&!acceptedRequestContext(req.headers.get('origin'),cfg.origin,req.headers.get('sec-fetch-site')))return json({error:'Request denied'},403);
  const robotPath='/poster/uploads/'+robotProof.revision+'/robot-companion-repair';
  if(path===robotPath||path.startsWith(robotPath+'/')){
   if(req.method==='GET'&&path===robotPath){
    const state=await matchRobotBundle(uploads);
    if(!state)return page('<h2>Robot Building website repair stopped</h2><p>The existing Etsy bundle could not be matched to its exact original editions. Nothing was changed.</p>',owner.csrf,'digital');
    const safe=esc(JSON.stringify(robotProof.members.map(({age,sha256,bytes})=>({age,sha256,bytes}))));
    return page('<h2>Restore the three Robot Building websites</h2><p>Etsy listing #4633521043 and all customer files stay as they are. Use the three original Worksheet Forge ZIPs.</p><form id="robot-companion-repair" data-path="'+esc(robotPath)+'" data-chunk="'+CHUNK_BYTES+'" data-members="'+safe+'"><label>Three original ZIPs <input id="robot-repair-zips" type="file" accept=".zip,application/zip" multiple required></label><p><label><input id="robot-repair-approval" type="checkbox" required> I approve public online use of the artwork, puzzles, answers, text and rendered fonts in the three exact Robot Building editions.</label></p><button>Restore companion pages</button><p id="robot-repair-status" role="status"></p></form><script type="module" src="/robot-companion-repair.mjs"></script>',owner.csrf,'digital');
   }
   if(!equal(req.headers.get('x-poster-csrf')||'',owner.csrf))return json({error:'Request denied'},403);
   if(!await matchRobotBundle(uploads))return json({error:'The original Robot Building bundle no longer matches'},409);
   try{
    const suffix=path.slice(robotPath.length),m=/^\/(4-5|5-6|6-7)\/(0|[1-9]\d?)$/.exec(suffix);
    if(m&&req.method==='PUT'){
     if(Number(req.headers.get('content-length')||0)>CHUNK_BYTES)return json({error:'Invalid chunk'},400);
     await storeRobotChunk({store:uploads,age:m[1],index:m[2],data:await req.arrayBuffer(),chunkBytes:CHUNK_BYTES});
     return json({stored:true});
    }
    if(suffix==='/approve'&&req.method==='POST'){
     if(Number(req.headers.get('content-length')||0)>128)return json({error:'Invalid approval'},400);
     const body=await req.text();if(body.length>128)return json({error:'Invalid approval'},400);
     return json(await requestRobotRepair({store:uploads,approval:new URLSearchParams(body).get('publicCompanionApproved'),chunkBytes:CHUNK_BYTES,clock}),202);
    }
   }catch(error){return json({error:String(error.message||'Companion repair stopped').slice(0,190)},409);}
   return json({error:'Not found'},404);
  }
  // Owner-only shipping audit and explicit migration. Netlify itself has no
  // seller-write credentials; every Etsy GET/PATCH runs in the signed worker.
  // This is separate from posting new collections through the bulk uploader.
  if(path==='/poster/catalogue/international'&&req.method==='GET'){
   const state=await uploads.get('catalogue/international-migration',{type:'json',consistency:'strong'});
   const phase=state?.phase||'not_started',plan=state?.plan;
   const form=(action,label,extra='')=>'<form method="post" action="/poster/catalogue/international">'+
    '<input type="hidden" name="csrf" value="'+esc(owner.csrf)+'">'+
    '<input type="hidden" name="operation" value="'+esc(action)+'">'+extra+
    '<button type="submit">'+esc(label)+'</button></form>';
   const summary=plan&&['ready','apply_queued','first_verified','complete','needs_investigation'].includes(phase)?
    '<p><strong>'+esc(plan.numberToUpdate)+' eligible active listings</strong> use the old UK-only profile. '+
    esc(plan.excluded||0)+' listings are already international or use different profiles and will be left unchanged.</p>'+
    '<p>Existing profile ID: '+esc(plan.sourceId)+'; reviewed international profile ID: '+esc(plan.targetId)+
    '. Country selection: UK, US, Canada, Australia, New Zealand.</p>':'';
   const report=state?.exceptionsReport;
   const exceptionDetails=report&&Number.isSafeInteger(report.exceptionCount)?
    '<h3>Listings left outside the international update</h3>'+
    '<p>'+esc(report.verifiedMigrated)+' original listings verified as migrated; '+
    esc(report.exceptionCount)+' remaining original exceptions, from '+
    esc(report.activePhysical)+' active physical listings.</p>'+
    (report.exceptions.length?
     '<ul>'+report.exceptions.map(item=>
      '<li><strong>'+esc(item.title)+'</strong> — Etsy listing '+esc(item.listingId)+
      '<p>Current delivery profile: <strong>'+esc(item.profileName)+'</strong> (ID '+
      esc(item.profileId??'none')+'). Migration receipt: '+esc(item.migrationReceipt)+'.</p></li>'
     ).join('')+'</ul>':
     '<p>No remaining exceptions.</p>')+
    '<p>This is a read-only investigation. No Etsy listings were changed.</p>':'';
   const streakOnly=phase==='ready'&&plan?.numberToUpdate===0&&
    plan.targetId===319546214912&&report?.exceptionCount===2&&
    Array.isArray(report.exceptions)&&
    report.exceptions.some(x=>x.listingId===4609483175&&x.profileId===319538204746)&&
    report.exceptions.some(x=>x.listingId===4609504500&&x.profileId===319538213678);
   const streakFix=streakOnly&&env('POSTER_INTERNATIONAL_MIGRATION_ENABLED')==='true'?
    '<h3>Fix these two Streak trio listings</h3><p>Change their delivery profile to the approved five-country PrintShrimp profile. No other Etsy listing, SKU, artwork, pricing, frame variation or supplier bundle is changed.</p>'+
    form('fix_streak_trios','Fix both Streak sets — 5-country delivery',
      '<input type="hidden" name="approvalHash" value="'+esc(plan.approvalHash)+'">'+
      '<input type="hidden" name="confirm" value="yes">'):'';
   const action=phase==='ready'&&plan?.numberToUpdate>0?
    '<p>Only the delivery profile changes. Artwork, listing IDs, SKUs, size/frame inventory and supplier records are preserved. No duplicate listing is created.</p>'+
    '<p>One action: check the first listing, then change the remaining eligible listings only if all safety checks pass. No separate country listings.</p>'+
    (env('POSTER_INTERNATIONAL_MIGRATION_ENABLED')==='true'?
     form(state.firstVerified?'remaining':'all',
       'Enable 5-country delivery for '+esc(plan.numberToUpdate)+' existing listings',
       '<input type="hidden" name="approvalHash" value="'+esc(plan.approvalHash)+'">'+
       '<input type="hidden" name="confirm" value="yes">'+
       '<p>Approval changes only the verified delivery profile on these existing listings. The first listing is checked before any others.</p>'):
     '<p role="alert">Live Etsy migration is disabled until the approved release is enabled. The preview is safe to run.</p>'):'';
   const stalePreview=phase==='preview_queued'&&Number.isFinite(state.createdAt)&&clock()-state.createdAt>120000;
   const retry=(stalePreview||['not_started','ready','preview_failed','first_verified','complete'].includes(phase))?
    form('preview',stalePreview?'Retry stalled read-only preview':phase==='not_started'?'Preview Etsy delivery changes':'Refresh read-only Etsy preview'):'';
   const messages={
    preview_queued:'Etsy preview is queued; refresh this page to see results.',
    apply_queued:'Approved shipping change is queued or running; do not resubmit.',
    first_verified:'The first Etsy delivery update was verified. Refresh the preview before approving the rest.',
    complete:'The selected Etsy delivery updates were verified. Refresh the preview to check for any remaining listings.',
    needs_investigation:'An Etsy write may have partially completed. Inspect the listed result before any further action. No automatic retry.',
    preview_failed:'The read-only audit failed; no merchant update was requested.'
   };
   return page('<h2>International Etsy delivery</h2><p>Saved Etsy profile: <strong>PrintShrimp — International Test</strong>. This screen uses the existing authenticated seller worker.</p>'+
    '<p>Status: <strong>'+esc(phase)+'</strong></p>'+(messages[phase]?'<p role="status">'+esc(messages[phase])+'</p>':'')+
    summary+exceptionDetails+streakFix+(state?.result?'<p>Verified in last run: '+esc(state.result.verified)+'; pending: '+esc(state.result.remaining)+'</p>':'')+
    action+retry+'<p>No new Etsy products or PrintShrimp orders are created by this tool.</p>'+
    '<p><a href="/poster/bulk">Back to bulk uploader</a></p>',owner.csrf,'physical','bulk');
  }
  if(path==='/poster/catalogue/international'&&req.method==='POST'){
   try{
    const raw=await req.text();if(Buffer.byteLength(raw)>4096)throw Error('Shipping request too large');
    const input=new URLSearchParams(raw);
    if(!equal(input.get('csrf')||'',owner.csrf))return json({error:'Owner confirmation required'},403);
    const operation=input.get('operation'),key='catalogue/international-migration';
    const previous=await uploads.get(key,{type:'json',consistency:'strong'});
    if(operation==='preview'){
     if(['apply_queued','needs_investigation'].includes(previous?.phase)||
        previous?.phase==='preview_queued'&&(!Number.isFinite(previous.createdAt)||clock()-previous.createdAt<=120000))
      throw Error('An earlier Etsy shipping request is pending or needs investigation');
     // Only a stale read-only preview may be superseded, never an Etsy write.
     const id=newId(),saved={phase:'preview_queued',id,createdAt:clock()};
     await uploads.setJSON(key,saved);
     try{await dispatch(id,'shipping_preview');}
     catch{await uploads.setJSON(key,{...saved,phase:'preview_failed',notice:'Read-only dispatch failed. No listing changed.'});throw Error('Etsy preview unavailable; no listing changed');}
    }else if(operation==='fix_streak_trios'){
     if(env('POSTER_INTERNATIONAL_MIGRATION_ENABLED')!=='true')
      throw Error('International delivery repair not enabled');
     const report=previous?.exceptionsReport,plan=previous?.plan;
     if(previous?.phase!=='ready'||!plan||plan.numberToUpdate!==0||
        plan.targetId!==319546214912||report?.exceptionCount!==2||
        !Array.isArray(report.exceptions)||
        !report.exceptions.some(x=>x.listingId===4609483175&&x.profileId===319538204746)||
        !report.exceptions.some(x=>x.listingId===4609504500&&x.profileId===319538213678)||
        input.get('confirm')!=='yes'||
        !equal(input.get('approvalHash')||'',plan.approvalHash))
      throw Error('Streak trio delivery audit changed; refresh the read-only preview');
     const claimed=await uploads.setJSON('catalogue/international-approval/'+previous.id,
      {phase:'claimed',hash:plan.approvalHash,scope:'streak_trios',at:clock()},
      {onlyIfNew:true});
     if(claimed?.modified!==true)throw Error('This Streak shipping fix was already attempted');
     const saved={...previous,phase:'apply_queued',scope:'streak_trios',
      approvalHash:plan.approvalHash,approvedAt:clock()};
     await uploads.setJSON(key,saved);
     try{await dispatch(previous.id,'shipping_apply');}
     catch{
      await uploads.setJSON(key,{...saved,phase:'needs_investigation'});
      throw Error('Shipping repair dispatch uncertain; never auto-retry');
     }
    }else if(operation==='first'||operation==='remaining'||operation==='all'){
     if(env('POSTER_INTERNATIONAL_MIGRATION_ENABLED')!=='true')
      throw Error('Live Etsy delivery migration is not enabled');
     if(input.get('confirm')!=='yes'||previous?.phase!=='ready'||!previous?.plan||
        !equal(input.get('approvalHash')||'',previous.plan.approvalHash)||
        !Number.isFinite(previous.checkedAt)||(operation!=='all'&&clock()-previous.checkedAt>15*60*1000)||
        previous.plan.numberToUpdate<1||operation==='remaining'&&!previous.firstVerified||
        (operation==='first'||operation==='all')&&previous.firstVerified)
      throw Error('Refresh and approve the exact Etsy delivery preview first');
     const selectedListingId=operation==='all'?previous.plan.candidates[0]?.listingId:
       operation==='first'?Number(input.get('selectedListingId')):null;
     if((operation==='first'||operation==='all')&&(!Number.isSafeInteger(selectedListingId)||
        !previous.plan.candidates.some(row=>row.listingId===selectedListingId)))
      throw Error('Choose a specific existing Etsy listing from the reviewed preview');
     const receipt='catalogue/international-approval/'+previous.id;
     const claimed=await uploads.setJSON(receipt,{phase:'claimed',hash:previous.plan.approvalHash,scope:operation,at:clock()},{onlyIfNew:true});
     if(claimed?.modified!==true)throw Error('This international delivery approval was already used');
     const saved={...previous,phase:'apply_queued',scope:operation,selectedListingId,
      approvalHash:previous.plan.approvalHash,approvedAt:clock()};
     await uploads.setJSON(key,saved);
     try{await dispatch(previous.id,'shipping_apply');}
     catch{await uploads.setJSON(key,{...saved,phase:'needs_investigation',notice:'Worker dispatch uncertain; inspect before retry.'});throw Error('Shipping dispatch uncertain; no automatic retry');}
    }else throw Error('Unsupported shipping request');
    return new Response(null,{status:303,headers:{Location:'/poster/catalogue/international','Cache-Control':'no-store'}});
   }catch(error){return json({error:String(error.message||'International delivery operation unavailable').slice(0,240)},409);}
  }
  // Read-only recovery: match six original Streak artworks to their exact
  // published, supplier-linked upload receipts. No new single product records.
  // Owner-only read-only audit of the exact original The Blame SKU.
  // The worker has the seller credentials; no direct merchant POST is used.
  // Owner-only staged upgrade of EXISTING trio listings. Never creates or
  // deletes any Etsy listing or PrintShrimp bundle. No automatic approval.
  if(path==='/poster/bulk/existing-trios'&&req.method==='GET'){
   const {listProducts}=await import('./product-records.mjs');
   const {assetKey}=await import('./uploaded-poster.mjs');
   const records=(await listProducts(uploads)).filter(p=>p.type==='physical_bundle'&&p.etsyListingId);
   const rows=[];
   for(const p of records){
    const id=p.currentRevision||p.pendingRevision;
    if(!/^[A-Za-z0-9_-]{32}$/.test(id||''))continue;
    const a=await uploads.get(assetKey(id),{type:'json',consistency:'strong'});
    if(a?.type!=='physical_bundle'||!Number.isSafeInteger(a.listingId)||!a.sku)continue;
    const status=await uploads.get('trio-frames/'+id,{type:'json',consistency:'strong'});
    rows.push({id,listingId:a.listingId,title:a.listingTitle||a.trio?.title||'Three-print bundle',
     sku:a.sku,phase:a.phase,framePhase:status?.phase||'not_started',
     ...(status?.phase==='ready'?{approvalHash:status.approvalHash,quote:status.plan?.quote}:{}),
     ...(status?.phase==='needs_investigation'?{notice:'Seller or supplier changed, or an Etsy update was interrupted. Do not retry. Check the listing.'}:{})});
   }
   return json({phase:'available',rows});
  }
  const frameRoute=/^\/poster\/bulk\/existing-trios\/(prepare|apply)$/.exec(path);
  if(frameRoute&&req.method==='POST'){
   if(!equal(req.headers.get('x-poster-csrf')||'',owner.csrf))return json({error:'Owner approval required'},403);
   try{
    const raw=await req.text();
    if(Buffer.byteLength(raw)>700)throw Error('Invalid trio frame request');
    const data=JSON.parse(raw),id=data?.id;
    if(!/^[A-Za-z0-9_-]{32}$/.test(id||''))throw Error('Invalid trio ID');
    const {assetKey}=await import('./uploaded-poster.mjs');
    const asset=await uploads.get(assetKey(id),{type:'json',consistency:'strong'});
    if(asset?.type!=='physical_bundle'||!asset.listingId||
       !['published','draft_verified'].includes(asset.phase))
     throw Error('Only existing Etsy trio drafts or published listings can be upgraded');
    const key='trio-frames/'+id,jobId=newId();
    if(frameRoute[1]==='prepare'){
     const claim=await uploads.setJSON(key,{phase:'queued',id,jobId,requestedAt:clock()},{onlyIfNew:true});
     if(claim?.modified!==true)throw Error('Upgrade review already exists. Use the saved status.');
     await uploads.setJSON('trio-frame-jobs/'+jobId,{phase:'queued',id,action:'prepare'});
     try{await dispatch(jobId,'trio_frame_audit');}
     catch{await uploads.setJSON(key,{phase:'needs_investigation',id,notice:'Read-only frame audit dispatch outcome uncertain.'});throw Error('Audit dispatch unavailable; no merchant changes were made');}
    }else{
     const existing=await uploads.get(key,{type:'json',consistency:'strong'});
     if(existing?.phase!=='ready'||!equal(data.approvalHash||'',existing.approvalHash))
      throw Error('Frame upgrade review is unavailable or changed; no Etsy write');
     const claim=await uploads.setJSON('trio-frame-approval/'+id,{hash:existing.approvalHash,approvedAt:clock()},{onlyIfNew:true});
     if(claim?.modified!==true)throw Error('Upgrade already approved. Inspect before any retry.');
     await uploads.setJSON(key,{...existing,phase:'applying',jobId,approvedAt:clock()});
     await uploads.setJSON('trio-frame-jobs/'+jobId,{phase:'queued',id,action:'apply'});
     try{await dispatch(jobId,'trio_frame_apply');}
     catch{await uploads.setJSON(key,{...existing,phase:'needs_investigation',notice:'Dispatch uncertain; no automatic retry.'});throw Error('Update dispatch uncertain. Inspect the Etsy listing.');}
    }
    return json({phase:'queued',id,jobId},202);
   }catch(error){return json({error:String(error.message||'Trio update unavailable').slice(0,195)},409);}
  }
  if(path==='/poster/bulk/streak-publication/status'&&req.method==='GET'){
   const data=await uploads.get('streak-publishing/status',{type:'json',consistency:'strong'});
   return json(data||{phase:'not_started',name:'The Blame'});
  }
  if(path==='/poster/bulk/streak-publication/audit'&&req.method==='POST'){
   if(!equal(req.headers.get('x-poster-csrf')||'',owner.csrf))return json({error:'Owner request denied'},403);
   const key='streak-publishing/status';
   const prior=await uploads.get(key,{type:'json',consistency:'strong'});
   if(prior)return json(prior,prior.phase==='available'?200:409);
   const id=newId(),job={phase:'queued',id,name:'The Blame',startedAt:clock()};
   const claim=await uploads.setJSON(key,job,{onlyIfNew:true});
   if(claim?.modified!==true)return json({error:'An audit is already stored; inspect its status before retrying.'},409);
   try{
    const jobKey=await dispatch(id,'streak_audit');
    return json({...job,jobKey},202);
   }catch{
    await uploads.setJSON(key,{phase:'needs_investigation',id,name:'The Blame',
     notice:'Original audit dispatch could not be confirmed. No merchant request should be resubmitted.'});
    return json({error:'Audit dispatch uncertain. No listing was changed; inspect saved audit status.'},503);
   }
  }
  if(path==='/poster/bulk/streak-trios/recover'&&req.method==='POST'){
   if(!equal(req.headers.get('x-poster-csrf')||'',owner.csrf))return json({error:'Owner approval required'},403);
   try{
    const {findPublishedStreakTrioSources}=await import('./streak-trio-recovery.mjs');
    return json(await findPublishedStreakTrioSources({uploads,client}));
   }catch(error){return json({error:String(error.message||'Cannot safely recover Streak prints').slice(0,270)},409);}
  }
  if(path==='/poster/bulk/sections/streak'&&req.method==='POST'){
   if(!equal(req.headers.get('x-poster-csrf')||'',owner.csrf))return json({error:'Request denied'},403);
   const key='streak-section/status',previous=await uploads.get(key,{type:'json',consistency:'strong'});
   if(previous)return json(previous,previous.phase==='verified'?200:409);
   const catalog=await uploads.get('template/catalog',{type:'json',consistency:'strong'});
   if(catalog?.shopId!==50893070)return json({error:'Verified SapiverPrints shop required'},409);
   const id=newId(),record={phase:'queued',id,title:'Streak',checkedAt:clock()};
   const claim=await uploads.setJSON(key,record,{onlyIfNew:true});
   if(claim?.modified!==true)return json({error:'Streak request already exists; check its status'},409);
   try{
    const jobKey=await dispatch(id,'streak_section');
    return json({...record,jobKey},202);
   }catch{
    await uploads.setJSON(key,{phase:'needs_investigation',id,title:'Streak',checkedAt:clock(),notice:'Worker dispatch uncertain. Check the existing task; do not retry.'});
    return json({error:'Streak section dispatch uncertain. Check status before proceeding.'},503);
   }
  }
  if(path==='/poster/bulk/sections/trio'&&req.method==='POST'){
   if(!equal(req.headers.get('x-poster-csrf')||'',owner.csrf))return json({error:'Request denied'},403);
   const key='trio-section/status',previous=await uploads.get(key,{type:'json',consistency:'strong'});
   if(previous)return json(previous,previous.phase==='verified'?200:409);
   const catalog=await uploads.get('template/catalog',{type:'json',consistency:'strong'});
   if(catalog?.shopId!==50893070)return json({error:'Verified SapiverPrints shop required'},409);
   const id=newId(),record={phase:'queued',id,title:'Trio Collection',checkedAt:clock()};
   const claim=await uploads.setJSON(key,record,{onlyIfNew:true});
   if(claim?.modified!==true)return json({error:'Trio Collection request already exists; check its status'},409);
   try{
    const jobKey=await dispatch(id,'trio_section');
    return json({...record,jobKey},202);
   }catch{
    await uploads.setJSON(key,{phase:'needs_investigation',id,title:'Trio Collection',checkedAt:clock(),notice:'Worker dispatch uncertain. Check the existing task; do not retry.'});
    return json({error:'Trio Collection section dispatch uncertain. Check status before proceeding.'},503);
   }
  }
  if(path==='/poster/catalogue/website-folders'&&req.method==='POST'){
   if(!equal(req.headers.get('x-poster-csrf')||'',owner.csrf))return json({error:'Request denied'},403);
   try{
    const body=await req.text();if(Buffer.byteLength(body)>500)throw Error('Folder request too large');
    const title=String(JSON.parse(body).title||'').trim();
    if(title.length<2||title.length>45||/[<>\x00-\x1f\x7f]/.test(title))throw Error('Folder name must be 2–45 characters');
    const slug=title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,48);
    if(!slug)throw Error('Choose a folder name using letters or numbers');
    if((await websiteFolders()).length>=80)throw Error('Website folder limit reached');
    const result=await uploads.setJSON('catalogue/website-folders/'+slug,{title,createdAt:clock()},{onlyIfNew:true});
    if(result?.modified!==true)throw Error('Folder already exists');
    return json({title,phase:'created'},201);
   }catch(error){return json({error:String(error.message||'Folder not created').slice(0,170)},409);}
  }
  const storedMatch=/^\/poster\/stored\/([A-Za-z0-9_-]{32})\/prepare$/.exec(path);
  if(storedMatch&&req.method==='POST'){
   if(!equal(req.headers.get('x-poster-csrf')||'',owner.csrf))return json({error:'Request denied'},403);
   try{const result=await prepareStoredPoster({uploads,id:storedMatch[1],dispatch,clock});return json(result,result.phase==='stored'?409:202);}
   catch(error){return json({error:String(error.message||'Poster preparation unavailable').slice(0,220)},409);}
  }
  if(path==='/poster/catalogue/repair'&&req.method==='POST')return json({error:'Shipping correction suspended: this bulk-uploaded PrintShrimp listing already shows a PrintShrimp delivery profile. Verify the two profile IDs with the supplier before changing it.'},409);
  if(path==='/poster/catalogue/visibility'&&req.method==='POST'){
   if(!equal(req.headers.get('x-poster-csrf')||'',owner.csrf))return json({error:'Request denied'},403);
   try{
    const raw=await req.text();
    if(Buffer.byteLength(raw)>900)throw Error('Listing selection is too large');
    const body=JSON.parse(raw);
    if(body?.confirm!==true)throw Error('Confirm the listing change first');
    const auditStatus=await deliveryAuditStatus(),audit=auditStatus?.phase==='available'?await uploads.get('catalogue/audit',{type:'json',consistency:'strong'}):null;
    const shop=await uploads.get('template/catalog',{type:'json',consistency:'strong'});
    const plan=approveVisibilityPlan({audit,target:body.target,ids:body.ids,shopId:shop?.shopId,clock});
    const recent=await uploads.get('catalogue/visibility-current',{type:'json',consistency:'strong'});
    if(recent&&clock()-recent.createdAt<600000){
     const last=await uploads.get(visibilityKey(recent.id),{type:'json',consistency:'strong'});
     if(last&&['queued','running','needs_investigation'].includes(last.phase))throw Error('A previous listing change is pending or needs investigation. Check it before starting another.');
    }
    const id=newId();
    const saved=await uploads.setJSON(visibilityKey(id),{phase:'queued',plan,results:[],createdAt:clock()},{onlyIfNew:true});
    if(saved?.modified!==true)throw Error('Could not reserve visibility approval');
    await uploads.setJSON('catalogue/visibility-current',{id,createdAt:clock()});
    try{await dispatch(id,'visibility');}catch{
     await uploads.setJSON(visibilityKey(id),{phase:'needs_investigation',plan,results:[],reason:'Unable to queue worker; no verified Etsy write',failedAt:clock()});
     throw Error('Worker dispatch failed; no changes confirmed');
    }
    return json({phase:'queued',id},202);
   }catch(error){return json({error:String(error.message||'Listing change unavailable').slice(0,200)},409);}
  }
  if(path==='/poster/catalogue/sizes'&&req.method==='POST'){
   if(!equal(req.headers.get('x-poster-csrf')||'',owner.csrf))return json({error:'Request denied'},403);
   try{
    const raw=await req.text();if(Buffer.byteLength(raw)>900)throw Error('Size selection too large');
    const body=JSON.parse(raw);if(body?.confirm!==true||body?.operation!=='remove_a3_only')throw Error('Confirm A3 removal first');
    const auditStatus=await deliveryAuditStatus(),audit=auditStatus?.phase==='available'?await uploads.get('catalogue/audit',{type:'json',consistency:'strong'}):null;
    const shop=await uploads.get('template/catalog',{type:'json',consistency:'strong'});
    const plan=approveA3Removal({audit,ids:body.ids,shopId:shop?.shopId,clock});
    const recent=await uploads.get('catalogue/remove-a3-current',{type:'json',consistency:'strong'});
    if(recent&&clock()-recent.createdAt<600000){
     const last=await uploads.get(sizeChangeKey(recent.id),{type:'json',consistency:'strong'});
     if(last&&['queued','running','needs_investigation'].includes(last.phase))throw Error('Previous size change still needs verification. Inspect it before another batch.');
    }
    const id=newId(),stored=await uploads.setJSON(sizeChangeKey(id),{phase:'queued',plan,results:[],createdAt:clock()},{onlyIfNew:true});
    if(stored?.modified!==true)throw Error('Unable to reserve size update');
    await uploads.setJSON('catalogue/remove-a3-current',{id,createdAt:clock()});
    try{await dispatch(id,'sizes');}catch{
     await uploads.setJSON(sizeChangeKey(id),{phase:'needs_investigation',plan,results:[],reason:'Worker not dispatched; no verified Etsy write',failedAt:clock()});
     throw Error('A3 removal not queued; no changes confirmed');
    }
    return json({phase:'queued',id},202);
   }catch(error){return json({error:String(error.message||'Size change unavailable').slice(0,210)},409);}
  }
  if(path==='/poster/catalogue/link-existing'&&req.method==='POST'){
   if(!equal(req.headers.get('x-poster-csrf')||'',owner.csrf))return json({error:'Request denied'},403);
   try{
    const raw=await req.text();
    if(Buffer.byteLength(raw)>350)throw Error('Supplier reference request too large');
    const body=JSON.parse(raw);
    if(body?.confirm!==true||!Array.isArray(body?.ids)||!body.ids.length||body.ids.length>5||body.ids.some(id=>!BULK_ETS_IDS.includes(id)))throw Error('Explicit verified bulk product selection required');
    const status=await deliveryAuditStatus();
    const audit=status.phase==='available'?await uploads.get('catalogue/audit',{type:'json',consistency:'strong'}):null;
    const sellerCatalog=await uploads.get('template/catalog',{type:'json',consistency:'strong'});
    if(!audit||audit.shopId!==sellerCatalog?.shopId)throw Error('Seller catalogue must match the fresh audit');
    const result=await linkExistingBulkProducts({uploads,audit,ids:body.ids,clock});
    return json({phase:'linked',...result});
   }catch(error){return json({error:String(error.message||'Supplier references could not be linked').slice(0,190)},409);}
  }
  if(path==='/poster/catalogue/labels'&&req.method==='POST'){
   if(!equal(req.headers.get('x-poster-csrf')||'',owner.csrf))return json({error:'Request denied'},403);
   try{
    const raw=await req.text();if(Buffer.byteLength(raw)>1000)throw Error('Season request too large');
    const input=JSON.parse(raw),id=Number(input.id),seasons=input.seasons;
    if(!Number.isSafeInteger(id)||id<=0||!Array.isArray(seasons)||seasons.length>SEASONS.length||seasons.some(x=>typeof x!=='string'||!SEASONS.includes(x))||new Set(seasons).size!==seasons.length||seasons.includes('All year')&&seasons.length>1)throw Error('Invalid seasonal labels');
    const status=await uploads.get('catalogue/audit-status',{type:'json',consistency:'strong'}),audit=await uploads.get('catalogue/audit',{type:'json',consistency:'strong'});
    if(status?.phase!=='available'||!audit?.listings?.some(x=>x.id===id)||clock()-audit.checkedAt>86400000)throw Error('Refresh your verified shop catalogue before editing labels');
    await uploads.setJSON('catalogue/labels/'+id,{seasons,updatedAt:clock(),shopId:audit.shopId});
    const saved=await uploads.get('catalogue/labels/'+id,{type:'json',consistency:'strong'});
    if(JSON.stringify(saved?.seasons)!==JSON.stringify(seasons))throw Error('Seasonal label verification failed');
    return json({id,seasons,phase:'saved'});
   }catch(error){return json({error:String(error.message||'Seasonal label update unavailable').slice(0,200)},409);}
  }
  if(path==='/poster/seo/status'&&req.method==='GET'){
   const state=await uploads.get('seo/audit-status',{type:'json',consistency:'strong'});
   const review=state?.phase==='available'?await latestSeoAudit({uploads,clock}):null;
   return json({phase:state?.phase||'not_checked',checkedAt:state?.checkedAt||null,...(review||{batch:null,rows:[]})});
  }
  if(path==='/poster/seo/prepare'&&req.method==='POST'){
   if(!equal(req.headers.get('x-poster-csrf')||'',owner.csrf))return json({error:'Request denied'},403);
   try{
    const current=await uploads.get('seo/audit-status',{type:'json',consistency:'strong'});
    if(current?.phase==='pending'&&clock()-current.checkedAt<600000)return json({phase:'pending'},202);
    await uploads.setJSON('seo/audit-status',{phase:'pending',checkedAt:clock()});
    await dispatch(newId(),'seo_audit');
    return json({phase:'pending'},202);
   }catch{
    await uploads.setJSON('seo/audit-status',{phase:'needs_investigation',checkedAt:clock(),reason:'worker_dispatch_failed'});
    return json({error:'Seller audit could not be queued; no listings changed'},503);
   }
  }
  // Seller-authorised metadata writes must run in a separately approved GitHub worker job.
  // The Netlify cached catalogue is intentionally unable to send seller API mutations.
  if(path==='/poster/seo/apply'&&req.method==='POST')return json({error:'SEO updates are disabled until the verified seller-worker approval path is available. No listings changed.'},503);
  if(path==='/poster/catalog/status'&&req.method==='GET'){
   const state=await uploads.get('template/catalog-status',{type:'json',consistency:'strong'});
   const catalog=state?.phase==='available'?await uploads.get('template/catalog',{type:'json',consistency:'strong'}):null;
   const listings=(catalog?.listings||[]).filter(l=>Number.isSafeInteger(l.listing_id)&&l.listing_id>0&&l.listing_type==='physical'&&l.shop_id===catalog.shopId).slice(0,100).map(l=>({id:l.listing_id,title:String(l.title||'Etsy poster reference').slice(0,140)}));
   let phase=state?.phase||'not_checked';
   if(phase==='pending'){
    const receipt=queue&&/^jobs\/[A-Za-z0-9_-]{32}$/.test(state?.jobKey||'')?await queue.get(state.jobKey,{type:'json',consistency:'strong'}):null;
    if(receipt?.phase==='needs_investigation')phase='worker_failed';
    else if(receipt?.phase==='complete')phase='worker_finished_no_result';
    else if(Number.isFinite(state?.checkedAt)&&clock()-state.checkedAt>600000)phase='worker_delayed';
   }
   return json({phase,count:state?.count??null,checkedAt:state?.checkedAt||null,listings});
  }
  if(path==='/poster/catalog/refresh'&&req.method==='POST'){
   if(!equal(req.headers.get('x-poster-csrf')||'',owner.csrf))return json({error:'Request denied'},403);
   try{
    const prior=await deliveryAuditStatus();
    if(prior.phase==='pending')return json({phase:'pending',message:'The existing Etsy audit is still running. Do not queue another.'},202);
    const startedAt=clock();
    await uploads.setJSON('catalogue/audit-status',{phase:'pending',checkedAt:startedAt});
    const jobKey=await dispatch(newId(),'catalog');
    const current=await uploads.get('catalogue/audit-status',{type:'json',consistency:'strong'});
    if(current?.phase==='pending'&&current.checkedAt===startedAt)await uploads.setJSON('catalogue/audit-status',{phase:'pending',checkedAt:startedAt,jobKey});
    await uploads.setJSON('template/catalog-status',{phase:'pending',checkedAt:startedAt,...(typeof jobKey==='string'&&/^jobs\/[A-Za-z0-9_-]{32}$/.test(jobKey)?{jobKey}:{})});
    return json({phase:'pending',message:'Seller audit queued. The page will report worker failures and timeouts.'},202);
   }catch{
    await uploads.setJSON('catalogue/audit-status',{phase:'needs_investigation',checkedAt:clock()});
    return json({error:'Etsy audit could not be queued. No listings changed.'},503);
   }
  }
  if(path==='/poster/bulk/woodland-existing/recover'&&req.method==='GET'){
   try{
    const {recoverWoodlandPrepared}=await import('./woodland-bundles-only.mjs');
    return json(await recoverWoodlandPrepared({uploads}));
   }catch{return json({error:'Unable to recover verified Woodland artwork reviews. Existing uploads remain retained.'},409);}
  }
  if(path==='/poster/bulk/woodland-existing/candidates'&&req.method==='GET'){
   try{
    const {woodlandExistingCandidates}=await import('./woodland-bundles-only.mjs');
    return json(await woodlandExistingCandidates({client}));
   }catch(error){return json({error:String(error.message||'Existing Etsy lookup failed').slice(0,160)},409);}
  }
  if(path==='/poster/bulk/woodland-existing/resume'&&req.method==='POST'){
   if(!equal(req.headers.get('x-poster-csrf')||'',owner.csrf))return json({error:'Owner login required'},403);
   try{
    const incoming=await req.json();
    if(!validId(incoming?.id))return json({error:'Invalid saved Woodland request'},400);
    const {safelyResumeWoodlandTwo}=await import('./woodland-two-resume.mjs');
    return json(await safelyResumeWoodlandTwo({id:incoming.id,uploads,dispatch,clock}),202);
   }catch(error){return json({error:String(error.message||'Unsafe to resume original supplier request').slice(0,220)},409);}
  }
  if(path==='/poster/bulk/woodland-existing/status'&&req.method==='GET'){
   const id=u.searchParams.get('id');
   if(!validId(id||''))return json({error:'Invalid Woodland setup ID'},400);
   const saved=await uploads.get('woodland-request/'+id,{type:'json',consistency:'strong'});
   if(!saved)return json({error:'Woodland setup not found'},404);
   return json({id,phase:saved.phase,stage:saved.stage||null,ids:saved.ids||[],skus:saved.skus||[],
    missingSupplier:saved.missingSupplier||[],notice:saved.notice||null});
  }
  if(path==='/poster/bulk/woodland-existing/prepare'&&req.method==='POST'){
   if(!equal(req.headers.get('x-poster-csrf')||'',owner.csrf))return json({error:'Owner session required'},403);
   try{
    if(Number(req.headers.get('content-length')||0)>30000)throw Error('Woodland request too large');
    const raw=await req.text();
    if(Buffer.byteLength(raw)>30000)throw Error('Woodland request too large');
    const incoming=JSON.parse(raw);
    if(incoming.existingOnly!==true||incoming.confirmed!==true||
     incoming.items?.length!==6||incoming.trios?.length!==2||incoming.inputs?.length!==2)
     throw Error('Two-bundles-only source confirmation required');
    const {exactWoodlandSix}=await import('./woodland-bundles-only.mjs');
    if(!exactWoodlandSix(incoming.items))throw Error('Only original six Woodland animals are eligible');
    const source=await uploads.get('woodland-six-20261021/state',{type:'json',consistency:'strong'});
    if(source?.phase!=='ready'||source.pages?.length!==6)throw Error('Original Canva export not verified');
    const seen=new Set();
    for(const row of incoming.items){
     const slug=String(row.folder).split('/').at(-1);
     if(!validId(row.id)||seen.has(row.id)||! /^[a-f0-9]{64}$/.test(row.sha256||'')||
      !source.pages.some(p=>p.slug===slug&&p.sha256===row.sha256))
      throw Error('Original Woodland artwork identity mismatch');
     const asset=await uploads.get(assetKey(row.id),{type:'json',consistency:'strong'});
     if(asset?.phase!=='ready_for_approval'||asset.image?.sha256!==row.sha256||
      !asset.masterKey||asset.type!=='physical'||asset.metadata?.etsyTitle!==row.listingTitle||
      asset.metadata?.sectionTitle!==row.sectionTitle)
      throw Error('One approved Woodland original is unavailable; no new product created');
     seen.add(row.id);
    }
    const {parseTrioDetails,validateTwoTrios}=await import('../public/collection-trios.mjs');
    const trios=incoming.trios.map((b,i)=>parseTrioDetails([
     'Title: '+b.title,'Listing title: '+b.listingTitle,'Section: '+b.sectionTitle,'Size: '+b.size,
     'Members: '+b.members?.join(', '),'Tags: '+b.tags?.join(', '),'','Description:',b.description].join('\n'),
     {filename:'bundle-'+(i+1)+'.md'}));
    validateTwoTrios(incoming.items.map(i=>({folder:i.folder,listingTitle:i.listingTitle,sectionTitle:i.sectionTitle,printSizes:i.printSizes})),trios);
    const id=hashBytes(JSON.stringify({version:3,items:incoming.items.map(x=>[x.id,x.sha256]),
     trios:trios.map(x=>[x.title,x.members,x.description]),inputs:incoming.inputs})).slice(0,32);
    const existing=await uploads.get('woodland-request/'+id,{type:'json',consistency:'strong'});
    if(existing)return json({id,phase:existing.phase,notice:'Existing Woodland setup retained; do not create a second request'},200);
    const saved=await uploads.setJSON('woodland-request/'+id,{phase:'queued',at:clock(),input:{
     ...incoming,etsyListingIds:[0,0,0,0,0,0]}},{onlyIfNew:true});
    if(!saved?.modified)return json({id,phase:'queued',notice:'Prior request retained'},202);
    try{await dispatch(id,'woodland_two_setup');}
    catch{await uploads.setJSON('woodland-request/'+id,{phase:'dispatch_uncertain',at:clock(),input:incoming});
      return json({id,phase:'dispatch_uncertain',notice:'Worker start uncertain. Saved originals retained. Do not create a second setup.'},202);}
    return json({id,phase:'queued',notice:'Authenticated Etsy and supplier verification queued. Only two new bundle reviews will be prepared.'},202);
   }catch(error){return json({error:String(error.message||'Woodland setup blocked').slice(0,250)},409);}
  }
  if(path==='/poster/bulk/trios'&&req.method==='POST'){
   if(!equal(req.headers.get('x-poster-csrf')||'',owner.csrf))return json({error:'Owner approval required'},403);
   try{
    if(Number(req.headers.get('content-length')||0)>30000)throw Error('Bundle request too large');
    const raw=await req.text();if(Buffer.byteLength(raw)>30000)throw Error('Bundle request too large');
    const incoming=JSON.parse(raw);
    if(!Array.isArray(incoming.items)||!Array.isArray(incoming.trios)||!Array.isArray(incoming.inputs)||
     ![[3,1],[6,2]].some(([posters,bundles])=>incoming.items.length===posters&&incoming.trios.length===bundles&&incoming.inputs.length===bundles))
     throw Error('Supply exactly three published posters and one trio, or six published posters and two trios');
    const {parseTrioDetails,makeFourListingPlan,makeEightListingPlan}=await import('../public/collection-trios.mjs');
    const {deriveTrioSku}=await import('./collection-bundle-sku.mjs');
    const parse=(b,n)=>parseTrioDetails([
     'Title: '+b.title,'Listing title: '+b.listingTitle,'Section: '+b.sectionTitle,
     'Size: '+b.size,'Members: '+b.members?.join(', '),'Tags: '+b.tags?.join(', '),
     'Finishes: '+(b.framed===true?'Print Only, Black Frame, White Frame, Oak Frame':'Print Only'),
     '','Description:',b.description
    ].join('\n'),{filename:'bundle-'+n+'.md'});
    const cleanTrios=incoming.trios.map((b,i)=>parse(b,i+1));
    if(cleanTrios.some(trio=>!POSTER_PRINT_SIZES.includes(trio.size)))throw Error('New trios must use one fixed size: A4 or A5');
    const validItems=[],assets=new Map();
    for(const i of incoming.items){
     if(!validId(i.id)||!(/^[a-f0-9]{64}$/.test(i.sha256||''))||typeof i.folder!=='string'||i.folder.length>100)
      throw Error('Invalid individual poster receipt');
     const a=await uploads.get(assetKey(i.id),{type:'json',consistency:'strong'});
     if(a?.phase!=='published'||a.type!=='physical'||a.image?.sha256!==i.sha256||
      !a.listingId||!a.supplierProductId||!a.plan?.identity?.sku||a.metadata?.etsyTitle!==i.listingTitle||
      a.metadata?.sectionTitle!==i.sectionTitle||
      JSON.stringify(a.metadata?.printSizes)!==JSON.stringify(i.printSizes))
      throw Error('All uploaded individual posters must be fully published and unchanged before bundling');
     if(assets.has(i.id))throw Error('Same individual listing repeated');
     assets.set(i.id,a);
     validItems.push({folder:i.folder,listingTitle:i.listingTitle,sectionTitle:i.sectionTitle,printSizes:i.printSizes});
    }
    // Ignore all browser-provided SKU values. The supplier API expects one, so
    // derive it from the three verified, existing PrintShrimp product SKUs and
    // the exact approved artwork hashes. The API verifies this before creation.
    const generatedInputs=incoming.inputs.map((value,index)=>{
     const members=cleanTrios[index].members.map(folder=>{
      const itemIndex=validItems.findIndex(p=>p.folder.split('/').at(-1).toLowerCase()===folder.toLowerCase());
      if(itemIndex<0)throw Error('Trio contains an unknown individual print');
      const a=assets.get(incoming.items[itemIndex].id);
      return {sku:a.plan.identity.sku,sha256:a.image.sha256};
     });
     return {title:value?.title,discount:value?.discount,sku:deriveTrioSku({members,size:cleanTrios[index].size})};
    });
    const sectionList=(await activeShopSections()).sections;
    if(sectionList.filter(row=>row.title==='Trio Collection').length!==1)
     throw Error('Create or verify the Trio Collection Etsy shop section before uploading a trio. No bundle slots reserved.');
    const plan=(validItems.length===3?makeFourListingPlan:makeEightListingPlan)({items:validItems,trios:cleanTrios,inputs:generatedInputs});
    const posterSku=new Set([...assets.values()].map(a=>a.plan.identity.sku.toLowerCase()));
    if(plan.bundleListings.some(b=>posterSku.has(b.sku.toLowerCase())))throw Error('Bundle SKU must be different from individual poster SKU');
    const source=validItems.map((v,i)=>({id:incoming.items[i].id,hash:incoming.items[i].sha256,folder:v.folder}));
    const signature=hashBytes(JSON.stringify({source,bundles:plan.bundleListings})),skus=plan.bundleListings.map(b=>b.sku);
    const key='collections/'+(plan.totalListings===4?'four':'eight')+'/'+signature;
    const old=await uploads.get(key,{type:'json',consistency:'strong'});
    if(old){return json({phase:old.phase,ids:old.ids||[],skus:old.skus||skus,notice:'Existing collection reservation retained; never start duplicate Etsy bundles.'},old.phase==='ready'?200:409);}
    const remaining=await monthlyUploadStatus({uploads,clock});
    if(remaining.remaining<plan.bundleListings.length)return json({error:plan.bundleListings.length+' monthly slots are required for the remaining trio listings. Existing individual listings remain saved.'},409);
    const claim=await uploads.setJSON(key,{phase:'reserving',ids:[],skus,signature,at:clock()},{onlyIfNew:true});
    if(claim?.modified!==true)return json({error:'A matching collection is already being prepared. Check its saved records.'},409);
    const ids=[];
    try{
     for(const b of plan.bundleListings){
      const memberRefs=b.memberFolders.map(folder=>{
       const index=validItems.findIndex(p=>p.folder.split('/').at(-1).toLowerCase()===folder.toLowerCase());
       if(index<0)throw Error('Unresolved trio member');
       const id=incoming.items[index].id,a=assets.get(id);
       return {id,sha256:a.image.sha256,sku:a.plan.identity.sku,listingId:a.listingId};
      });
      const id=newId();
      const capacity=await reserveMonthlyUpload({uploads,productId:id,clock});
      if(!capacity.accepted)throw Error('Monthly capacity changed while reserving bundle slots');
      const asset={type:'physical_bundle',phase:'preparing',stage:'waiting_for_review',productId:id,createdAt:clock(),
       publicationSlotAt:clock(),filename:'bundle-'+b.number+'.md',bytes:0,chunks:0,
       metadata:{name:cleanTrios[b.number-1].title,etsyTitle:b.listingTitle,sectionTitle:'Trio Collection',kind:'artwork'},
       targetShopSectionTitle:'Trio Collection',
       trio:cleanTrios[b.number-1],discount:b.discount,sku:b.sku,listingTitle:b.listingTitle,
       memberIds:memberRefs.map(x=>x.id),memberRefs};
      await uploads.setJSON(assetKey(id),asset,{onlyIfNew:true});await recordRevision(uploads,id);
      ids.push(id);await uploads.setJSON(key,{phase:'reserving',ids,skus,signature,at:clock()});
     }
     await uploads.setJSON(key,{phase:'ready',ids,skus,signature,at:clock()});
     for(const id of ids)await dispatch(id,'prepare');
     return json({phase:'preparing',ids,skus,totalListings:plan.totalListings,individualListings:plan.individualListings,bundleListings:plan.bundleListings.length},201);
    }catch(error){
     await uploads.setJSON(key,{phase:'needs_investigation',ids,skus,signature,at:clock()});
     throw Error('Trio reservation interrupted. Inspect '+ids.length+' retained bundle records; do not upload a new ZIP. '+String(error.message).slice(0,100));
    }
   }catch(error){return json({error:String(error.message||'Bundle preparation blocked').slice(0,270)},409);}
  }
  if(path==='/poster/uploads'&&req.method==='POST'){
   if(!equal(req.headers.get('x-poster-csrf')||'',owner.csrf))return json({error:'Request denied'},403);
   try{if(Number(req.headers.get('content-length')||0)>20000)throw Error();const text=await req.text();if(Buffer.byteLength(text)>20000)throw Error();const body=JSON.parse(text),type=body.type||'physical';let previous,product;
    if(body.updateProductId){if(!validId(body.updateProductId))throw Error();product=await uploads.get(recordKey(body.updateProductId),{type:'json',consistency:'strong'});if(!product||product.type!==type||product.pendingPhase&&['uploading','preparing','publishing'].includes(product.pendingPhase))throw Error();previous=await uploads.get(assetKey(product.currentRevision),{type:'json',consistency:'strong'});if(!previous)throw Error();}
    const sourceFilename=body.reuseOriginal?(previous?.sourceFilename||previous?.filename):body.filename;
    let filename=body.reuseOriginal?previous?.filename:sourceFilename;
    if(type==='physical'&&!body.reuseOriginal&&/^\d+\.png$/i.test(sourceFilename||'')){
     const name=String(body.metadata?.name||'').trim();
     if(!name)throw Error('Enter a poster Name for numbered PNG downloads');
     filename=name+'.png';
    }
    let verifiedSectionTitles=PRINT_SECTIONS;
    if(type==='physical'){
     try{verifiedSectionTitles=(await activeShopSections()).sections.map(x=>x.title);}
     catch{ /* Legacy five remain available when no seller snapshot is cached. */ }
    }
    const existingPrintSizes=type==='physical'&&body.reuseOriginal&&previous
     ? previous.metadata?.printSizes||approvedPrintSizes(previous.plan) : undefined;
    const bytes=body.reuseOriginal?previous?.bytes:body.bytes;
    const metadata=productMetadata(body.metadata||{},filename,type,verifiedSectionTitles,existingPrintSizes);
    if(type==='physical'&&metadata.websiteFolder){
     const folders=await websiteFolders();
     const match=folders.find(x=>x.toLowerCase()===metadata.websiteFolder.toLowerCase());
     if(!match)throw Error('Create the private folder in Catalogue before selecting it');
     metadata.websiteFolder=match;
    }
    if(!Number.isSafeInteger(bytes)||bytes<33||bytes>(type==='digital'?100_000_000:50_000_000))throw Error();
    const referenceListingId=Number(previous?.referenceListingId||body.referenceListingId);if(type==='physical'&&body.referenceListingId&&(!Number.isSafeInteger(Number(body.referenceListingId))||Number(body.referenceListingId)<=0))throw Error('Invalid optional Etsy reference');
    const previewCount=Number(body.previewCount||0);if(!Number.isInteger(previewCount)||previewCount<0||previewCount>3)throw Error();
    const id=newId();
    const bundleCompanions=body.bundleCompanions===undefined?null:normalizeBundleCompanions(body.bundleCompanions);
    if(bundleCompanions&&(type!=='digital'||metadata.kind!=='activity-book-bundle'||product||body.reuseOriginal))throw Error('Companion sources require a new Hen & Bea bundle');
    let storeOnly=type==='physical'&&!product&&body.storeOnly===true,publicationSlotAt=null;
    if(!product&&!storeOnly){
     let capacity;
     try{capacity=await reserveMonthlyUpload({uploads,productId:id,clock});}
     catch{if(type==='physical')storeOnly=true;else return json({error:'Cannot verify the monthly upload allowance. No new upload was started; try again later.'},503);}
     if(capacity&&!capacity.accepted){if(type==='physical')storeOnly=true;else return json({code:'monthly_upload_limit',error:'Monthly limit reached. New digital uploads open next month.',used:capacity.status.used,limit:capacity.status.limit},409);}
     if(capacity?.accepted)publicationSlotAt=clock();
    }
    if(storeOnly&&body.reuseOriginal)throw Error('Private storage requires an uploaded physical PNG');
    const a={...(bundleCompanions?{bundleCompanions,companionStorageRevision:id}:{}),phase:body.reuseOriginal?'preparing':'uploading',type,storeOnly,publicationSlotAt,productId:product?.productId||id,updateProductId:product?.productId||null,filename,sourceFilename,bytes,chunks:body.reuseOriginal?0:Math.ceil(bytes/CHUNK_BYTES),referenceListingId:Number.isSafeInteger(referenceListingId)&&referenceListingId>0?referenceListingId:null,metadata,previewCount:body.reuseOriginal?previous.previewCount||0:previewCount,sourcePreviewCount:body.reuseOriginal?previous.sourcePreviewCount??previous.previewCount??0:previewCount,reusePreviewKeys:body.reuseOriginal?previous.reusePreviewKeys||Array.from({length:previous.sourcePreviewCount??previous.previewCount??0},(_,i)=>'uploads/'+product.currentRevision+'/preview-input/'+i+'.jpg'):null,createdAt:clock(),...(body.reuseOriginal?type==='digital'?{reuseArchiveKey:previous.archiveKey}:{reuseMasterKey:previous.masterKey}:{})};
    await uploads.setJSON(assetKey(id),a,{onlyIfNew:true});await recordRevision(uploads,id);if(body.reuseOriginal)await dispatch(id,'prepare');return json({id,chunkBytes:CHUNK_BYTES,phase:a.phase},201);
   }catch(error){return json({error:error.message||'Invalid product upload'},400);}
  }
  const companionChunk=/^\/poster\/uploads\/([A-Za-z0-9_-]{32})\/bundle-companions\/([4-7]-[5-8])\/(0|[1-9]\d?)$/.exec(path);
  if(companionChunk&&req.method==='PUT'){
   if(!equal(req.headers.get('x-poster-csrf')||'',owner.csrf))return json({error:'Request denied'},403);
   const [,revision,age,index]=companionChunk, state=await uploads.get(assetKey(revision),{type:'json',consistency:'strong'}),member=state?.bundleCompanions?.find(m=>m.age===age),i=Number(index);
   if(state?.phase!=='uploading'||state.metadata?.kind!=='activity-book-bundle'||state.companionStorageRevision!==revision||!member||i>=Math.ceil(member.bytes/CHUNK_BYTES)||Number(req.headers.get('content-length')||0)>CHUNK_BYTES)return json({error:'Invalid companion chunk'},400);
   const expected=Math.min(CHUNK_BYTES,member.bytes-i*CHUNK_BYTES),bytes=await req.arrayBuffer();
   if(bytes.byteLength!==expected)return json({error:'Companion chunk size mismatch'},400);
   const key=bundleCompanionPrefix(revision,age)+i,saved=await uploads.set(key,bytes,{onlyIfNew:true});
   if(saved?.modified!==true){const existing=await uploads.get(key,{type:'arrayBuffer',consistency:'strong'});if(!existing||hashBytes(existing)!==hashBytes(bytes))return json({error:'Companion chunk already exists with different content'},409);}
   return json({stored:true});
  }
  if(!match)return json({error:'Not found'},404);
  const [,id,kind,index,action]=match,a=await uploads.get(assetKey(id),{type:'json',consistency:'strong'});if(!a)return json({error:'Upload not found'},404);
  if(req.method==='GET'&&kind==='mockups'){const limit=a.type==='digital'?Math.min(a.previewCount||0,ETSY_LISTING_IMAGE_LIMIT):4;if(!/^(?:0|[1-9]\d?)$/.test(index)||Number(index)>=limit)return json({error:'Not found'},404);const image=await uploads.get('uploads/'+id+'/mockups/'+index+'.jpg',{type:'arrayBuffer',consistency:'strong'});return image?new Response(image,{headers:{'Content-Type':'image/jpeg','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}}):json({error:'Not ready'},404);}
  if(req.method==='GET'&&!kind&&!action)return json({phase:a.phase,stage:a.stage||null,supersededBy:validId(a.supersededBy)?a.supersededBy:null,listingId:a.listingId||null,progress:await progress(a),
    ...(a.phase==='ready_for_approval'&&a.plan&&a.approvalHash?{review:{
     title:a.plan.body.title,description:a.plan.body.description,tags:a.plan.body.tags,
     approvalHash:a.approvalHash,sku:a.plan.identity?.sku||a.plan.sku,quote:a.type==='physical_bundle'?a.plan.quote:null,
     imageUrls:Array.from({length:a.type==='digital'?Math.min(a.previewCount||0,ETSY_LISTING_IMAGE_LIMIT):4},(_,i)=>'/poster/uploads/'+id+'/mockups/'+i)
    }}:{})});
  let csrf=req.headers.get('x-poster-csrf'),fields;
  if(['approve','retry-trio-prepare','diagnose-trio'].includes(action)&&req.method==='POST'){try{const text=await req.text();if(Buffer.byteLength(text)>4096)throw Error();fields=new URLSearchParams(text);csrf=fields.get('csrf');}catch{return json({error:'Invalid form'},400);}}
  if(!equal(csrf||'',owner.csrf))return json({error:'Request denied'},403);
  if(action==='diagnose-trio'&&req.method==='POST'){
   if(a.type!=='physical_bundle'||a.phase!=='needs_investigation'||a.failureAction!=='prepare')
    return json({error:'Only an existing failed trio preparation can be diagnosed.'},409);
   const key='trio-prepare-audit/'+id,previous=await uploads.get(key,{type:'json',consistency:'strong'});
   const expired=previous?.id===id&&previous.phase==='queued'&&Number.isFinite(previous.queuedAt)&&clock()-previous.queuedAt>=180000;
   if(previous&&!expired)return json({error:'The saved diagnostic is already running or complete. Open its saved report.'},409);
   if(previous){
    const gate=await uploads.setJSON('claims/'+id+'/trio-audit-redrive-once',{id,at:clock()},{onlyIfNew:true});
    if(gate?.modified!==true)return json({error:'The one read-only diagnostic restart was already requested.'},409);
    // The previous worker must not have completed between the first read and
    // the redrive claim. No seller or supplier write is part of this action.
    const latest=await uploads.get(key,{type:'json',consistency:'strong'});
    if(latest?.phase!=='queued'||latest.queuedAt!==previous.queuedAt)
     return json({error:'The original diagnostic changed. Refresh its report; no new diagnostic was dispatched.'},409);
    await uploads.setJSON(key,{...previous,phase:'queued',queuedAt:clock(),redriveCount:1});
   }else{
    const claim=await uploads.setJSON(key,{id,phase:'queued',queuedAt:clock()},{onlyIfNew:true});
    if(claim?.modified!==true)return json({error:'This trio already has a read-only diagnostic. Refresh its saved report.'},409);
   }
   try{await dispatch(id,'trio_prepare_audit');
    return new Response(null,{status:303,headers:{Location:'/poster/upload?id='+id,'Cache-Control':'no-store'}});
   }catch{
    await uploads.setJSON(key,{id,phase:'blocked',stage:'diagnostic_dispatch',reason:'diagnostic_dispatch_uncertain',completedAt:clock()});
    return json({error:'The read-only diagnostic dispatch was not confirmed. The trio was not modified.'},503);
   }
  }
  if(action==='retry-trio-prepare'&&req.method==='POST'){
   try{const {retryFailedTrioPreparation}=await import('./trio-prepare-recovery.mjs');
    await retryFailedTrioPreparation({id,uploads,dispatch,clock});
    return new Response(null,{status:303,headers:{Location:'/poster/upload?id='+id,'Cache-Control':'no-store'}});
   }catch(error){return json({error:String(error?.message||'Trio preparation was not queued').slice(0,250)},409);}
  }
  if(action==='configure'&&req.method==='POST'){
   if(a.type==='physical_bundle')return json({error:'A trio cannot use the single-poster correction form. Inspect its retained bundle record.'},409);
   if(a.phase!=='ready_for_approval'&&!(a.phase==='needs_investigation'&&a.failureAction==='prepare'&&!a.listingId))return json({error:'Only prepared details or a failed validation can be corrected; merchant failures need investigation'},409);
   try{const text=await req.text();if(Buffer.byteLength(text)>20000)throw Error('Details too large');const body=JSON.parse(text),type=a.type||'physical';
    let verifiedSectionTitles=PRINT_SECTIONS;
    if(type==='physical')try{verifiedSectionTitles=(await activeShopSections()).sections.map(x=>x.title);}catch{}
    const existingPrintSizes=type==='physical'&&(a.updateProductId||a.phase==='ready_for_approval')
     ? a.metadata?.printSizes||approvedPrintSizes(a.plan) : undefined;
    const metadata=productMetadata(body.metadata,a.filename,type,verifiedSectionTitles,existingPrintSizes),revision=newId();
    await uploads.setJSON(assetKey(revision),{...a,phase:'preparing',plan:null,approvalHash:null,productId:a.productId||id,metadata,chunks:a.archiveKey||a.masterKey?0:a.chunks,reuseChunkId:a.reuseChunkId||id,reusePreviewKeys:a.reusePreviewKeys||Array.from({length:a.sourcePreviewCount??a.previewCount??0},(_,i)=>'uploads/'+id+'/preview-input/'+i+'.jpg'),createdAt:clock(),...(a.type==='digital'?{reuseArchiveKey:a.archiveKey}:{reuseMasterKey:a.masterKey})},{onlyIfNew:true});await uploads.setJSON(assetKey(id),{...a,phase:'superseded',supersededBy:revision});await recordRevision(uploads,revision);await dispatch(revision,'prepare');return json({id:revision,phase:'preparing'},202);
   }catch(error){return json({error:error.message||'Invalid product details'},400);}
  }
  if(kind==='preview-input'&&req.method==='PUT'){
   if(a.type!=='digital'||a.phase!=='uploading'||Number(index)>=a.previewCount||Number(req.headers.get('content-length')||0)>CHUNK_BYTES)return json({error:'Invalid preview'},400);
   const bytes=await req.arrayBuffer();if(bytes.byteLength>CHUNK_BYTES||bytes.byteLength<3)return json({error:'Invalid preview'},400);const key='uploads/'+id+'/preview-input/'+index+'.jpg',saved=await uploads.set(key,bytes,{onlyIfNew:true});if(!saved?.modified){const prior=await uploads.get(key,{type:'arrayBuffer',consistency:'strong'});if(!prior||hashBytes(prior)!==hashBytes(bytes))return json({error:'Preview already exists with different content'},409);}return json({stored:true});
  }
  if(kind==='chunks'&&req.method==='PUT'){
   const i=Number(index),expected=Math.min(CHUNK_BYTES,a.bytes-i*CHUNK_BYTES);if(a.phase!=='uploading'||!Number.isSafeInteger(i)||i>=a.chunks||expected<=0||Number(req.headers.get('content-length')||0)>CHUNK_BYTES)return json({error:'Invalid chunk'},400);
   const bytes=await req.arrayBuffer();if(bytes.byteLength!==expected)return json({error:'Chunk size mismatch'},400);
   const key='uploads/'+id+'/chunks/'+i,result=await uploads.set(key,bytes,{onlyIfNew:true});if(result?.modified!==true){const prior=await uploads.get(key,{type:'arrayBuffer',consistency:'strong'});if(!prior||hashBytes(prior)!==hashBytes(bytes))return json({error:'Chunk already exists with different content'},409);}return json({stored:true});
  }
  if(action==='finish'&&req.method==='POST'){
   if(a.phase!=='uploading')return json({error:'Upload already submitted'},409);
   if(a.storeOnly===true){
    try{return json(await finishStoredPoster({uploads,id,clock}),201);}
    catch(error){return json({error:String(error.message||'Private storage could not be verified').slice(0,190)},409);}
   }
   if(a.bundleCompanions){
    const keys=new Set();
    for await(const page of uploads.list({prefix:'uploads/'+id+'/bundle-companions/',paginate:true}))for(const b of page.blobs)keys.add(b.key);
    if(a.bundleCompanions.flatMap(m=>bundleCompanionKeys(m,id,CHUNK_BYTES)).some(key=>!keys.has(key)))return json({error:'Resume the three private companion uploads before finishing this bundle'},409);
   }
   const claim=await uploads.setJSON('claims/'+id+'/prepare',{at:clock()},{onlyIfNew:true});if(claim?.modified!==true)return json({error:'Upload already submitted'},409);
   await uploads.setJSON(assetKey(id),{...a,phase:'preparing'});await recordRevision(uploads,id);await dispatch(id,'prepare');return json({phase:'preparing'},202);
  }
  if(action==='approve'&&req.method==='POST'){
   const current=await uploads.get(recordKey(a.productId||id),{type:'json',consistency:'strong'});if(current?.pendingRevision&&current.pendingRevision!==id)return json({error:'This review was superseded. Open the current product revision.'},409);
   if(env('POSTER_PUBLICATION_ENABLED')!=='true')return json({error:'Live publication is not enabled yet'},409);
   if(a.phase!=='ready_for_approval'||!equal(fields.get('approvalHash')||'',a.approvalHash))return json({error:'Approval expired or already used'},409);
   const publicCompanionApproved=companionRequested(a,fields);
   if(publicCompanionApproved){try{await queueCompanionRequest({uploads,id,asset:a,clock});}catch{return json({error:'Could not save exact companion request; no Etsy publication started.'},409);}}
   const claim=await uploads.setJSON('claims/'+id+'/publish',{approvalHash:a.approvalHash,at:clock(),...(publicCompanionApproved?{publicCompanionApproved:true}:{})},{onlyIfNew:true});if(claim?.modified!==true)return json({error:'Approval already used'},409);
   await uploads.setJSON(assetKey(id),{...a,phase:'publishing',approvedAt:clock()});await recordRevision(uploads,id);await dispatch(id,'publish',a.approvalHash);
   if(req.headers.get('accept')?.includes('application/json'))return json({id,phase:'publishing'},202);
   return new Response(null,{status:303,headers:{Location:'/poster/upload?id='+id,'Cache-Control':'no-store'}});
  }
  return json({error:'Method not allowed'},405);
 };
}
