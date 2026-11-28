import {digest,PRODUCT_VERSION} from './product-metadata.mjs';
import {verifyListing,verifyFiles} from './digital-product.mjs';
import {validId,recordKey,recordRevision} from './product-records.mjs';

export const WOODLAND_LISTING_ID=4627729057;
export const WOODLAND_ARCHIVE_HASH='f14d3e95c1c058cbf4ea28bc8bde9734e05d151dd0c0582f9afb4d66dba699ea';
const read={type:'json',consistency:'strong'};
const binary={type:'arrayBuffer',consistency:'strong'};
const equalIds=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&new Set(a).size===a.length&&new Set(b).size===b.length&&a.every(id=>Number.isSafeInteger(id)&&id>0&&b.includes(id));
function check(condition,reason){if(!condition)throw Error(reason);}
export async function recoverWoodlandBook({uploads,etsyStore,client,env,report=()=>{}}){
 const listingId=WOODLAND_LISTING_ID,expected=WOODLAND_ARCHIVE_HASH;
 return recoverExactBook({uploads,etsyStore,client,env,report,listingId,expected});
}
// Kept separately for fixtures; production entry above fixes both identifiers.
export async function recoverExactBook({uploads,etsyStore,client,env,report=()=>{},listingId,expected}){
 check(env('POSTER_PUBLICATION_ENABLED')==='true','publication_disabled');
 let stage='saved_product';
 try{
  const matches=[];
  for await(const page of uploads.list({prefix:'products/',paginate:true}))for(const b of page.blobs){
   const m=/^products\/([A-Za-z0-9_-]{32})\/record$/.exec(b.key);if(!m)continue;
   const p=await uploads.get(b.key,read);if(p?.etsyListingId===listingId)matches.push({p,productId:m[1]});
  }
  check(matches.length===1,'listing_mapping_not_unique');
  const {p,productId}=matches[0],id=p.pendingRevision||p.currentRevision;
  check(validId(id)&&(!p.currentRevision||p.currentRevision===id)&&p.type==='digital','revision_conflict');
  stage='exact_approval';const key='uploads/'+id+'/state',asset=await uploads.get(key,read),approval=await uploads.get('claims/'+id+'/publish',read),revision=await uploads.get('products/'+productId+'/revisions/'+id,read),plan=asset?.plan;
  check(asset?.listingId===listingId&&(asset.productId||id)===productId&&asset.type==='digital'&&asset.sourceKind==='activity-book'&&asset.metadata?.kind==='activity-book'&&['needs_investigation','published'].includes(asset.phase)&&!plan?.previous&&revision?.id===id&&revision.listingId===listingId,'saved_edition_mismatch');
  check(plan?.version===PRODUCT_VERSION&&plan.type==='digital'&&plan.metadata?.kind==='activity-book'&&plan.sourceHash===expected&&asset.sourceHash===expected&&asset.archiveKey==='uploads/'+id+'/original.zip'&&approval?.approvalHash===asset.approvalHash&&digest(plan)===asset.approvalHash,'approval_or_archive_mismatch');
  const reservation=await etsyStore.get('products/'+productId+'/revision/'+id,read),creation=await etsyStore.get('product-create/'+productId,read),identity=await etsyStore.get('digital-identity/'+digest(plan.metadata.sku),read);
  check(reservation?.approvalHash===asset.approvalHash&&creation?.revisionId===id&&identity?.productId===productId&&identity.revisionId===id,'reservation_mismatch');
  stage='archive_and_previews';
  const original=await uploads.get(asset.archiveKey,binary);check(original&&digest(Buffer.from(original))===expected,'original_archive_changed');
  check(Array.isArray(plan.parts)&&plan.parts.length>=1&&plan.parts.length<=5&&Array.isArray(plan.previewHashes)&&plan.previewHashes.length>=1&&plan.previewHashes.length<=10&&Array.isArray(plan.imageAltTexts)&&plan.imageAltTexts.length===plan.previewHashes.length,'invalid_delivery_plan');
  for(let i=0;i<plan.parts.length;i++){const f=plan.parts[i];check(f.key==='uploads/'+id+'/delivery/'+i,'delivery_mapping_changed');const bytes=await uploads.get(f.key,binary);check(bytes&&bytes.byteLength===f.bytes&&digest(Buffer.from(bytes))===f.sha256,'delivery_changed');}
  for(let i=0;i<plan.previewHashes.length;i++){const bytes=await uploads.get('uploads/'+id+'/mockups/'+i+'.jpg',binary);check(bytes&&digest(Buffer.from(bytes))===plan.previewHashes[i],'preview_changed');}
  stage='merchant_readback';
  const seller=await client.session(),shopId=seller.shop_id;
  check(seller.shop_name==='SapiverPrints'&&Number.isSafeInteger(shopId),'wrong_shop');
  const base='/shops/'+shopId+'/listings/'+listingId,sectionResult=await client.api('/shops/'+shopId+'/sections');
  const sections=sectionResult.results?.filter(s=>s.title.trim().toLowerCase()===plan.sectionTitle.toLowerCase())||[];
  check(sections.length===1,'section_not_unique');
  const sectionId=sections[0].shop_section_id;
  async function verify(){
   const listing=await client.api('/listings/'+listingId+'?includes=Images');
   check(listing.listing_id===listingId&&['draft','active'].includes(listing.state),'unexpected_listing');
   verifyListing(listing,plan,shopId,listing.state,sectionId);
   const files=await client.api(base+'/files');verifyFiles(files,plan.parts,listingId);
   check(equalIds(asset.etsyFileIds,files.results.map(f=>f.listing_file_id)),'download_ids_mismatch');
   const photos=await client.api('/listings/'+listingId+'/images');
   check(Array.isArray(photos.results)&&photos.results.length===plan.previewHashes.length,'gallery_count_mismatch');
   const ordered=[...photos.results].sort((a,b)=>a.rank-b.rank),ids=ordered.map(v=>v.listing_image_id);
   check(ordered.every((v,i)=>v.listing_id===listingId&&v.rank===i+1&&v.alt_text===plan.imageAltTexts[i])&&equalIds(ids,listing.images?.map(v=>v.listing_image_id)),'gallery_rank_or_alt_mismatch');
   if(asset.etsyImageIds)check(equalIds(asset.etsyImageIds,ids),'gallery_ids_mismatch');
   check(typeof listing.url==='string'&&new RegExp('^https://(?:www\\.)?etsy\\.com/listing/'+listingId+'(?:/|$)').test(listing.url),'listing_url_mismatch');
   return {listing,ids};
  }
  let current=await verify();report({stage:'verified_existing_draft',listingId,state:current.listing.state,files:plan.parts.length,images:current.ids.length});
  // A previously completed manual activation is reconciled without a merchant write.
  if(current.listing.state==='draft'){
   stage='activate_existing_only';
   await client.api(base,{method:'PATCH',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:'state=active'});
   stage='verify_activation';current=await verify();
   check(current.listing.state==='active','activation_not_confirmed');
  }
  stage='reconcile_saved_revision';const latest=await uploads.get(key,read);
  check(latest?.approvalHash===asset.approvalHash&&latest.listingId===listingId,'revision_changed_during_recovery');
  const now=Date.now();
  await uploads.setJSON(key,{...latest,phase:'published',stage:'complete',updatedAt:now,publishedAt:latest.publishedAt||now,etsyUrl:current.listing.url,etsyImageIds:current.ids,failureCode:null,failureAction:null,failedAt:null});
  await recordRevision(uploads,id);
  const saved=await uploads.get(recordKey(productId),read);
  check(saved?.phase==='published'&&saved.currentRevision===id&&saved.etsyListingId===listingId&&!saved.pendingRevision,'record_reconciliation_failed');
  return {phase:'published',listingId,url:current.listing.url,files:plan.parts.length,images:current.ids.length,publicCompanionApproved:approval.publicCompanionApproved===true};
 }catch(error){report({stage,reason:['listing_mapping_not_unique','revision_conflict','saved_edition_mismatch','approval_or_archive_mismatch','reservation_mismatch','original_archive_changed','invalid_delivery_plan','delivery_mapping_changed','delivery_changed','preview_changed','wrong_shop','section_not_unique','unexpected_listing','download_ids_mismatch','gallery_count_mismatch','gallery_rank_or_alt_mismatch','gallery_ids_mismatch','listing_url_mismatch','activation_not_confirmed','revision_changed_during_recovery','record_reconciliation_failed'].includes(error.message)?error.message:'verification_failed',...(Number.isInteger(error.etsyStatus)?{httpStatus:error.etsyStatus}:{})});throw error;}
}
