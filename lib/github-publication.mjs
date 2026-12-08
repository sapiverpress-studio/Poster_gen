import {workerFailure,safeWorkerStage,catalogueFailure} from './worker-diagnostics.mjs';
import {POSTER_DIMENSION_ERROR} from '../public/poster-print-format.mjs';
import {recordRevision,recordKey} from './product-records.mjs';
import {flattenTaxonomy} from './product-metadata.mjs';
import {etsySetup,ETSY_SCOPES} from './etsy-oauth.mjs';
import {seal,unseal} from './oauth.mjs';
import {createEtsySession} from './etsy-session.mjs';
import {verifiedSapiverPrintsShop} from './etsy-shop-response.mjs';
import {snapshotFromEtsy} from './etsy-section-snapshot.mjs';
import {executeVisibilityPlan,visibilityKey} from './catalogue-visibility.mjs';
import {executeA3Removal,sizeChangeKey} from './catalogue-sizes.mjs';
export async function runGithubJobs({jobs,queue,uploads,etsyStore,env,request=fetch,prepare,publish,prepareDigital,publishDigital,clock=()=>Date.now(),runId}){
 const client=createEtsySession({store:etsyStore,config:etsySetup(env),request,clock});let completed=0,skipped=0;const failures=[];let catalogueChecked=false,cataloguePhase='not_checked',catalogueCount=null,catalogueDiagnostic=null;
 async function refreshCatalogue({audit=false}={}){
  let stage='seller_connection';
  catalogueCount=null;catalogueDiagnostic=null;
  try{
   const seller=await client.session(),listings=[];
   let sectionSnapshot,verifiedAudit;
   if(audit){
    // The audit uses one seller-authenticated snapshot. The public active
    // list used for ordinary poster references must not gate this read.
    const {auditShopCatalogue,reconcileCatalogueProductStates}=await import('./shop-catalogue-audit.mjs');
    const source=await auditShopCatalogue({client,uploads,clock,onStage:value=>{stage=value;}});
    stage='validate_sections';
    sectionSnapshot=snapshotFromEtsy({shopId:seller.shop_id,result:{results:source.sections},clock});
    for(const item of source.listings){
     if(item.type!=='physical'||!['active','draft','inactive'].includes(item.state))continue;
     const prefix=item.state==='active'?'':item.state==='draft'?'[Draft] ':'[Inactive] ';
     listings.push({listing_id:item.id,shop_id:seller.shop_id,listing_type:'physical',state:item.state,title:prefix+item.title});
    }
    stage='supplier_checks';
    const {checkLegacySupplier}=await import('./legacy-supplier-audit.mjs');
    const checked=await checkLegacySupplier({listings:source.listings.filter(x=>x.type==='physical'),apiKey:env('SHRIMP_APIKEY'),request});
    const byId=new Map(checked.map(x=>[x.id,x]));
    const inspected=source.listings.map(x=>x.type==='digital'?x:byId.get(x.id)||x);
    verifiedAudit={...source,listings:inspected,summary:{...source.summary,supplierFound:inspected.filter(x=>x.supplierCheck==='product_found').length,supplierNotFound:inspected.filter(x=>x.supplierCheck==='not_found').length,supplierUnavailable:inspected.filter(x=>['lookup_unavailable','sku_ambiguous','response_mismatch','supplier_incomplete'].includes(x.supplierCheck)).length}};
    stage='reconcile_local_records';
    await reconcileCatalogueProductStates({uploads,audit:verifiedAudit});
   }else{
    stage='reference_listings';
    // The established Sapiver Etsy uploader uses Etsy's /listings/active route.
    // Page through active inventory rather than losing references after page 1.
    for(const state of ['active','draft','inactive'])for(let offset=0;offset<1000;offset+=100){
     const path=state==='active'?'/shops/'+seller.shop_id+'/listings/active':'/shops/'+seller.shop_id+'/listings';
     const refs=await client.api(path+'?'+new URLSearchParams({...(state==='active'?{}:{state}),limit:'100',offset:String(offset)}));
     if(!Array.isArray(refs?.results)||refs.results.length>100)throw Error('Etsy catalogue response invalid');
     for(const l of refs.results){
      if(l.shop_id===seller.shop_id&&l.state===state&&(l.listing_type==='physical'||l.type==='physical')&&Number.isSafeInteger(l.listing_id)&&l.listing_id>0){
       if(listings.some(entry=>entry.listing_id===l.listing_id))throw Error('Etsy catalogue duplicate listing ID');
       listings.push({listing_id:l.listing_id,shop_id:l.shop_id,listing_type:'physical',state,title:(state==='active'?'':state==='draft'?'[Draft] ':'[Inactive] ')+l.title});
      }
     }
     if(refs.results.length<100)break;
     if(offset===900)throw Error('Etsy catalogue pagination exceeds safe limit');
    }
    stage='read_sections';
    const liveSections=await client.api('/shops/'+seller.shop_id+'/sections');
    stage='validate_sections';
    sectionSnapshot=snapshotFromEtsy({shopId:seller.shop_id,result:liveSections,clock});
   }
   stage='save_catalogue';
   await uploads.setJSON('template/sections',sectionSnapshot);
   await uploads.setJSON('template/catalog',{shopId:seller.shop_id,listings,updatedAt:clock()});
   if(verifiedAudit){
    await uploads.setJSON('catalogue/audit',verifiedAudit);
    await uploads.setJSON('catalogue/audit-status',{phase:'available',checkedAt:clock(),summary:verifiedAudit.summary});
   }
   catalogueCount=listings.length;cataloguePhase=listings.length?'available':'empty';
  }catch(error){
   catalogueDiagnostic=catalogueFailure(stage,error);
   if(audit)await uploads.setJSON('catalogue/audit-status',{phase:'needs_investigation',checkedAt:clock(),diagnostic:catalogueDiagnostic});
   const message=String(error?.message||'');
   cataloguePhase=message==='Etsy seller connection required'?'seller_consent_required':
    message==='Invalid Etsy seller connection'?'seller_consent_invalid':
    message.includes('refresh')?'seller_refresh_error':'etsy_api_unavailable';
  }
  // No job is marked complete before the safely classified result is saved.
  await uploads.setJSON('template/catalog-status',{phase:cataloguePhase,...(catalogueCount===null?{}:{count:catalogueCount}),checkedAt:clock()});
  catalogueChecked=true;
 }


 async function verifyPendingSeller(job){
  if(! /^oauth-status\/[A-Za-z0-9_-]+$/.test(job.statusKey||'')||job.pendingKey!=='oauth-pending/'+job.statusKey.slice('oauth-status/'.length))throw Error('Invalid pending Etsy verification');
  const cfg=etsySetup(env),blob=await etsyStore.get(job.pendingKey,{type:'text',consistency:'strong'});
  if(!blob)throw Error('Missing pending Etsy grant');
  let pending=unseal(blob,cfg.secret,'etsy-pending-grant');
  const granted=new Set(String(pending?.scope||'').split(/\s+/));
  if(! /^([1-9][0-9]*)$/.test(pending?.user_id||'')||!String(pending.access_token||'').startsWith(pending.user_id+'.')||!String(pending.refresh_token||'').startsWith(pending.user_id+'.')||ETSY_SCOPES.split(' ').some(scope=>!granted.has(scope)))throw Error('Invalid pending Etsy grant');
  if(!Number.isFinite(pending.expires_at)||pending.expires_at<=clock()+120000){
   const refresh=await request('https://api.etsy.com/v3/public/oauth/token',{method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'refresh_token',client_id:cfg.clientId,refresh_token:pending.refresh_token}).toString()});
   if(!refresh.ok)throw Error('Etsy pending grant refresh unavailable');
   const token=await refresh.json(),perms=new Set(String(token.scope||'').split(/\s+/));
   if(!String(token.access_token||'').startsWith(pending.user_id+'.')||!String(token.refresh_token||'').startsWith(pending.user_id+'.')||token.token_type?.toLowerCase()!=='bearer'||!Number.isFinite(token.expires_in)||token.expires_in<=0||ETSY_SCOPES.split(' ').some(scope=>!perms.has(scope)))throw Error('Etsy pending grant refresh invalid');
   pending={...pending,access_token:token.access_token,refresh_token:token.refresh_token,scope:token.scope,expires_at:clock()+token.expires_in*1000};
  }
  const response=await request('https://openapi.etsy.com/v3/application/users/'+pending.user_id+'/shops',{method:'GET',redirect:'error',signal:AbortSignal.timeout(15000),headers:{'x-api-key':cfg.clientId+':'+cfg.sharedSecret,Authorization:'Bearer '+pending.access_token,Accept:'application/json'}});
  if(!response.ok)throw Error('Etsy shop verification unavailable');
  const shop=verifiedSapiverPrintsShop(await response.json(),pending.user_id);
  // An older delayed OAuth job must never replace a newer verified connection.
  const previous=await etsyStore.get('primary',{type:'text',consistency:'strong'});
  if(previous){const old=unseal(previous,cfg.secret,'etsy-stored-tokens');if(Number(old.connected_at)>Number(pending.connected_at))throw Error('Stale pending Etsy grant');}
  const record={...pending,shop_id:shop.shop_id,shop_name:shop.shop_name,connected_at:pending.connected_at};
  await etsyStore.set('primary',seal(record,cfg.secret,'etsy-stored-tokens'));
  await etsyStore.setJSON(job.statusKey,{phase:'complete',at:clock()});
 }

 for(const job of jobs){
  if(! /^jobs\/[A-Za-z0-9_-]{32}$/.test(job.key)||!['oauth','prepare','publish','catalog','seo_audit','seo_current_audit','seo_current_apply','visibility','sizes','woodland_two_setup','streak_section','trio_section','streak_audit','trio_frame_audit','trio_frame_apply','trio_prepare_audit','shipping_preview','shipping_apply','lead_images_preview','lead_images_apply','lead_images_reconcile'].includes(job.action)||job.phase!=='queued')continue;
  const saved=await queue.get(job.key,{type:'json',consistency:'strong'});if(saved?.phase!=='queued'||JSON.stringify(saved)!==JSON.stringify(Object.fromEntries(Object.entries(job).filter(([k])=>k!=='key')))){skipped++;continue;}
  const claim=await queue.setJSON(job.key.replace('jobs/','claims/'),{at:clock()},{onlyIfNew:true});if(claim?.modified!==true){skipped++;continue;}
  await queue.setJSON(job.key,{...saved,phase:'running',startedAt:clock()});
  try{
   if(job.action==='oauth'){
    await verifyPendingSeller(job);
   }else if(job.action==='catalog'){
    await refreshCatalogue({audit:true});
   }else if(job.action==='streak_section'){
    const key='streak-section/status';
    const current=await uploads.get(key,{type:'json',consistency:'strong'});
    if(current?.phase!=='queued'||current?.id!==job.id)throw Error('Streak section job has no matching owner request');
    const {createStreakSectionThroughEtsyApi}=await import('./streak-section-api.mjs');
    const result=await createStreakSectionThroughEtsyApi({client,uploads,etsyStore,clock});
    await uploads.setJSON(key,{...result,id:job.id});
   }else if(job.action==='trio_section'){
    const key='trio-section/status';
    const current=await uploads.get(key,{type:'json',consistency:'strong'});
    if(current?.phase!=='queued'||current?.id!==job.id)throw Error('No matching owner Trio Collection section request');
    const {createTrioCollectionSectionThroughEtsyApi}=await import('./streak-section-api.mjs');
    const result=await createTrioCollectionSectionThroughEtsyApi({client,uploads,etsyStore,clock});
    await uploads.setJSON(key,{...result,id:job.id});
   }else if(job.action==='streak_audit'){
    const key='streak-publishing/status';
    const current=await uploads.get(key,{type:'json',consistency:'strong'});
    if(current?.phase!=='queued'||current?.id!==job.id)throw Error('No matching approved The Blame seller audit request');
    const {inspectOriginalBlamePublication}=await import('./streak-publishing-reconcile.mjs');
    const result=await inspectOriginalBlamePublication({uploads,etsyStore,client,env,request});
    await uploads.setJSON(key,{...result,id:job.id,checkedAt:clock()});
   }else if(job.action==='shipping_preview'||job.action==='shipping_apply'){
    const key='catalogue/international-migration';
    const state=await uploads.get(key,{type:'json',consistency:'strong'});
    if(state?.id!==job.id||! /^[A-Za-z0-9_-]{32}$/.test(job.id||''))
      throw Error('No matching saved international delivery request');
    const migration=await import('./international-shipping-migration.mjs');
    if(job.action==='shipping_preview'){
      if(state.phase!=='preview_queued')throw Error('Shipping preview request no longer pending');
      const plan=await migration.previewInternationalMigration({client});
      const first=await uploads.get('catalogue/international-first-verified',{type:'json',consistency:'strong'});
      // Only after the original UK-only batch has cleared, reconcile Etsy's
      // current shipping profile with the per-listing verified write receipts.
      // This distinguishes the two original exceptions from 47 migrated items.
      const exceptionsReport=plan.numberToUpdate===0?
        await (await import('./international-shipping-exceptions.mjs'))
          .auditInternationalDeliveryExceptions({client,store:uploads,clock}):null;
      await uploads.setJSON(key,{id:job.id,phase:'ready',plan,firstVerified:first?.phase==='verified',
        exceptionsReport,checkedAt:clock(),createdAt:state.createdAt});
    }else{
      if(state.phase!=='apply_queued'||!['first','remaining','all','streak_trios'].includes(state.scope)||
         !state.plan||state.plan.approvalHash!==state.approvalHash||
         !Number.isFinite(state.approvedAt)||clock()-state.approvedAt>10*60*1000)
        throw Error('International delivery owner approval is absent or expired');
      if(state.scope==='remaining'){
       const first=await uploads.get('catalogue/international-first-verified',{type:'json',consistency:'strong'});
       if(first?.phase!=='verified'||first.shopId!==state.plan.shopId)
        throw Error('A first-listing international update must be verified before the remaining batch');
      }
      if(state.scope==='streak_trios'){
       if(state.plan?.numberToUpdate!==0||state.plan?.targetId!==319546214912||
          state.exceptionsReport?.exceptionCount!==2)
        throw Error('The two Streak listing exclusions have changed');
       const result=await migration.repairStreakTrioShipping({
        client,store:uploads,approved:true,
        enabled:env('POSTER_INTERNATIONAL_MIGRATION_ENABLED')==='true',clock});
       await uploads.setJSON(key,{...state,phase:'complete',
        exceptionsReport:null,finishedAt:clock(),result});
      }else if(state.scope==='all'){
       const result=await migration.applyAllInternationalMigration({client,store:uploads,
        plan:state.plan,approvalHash:state.approvalHash,
        approved:true,enabled:env('POSTER_INTERNATIONAL_MIGRATION_ENABLED')==='true',
        selectedListingId:state.selectedListingId,clock,
        onFirstVerified:async first=>uploads.setJSON('catalogue/international-first-verified',
          {phase:'verified',...first})});
       await uploads.setJSON(key,{...state,phase:'complete',finishedAt:clock(),result});
      }else{
       const result=await migration.applyInternationalMigration({client,store:uploads,plan:state.plan,
        approvalHash:state.approvalHash,approved:true,enabled:env('POSTER_INTERNATIONAL_MIGRATION_ENABLED')==='true',
        limit:state.scope==='first'?1:state.plan.candidates.length,
        selectedListingId:state.scope==='first'?state.selectedListingId:null,clock});
       if(state.scope==='first'){
        await uploads.setJSON('catalogue/international-first-verified',
         {phase:'verified',shopId:state.plan.shopId,listingId:state.selectedListingId,verifiedAt:clock()});
       }
       await uploads.setJSON(key,{...state,phase:state.scope==='first'?'first_verified':'complete',
        finishedAt:clock(),result});
      }
    }
   }else if(job.action==='trio_frame_audit'||job.action==='trio_frame_apply'){
    const saved=await uploads.get('trio-frame-jobs/'+job.id,{type:'json',consistency:'strong'});
    const expected=job.action==='trio_frame_audit'?'prepare':'apply';
    if(saved?.phase!=='queued'||saved.action!==expected||! /^[A-Za-z0-9_-]{32}$/.test(saved.id||''))
     throw Error('No matching owner-approved existing trio frame job');
    const mod=await import('./collection-bundle-publication.mjs');
    const result=expected==='prepare'?
     await mod.prepareExistingTrioFrames({id:saved.id,uploads,client,env,request,clock}):
     await mod.applyExistingTrioFrames({id:saved.id,uploads,client,env,request,clock});
    await uploads.setJSON('trio-frame-jobs/'+job.id,{...saved,phase:'complete',result,checkedAt:clock()});
   }else if(job.action==='woodland_two_setup'){
    const {processWoodlandTwo}=await import('./woodland-two-worker.mjs');
    await processWoodlandTwo({id:job.id,uploads,client,env,request,clock});
   }else if(job.action==='visibility'){
    const state=await uploads.get(visibilityKey(job.id),{type:'json',consistency:'strong'});
    const result=await executeVisibilityPlan({client,uploads,plan:state?.plan,id:job.id,clock});
    if(result.phase!=='complete')throw Error('Etsy listing change needs manual investigation');
   }else if(job.action==='sizes'){
    const state=await uploads.get(sizeChangeKey(job.id),{type:'json',consistency:'strong'});
    const result=await executeA3Removal({client,uploads,plan:state?.plan,id:job.id,clock});
    if(result.phase!=='complete')throw Error('Etsy inventory requires manual investigation');
   }else if(job.action==='lead_images_preview'){
    const {LEAD_STATE,prepareArtworkFirstAudit}=await import('./etsy-artwork-first.mjs');
    const state=await uploads.get(LEAD_STATE,{type:'json',consistency:'strong'});
    if(state?.phase!=='preview_queued'||state.id!==job.id)throw Error('Unmatched Etsy artwork preview request');
    await prepareArtworkFirstAudit({client,uploads,id:job.id,clock});
   }else if(job.action==='lead_images_apply'){
    const {applyArtworkFirstAudit}=await import('./etsy-artwork-first.mjs');
    await applyArtworkFirstAudit({client,uploads,id:job.id,clock});
   }else if(job.action==='lead_images_reconcile'){
    const {reconcileArtworkFirstAudit}=await import('./etsy-artwork-reconcile.mjs');
    await reconcileArtworkFirstAudit({client,uploads,id:job.id,clock});
   }else if(job.action==='trio_prepare_audit'){
    const key='trio-prepare-audit/'+job.id;
    const saved=await uploads.get(key,{type:'json',consistency:'strong'});
    if(saved?.phase!=='queued'||saved?.id!==job.id)
     throw Error('No matching owner-requested read-only trio diagnostic');
    const {diagnoseFailedTrioPreparation}=await import('./collection-bundle-publication.mjs');
    const diagnostic=await diagnoseFailedTrioPreparation({id:job.id,uploads,client,env,request,clock});
    await uploads.setJSON(key,{id:job.id,...diagnostic,completedAt:clock()});
   }else if(job.action==='seo_current_audit'){
    const {prepareCurrentSeoAudit}=await import('./etsy-current-seo.mjs');
    await prepareCurrentSeoAudit({client,uploads,id:job.id,clock});
   }else if(job.action==='seo_current_apply'){
    const {applyCurrentSeoApproval}=await import('./etsy-current-seo.mjs');
    await applyCurrentSeoApproval({client,uploads,id:job.id,clock});
   }else if(job.action==='seo_audit'){
    const {prepareSeoAudit}=await import('./catalogue-seo.mjs');
    const {seoProposals}=await import('./seo-proposals.mjs');
    const review=await prepareSeoAudit({client,uploads,manifest:seoProposals,clock});
    await uploads.setJSON('seo/audit-status',{phase:'available',batch:review.batch,checkedAt:clock(),count:review.rows.length});
   }else{
    if(! /^[A-Za-z0-9_-]{32}$/.test(job.id))throw Error('Invalid task');
    const state=await uploads.get('uploads/'+job.id+'/state',{type:'json',consistency:'strong'});
    if(job.action==='prepare'){const product=await uploads.get(recordKey(state?.productId||job.id),{type:'json',consistency:'strong'});if(product?.pendingRevision&&product.pendingRevision!==job.id)throw Error('Product review superseded');if(state?.phase!=='preparing')throw Error('Not ready');await uploads.setJSON('uploads/'+job.id+'/state',{...state,stage:state.stage&&state.stage!=='queued'?state.stage:'starting',updatedAt:clock(),...(/^\d+$/.test(String(runId||''))?{workerRunId:String(runId)}:{})});await (state.type==='physical_bundle'?(await import('./collection-bundle-publication.mjs')).prepareCollectionBundle:state.type==='digital'?prepareDigital:prepare)({id:job.id,uploads,client,env,request,clock});const ready=await uploads.get('uploads/'+job.id+'/state',{type:'json',consistency:'strong'});if(state.type!=='digital'&&ready.referenceListingId){const settings=await uploads.get('template/settings',{type:'json',consistency:'strong'});await uploads.setJSON('template/settings',{...(settings||{}),referenceListingId:ready.referenceListingId});}}
    else{
     const approval=await uploads.get('claims/'+job.id+'/publish',{type:'json',consistency:'strong'});
     if(state?.phase!=='publishing'||!Number.isFinite(state.approvedAt)||approval?.approvalHash!==job.approvalHash||state.approvalHash!==job.approvalHash)throw Error('No owner approval');
     await (state.type==='physical_bundle'?(await import('./collection-bundle-publication.mjs')).publishCollectionBundle:state.type==='digital'?publishDigital:publish)({id:job.id,approvalHash:job.approvalHash,uploads,etsyStore,client,env,request,clock});
    }
   }
   await queue.setJSON(job.key,{phase:'complete',action:job.action,id:job.id||null,completedAt:clock()});completed++;
  }catch(error){
   failures.push({action:job.action,...workerFailure(error)});
   // Retain the claim after any ambiguous outcome. Never repeat merchant writes.
   await queue.setJSON(job.key,{phase:'needs_investigation',action:job.action,id:job.id||null,failedAt:clock()});
   if(['lead_images_preview','lead_images_apply','lead_images_reconcile'].includes(job.action)){
    const {LEAD_STATE}=await import('./etsy-artwork-first.mjs');
    const state=await uploads.get(LEAD_STATE,{type:'json',consistency:'strong'});
    if(state?.id===job.id||state?.applyId===job.id||state?.reconcileId===job.id)
     await uploads.setJSON(LEAD_STATE,{...state,phase:'needs_investigation',notice:'Artwork image job did not finish. Inspect Etsy image ranks before another attempt.',updatedAt:clock()});
   }
   if(job.action==='visibility'){
    const key=visibilityKey(job.id),old=await uploads.get(key,{type:'json',consistency:'strong'});
    if(old&&old.phase!=='complete'&&old.phase!=='needs_investigation')await uploads.setJSON(key,{...old,phase:'needs_investigation',failedAt:clock(),reason:'Etsy update not verified. No automatic retry.'});
   }
   if(job.action==='sizes'){
    const key=sizeChangeKey(job.id),state=await uploads.get(key,{type:'json',consistency:'strong'});
    if(state&&state.phase!=='complete'&&state.phase!=='needs_investigation')await uploads.setJSON(key,{...state,phase:'needs_investigation',failedAt:clock(),reason:'Etsy inventory not verified. No automatic retry.'});
   }
   if(job.action==='trio_frame_audit'||job.action==='trio_frame_apply'){
    const saved=await uploads.get('trio-frame-jobs/'+job.id,{type:'json',consistency:'strong'});
    if(saved&& /^[A-Za-z0-9_-]{32}$/.test(saved.id||'')){
     const key='trio-frames/'+saved.id,old=await uploads.get(key,{type:'json',consistency:'strong'});
     if(old&&old.phase!=='complete')
      await uploads.setJSON(key,{...old,phase:'needs_investigation',at:clock(),
       notice:'Trio frame audit or in-place Etsy write was not verified. Do not retry blindly.'});
    }
   }
   if(job.action==='streak_audit'){
    const key='streak-publishing/status',old=await uploads.get(key,{type:'json',consistency:'strong'});
    if(old?.id===job.id&&old.phase==='queued')
     await uploads.setJSON(key,{phase:'needs_investigation',id:job.id,checkedAt:clock(),notice:'Read-only The Blame seller/supplier audit was interrupted. No merchant changes attempted.'});
   }
   if(job.action==='streak_section'){
    const key='streak-section/status',old=await uploads.get(key,{type:'json',consistency:'strong'});
    if(old?.id===job.id)await uploads.setJSON(key,{phase:'needs_investigation',id:job.id,checkedAt:clock(),notice:'Etsy section write could not be verified; do not submit a second request.'});
   }
   if(job.action==='trio_section'){
    const key='trio-section/status',old=await uploads.get(key,{type:'json',consistency:'strong'});
    if(old?.id===job.id)await uploads.setJSON(key,{phase:'needs_investigation',id:job.id,checkedAt:clock(),notice:'Trio Collection Etsy section result uncertain; do not submit a second request.'});
   }
   if(job.action==='shipping_preview'||job.action==='shipping_apply'){
    const key='catalogue/international-migration';
    const old=await uploads.get(key,{type:'json',consistency:'strong'});
    if(old?.id===job.id)await uploads.setJSON(key,{...old,phase:job.action==='shipping_preview'?'preview_failed':'needs_investigation',
      finishedAt:clock(),notice:job.action==='shipping_preview'?
       'Read-only Etsy delivery preview was interrupted; no listing was changed.':
       'Etsy shipping update was not verified. Inspect the exact listing before retrying.'});
   }
   if(job.action==='seo_current_audit'){
    const {CURRENT_SEO}=await import('./etsy-current-seo.mjs');
    const old=await uploads.get(CURRENT_SEO,{type:'json',consistency:'strong'});
    if(old?.id===job.id)await uploads.setJSON(CURRENT_SEO,{...old,phase:'needs_investigation',notice:'Current Etsy SEO audit failed; no listings changed',checkedAt:clock()});
   }
   if(job.action==='seo_current_apply'){
    const {markCurrentSeoFailure}=await import('./etsy-current-seo.mjs');
    await markCurrentSeoFailure({uploads,id:job.id,clock});
   }
   if(job.action==='seo_audit')await uploads.setJSON('seo/audit-status',{phase:'needs_investigation',checkedAt:clock(),reason:'seller_audit_failed'});
   if(job.action==='woodland_two_setup'&&/^[A-Za-z0-9_-]{32}$/.test(job.id||'')){
    const k='woodland-request/'+job.id,old=await uploads.get(k,{type:'json',consistency:'strong'});
    if(old)await uploads.setJSON(k,{...old,phase:'needs_investigation',stage:'stopped_safely',
     notice:'Live supplier verification incomplete. Retained IDs require review; do not create a second request.'});
   }
   if(job.action==='trio_prepare_audit'&& /^[A-Za-z0-9_-]{32}$/.test(job.id||'')){
    const key='trio-prepare-audit/'+job.id;
    const old=await uploads.get(key,{type:'json',consistency:'strong'});
    if(old?.id===job.id)await uploads.setJSON(key,{id:job.id,phase:'blocked',stage:'diagnostic_worker',reason:'diagnostic_worker_failed',completedAt:clock()});
   }
   if(job.action==='oauth'&& /^oauth-status\/[A-Za-z0-9_-]+$/.test(job.statusKey||''))await etsyStore.setJSON(job.statusKey,{phase:'needs_investigation'});
   if(!['seo_audit','seo_current_audit','seo_current_apply','visibility','sizes','woodland_two_setup','streak_section','trio_section','streak_audit','trio_frame_audit','trio_frame_apply','trio_prepare_audit','shipping_preview','shipping_apply','lead_images_preview','lead_images_apply','lead_images_reconcile'].includes(job.action)&&job.id&& /^[A-Za-z0-9_-]{32}$/.test(job.id)){const state=await uploads.get('uploads/'+job.id+'/state',{type:'json',consistency:'strong'});failures.at(-1).stage=safeWorkerStage(state?.stage);if(state)await uploads.setJSON('uploads/'+job.id+'/state',{...state,phase:'needs_investigation',failureAction:job.action,failureCode:safeProductFailure(error),failedAt:clock(),updatedAt:clock()});const product=await uploads.get(recordKey(state?.productId||job.id),{type:'json',consistency:'strong'});if(!product?.pendingRevision||product.pendingRevision===job.id)await recordRevision(uploads,job.id);}
  }
 }
 try{const taxonomy=await client.api('/seller-taxonomy/nodes');await uploads.setJSON('template/taxonomy',{nodes:flattenTaxonomy(taxonomy.results),updatedAt:clock()});}catch{}
 if(!catalogueChecked)await refreshCatalogue();
 return {completed,skipped,failures,cataloguePhase,...(catalogueDiagnostic?{catalogueDiagnostic}:{})};
}

function safeProductFailure(error){
 // Exact/anchored trio preparation failures are safe to show to the studio owner.
 // Never display raw provider response bodies or arbitrary exception text.
 const cause=String(error?.message||'');
 const trioFailures=[
  [/^All three poster products must be published and supplier-verified first$/, 'A source poster is not verified as published and available at PrintShrimp. Check the three existing singles; no new trio was created.'],
  [/^Existing source Etsy listing unavailable$/, 'One source poster could not be verified as an active Etsy listing. The existing listings were not altered.'],
  [/^Poster identity changed since ZIP review$/, 'An individual poster or its SKU changed since the trio was reserved. Inspect the original three listings.'],
  [/^Trio source has (?:no unambiguous|ambiguous) /, 'The framed trio cannot verify exactly one Etsy price for each finish. Check the individual size/frame variations.'],
  [/^Trio source .* GBP price unverified$/, 'A frame variation has no verified GBP price. The trio was not created.'],
  [/^Framed trio requires three verified framed Etsy singles; no framed bundle created$/, 'The frame choices could not be verified for all three original posters. The individual listings remain separate.'],
  [/^Cannot identify one unframed /, 'Could not verify an unframed price for one original poster. Inspect Etsy inventory before retrying.'],
  [/^Supplier UK frame prices unavailable$|^PrintShrimp does not quote framed /, 'PrintShrimp did not provide a confirmed framed trio quotation. No bundle was created.'],
  [/^Trio has incompatible Etsy postage or production settings$|^International shipping profile not verified for trio$/, 'The three original posters do not have a verified compatible delivery setup for this trio.'],
  [/^Cannot verify existing PrintShrimp product |^PrintShrimp has no confirmed print artwork at /, 'One original poster could not be confirmed at PrintShrimp. Inspect the existing supplier product; do not create a duplicate.']
 ];
 for(const [pattern,message] of trioFailures)if(pattern.test(cause))return message;
 const diagnostic=workerFailure(error);
 if(diagnostic.reason==='application_validation_failed'&&diagnostic.message)return diagnostic.message;
 if(error?.message==='Etsy request failed'&&Number.isInteger(error.etsyStatus)&&error.etsyStatus>=400&&error.etsyStatus<=599&&['inventory','images','listing','catalogue'].includes(error.etsyOperation)){
  const next=[401,403].includes(error.etsyStatus)?'Check seller authorisation and permissions.':'Inspect the existing draft before retrying; do not create a duplicate.';
  return 'Etsy '+error.etsyOperation+' request failed (HTTP '+error.etsyStatus+'). Saved progress is retained. '+next;
 }
 const text=String(error?.message||'');const known={[POSTER_DIMENSION_ERROR]:POSTER_DIMENSION_ERROR,'PNG must match A-series and meet at least 270 PPI at A3':'Your PNG must use the A-series shape and provide at least 270 PPI at A3. For a 4800-pixel height use about 3394 pixels wide.','Invalid PNG signature':'The uploaded file is not a valid PNG. Export your artwork as PNG and upload that file.','Missing upload chunk':'Part of the saved upload is missing. Upload the original file again.','Upload chunk size mismatch':'Part of the saved upload is incomplete. Upload the original file again.','Upload length mismatch':'The saved upload length is incorrect. Upload the original file again.','Etsy seller connection required':'Connect Etsy before preparing your product.','Invalid Etsy seller connection':'Reconnect the SapiverPrints Etsy account before preparing your product.','Etsy refresh needs investigation or reconnection':'Reconnect Etsy: the saved seller session could not be refreshed.','Etsy request failed':'Etsy rejected a product request. Saved progress and any Etsy draft are retained. Inspect the existing draft before retrying.','Bridge unavailable':'The worker could not access the private product files. Your upload is retained.'};if(known[text])return known[text];if(text.length<=300&&/^(Seller kit|Digital package needs valid|Use a valid ZIP|ZIP |Unsupported customer file|Unsafe archive|Duplicate archive|Archive |Encrypted or unsupported|Invalid or active PDF|Active PDF|SVG |Active SVG|External SVG|Image content|Package needs|An individual file|Include a PNG|Reserved guide|Review and select|Choose the verified category|Selected marketplace|Physical artwork replacement|Physical shop setup|Physical marketplace category|Digital file count|Customer file read-back|Digital listing|Existing listing changed|Duplicate existing shop sections|Etsy shop already|Section creation already|This digital SKU)/.test(text))return text;return 'Processing stopped safely. Check the retained Etsy / PrintShrimp IDs before retrying.';}
