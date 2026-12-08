import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import sharp from 'sharp';
import {PDFDocument,PDFName,PDFString} from 'pdf-lib';
import {zipFiles,inspectArchive,inspectDigitalFile,packageForEtsy,digitalPreviews} from '../lib/digital-archive.mjs';
import {productMetadata,digest,selectTaxonomy,digitalListingText} from '../lib/product-metadata.mjs';
import {prepareDigitalProduct,publishDigitalProduct} from '../lib/digital-product.mjs';
import {reviewBody} from '../lib/product-web.mjs';
import {ensureSection,recordKey,recordRevision} from '../lib/product-records.mjs';
import {createPosterUploadHandler} from '../lib/poster-upload-web.mjs';
import {seal} from '../lib/oauth.mjs';
const id='p'.repeat(32),origin='https://poster.example.test',secret='test-root-encryption-secret-123456789';
const values={CANVA_CLIENT_SECRET:secret,CANVA_SITE_ORIGIN:origin,CANVA_SETUP_PASSWORD:'owner-password',ETSY_PRINTS_KEYSTRING:'app',ETSY_PRINTS_SHARED_SECRET:'shared',POSTER_PUBLICATION_ENABLED:'true'},env=n=>values[n];
export function memory(){const map=new Map();let seq=0;return {map,async get(k){return map.get(k)?.data??null;},async getWithMetadata(k){return map.get(k)||null;},async set(k,data,o={}){const old=map.get(k);if(o.onlyIfNew&&old||o.onlyIfMatch&&old?.etag!==o.onlyIfMatch)return {modified:false};map.set(k,{data,etag:String(++seq)});return {modified:true};},async setJSON(k,d,o){return this.set(k,d,o);},async delete(k){map.delete(k);},async *list({prefix}){yield {blobs:[...map.keys()].filter(k=>k.startsWith(prefix)).map(key=>({key}))};}};}
const metadata=()=>productMetadata({kind:'pattern',subject:'Leaves',price:4.99,licence:'Personal use only. Do not resell or redistribute the source files.',instructions:'Download both files from Etsy. Unzip product.zip and open the included images.',seamlessConfirmed:true},'Green-Leaves.zip','digital');
async function archiveFixture(){const png=await sharp({create:{width:80,height:80,channels:3,background:'#007733'}}).png().toBuffer(),jpg=await sharp(png).jpeg().toBuffer(),original=await zipFiles([{name:'tile.png',data:png},{name:'repeat-preview.jpg',data:jpg},{name:'INSTRUCTIONS.txt',data:Buffer.from('Open PNG or JPG in your design application.')}]);return {png,jpg,original};}
const taxonomies=[{id:50,name:'Toys & Games',children:[{id:51,name:'Learning & School',children:[]}]},{id:1,name:'Craft Supplies & Tools',children:[{id:20,name:'Clip Art & Image Files',children:[]}]},{id:2,name:'Art',children:[{id:30,name:'Digital Prints',children:[]}]}];
test('ZIP inspection verifies actual images and checksums; preserves original bytes and source payloads',async()=>{const f=await archiveFixture(),a=await inspectArchive(f.original);assert.equal(a.files.length,3);assert.equal(a.files[0].width,80);assert.deepEqual(a.files[0].data,f.png);const delivery=await packageForEtsy(f.original,a,metadata());assert.equal(delivery.files.length,2);assert.deepEqual(delivery.files[0].data,f.original);assert.ok(delivery.contents.some(f=>f.generated));const images=await digitalPreviews(a.files);assert.equal(images.length,2);assert.equal((await sharp(images[0]).metadata()).width,1200);});
test('independent split ZIPs preserve every payload; impossible individual file and more than five parts stop safely',async()=>{const png=await sharp(randomBytes(40*40*3),{raw:{width:40,height:40,channels:3}}).png().toBuffer(),source=[0,1,2].map(i=>({name:'tile-'+i+'.png',data:png})),original=await zipFiles(source),inspection=await inspectArchive(original);const split=await packageForEtsy(original,inspection,metadata(),{maxBytes:6500,maxFiles:5});assert.equal(split.split,true);assert.ok(split.files.length>1);const found=[];for(const file of split.files){assert.ok(file.bytes<=6500);const decoded=await inspectArchive(file.data).catch(async e=>{if(file.name.endsWith('.zip')&&file.bytes<1000)return {files:[]};throw e;});found.push(...decoded.files.filter(f=>f.name.startsWith('tile-')));}assert.equal(found.length,3);assert.ok(found.every(f=>f.sha256===digest(png)));await assert.rejects(packageForEtsy(original,inspection,metadata(),{maxBytes:1000,maxFiles:5}),/individual file/);await assert.rejects(packageForEtsy(original,inspection,metadata(),{maxBytes:6500,maxFiles:1}),/five files/);});
test('malformed, duplicate, encrypted, linked, nested, deceptive and expansion-bomb archives are rejected',async()=>{
 await assert.rejects(inspectArchive(Buffer.from('not a zip')));
 const f=await archiveFixture();await assert.rejects(inspectArchive(await zipFiles([{name:'tile.png',data:f.png},{name:'TILE.png',data:f.png}])) ,/Duplicate/);
 await assert.rejects(inspectArchive(await zipFiles([{name:'nested.zip',data:f.original}])) ,/Unsupported/);
 await assert.rejects(inspectArchive(await zipFiles([{name:'fake.png',data:Buffer.from('PNG name, HTML contents')}]))) ;
 await assert.rejects(inspectArchive(await zipFiles([{name:'huge.txt',data:Buffer.alloc(2_000_000,65)}])),/expansion/);
 const encrypted=Buffer.from(f.original);encrypted.writeUInt16LE(encrypted.readUInt16LE(6)|1,6);const central=encrypted.indexOf(Buffer.from([0x50,0x4b,0x01,0x02]));encrypted.writeUInt16LE(encrypted.readUInt16LE(central+8)|1,central+8);await assert.rejects(inspectArchive(encrypted),/Encrypted/);
 const linked=Buffer.from(f.original),c=linked.indexOf(Buffer.from([0x50,0x4b,0x01,0x02]));linked.writeUInt32LE((0xa1ff<<16)>>>0,c+38);await assert.rejects(inspectArchive(linked),/links/);
 const mismatch=Buffer.from(f.original);mismatch[30]=88;await assert.rejects(inspectArchive(mismatch),/header mismatch/);
 const badCrc=Buffer.from(f.original),bc=badCrc.indexOf(Buffer.from([0x50,0x4b,0x01,0x02]));badCrc.writeUInt32LE(0,bc+16);await assert.rejects(inspectArchive(badCrc),/checksum/);
});
test('SVG and PDF parsing rejects active content and validates real documents without modifying files',async()=>{
 const svg=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="red"/></svg>');assert.equal((await inspectDigitalFile('art.svg',svg)).format,'svg');
 for(const body of ['<script>alert(1)</script>','<image href="https://evil.example.test/a.png"/>','<rect onclick="x()"/>'])await assert.rejects(inspectDigitalFile('art.svg',Buffer.from('<svg xmlns="http://www.w3.org/2000/svg">'+body+'</svg>')));
 await assert.rejects(inspectDigitalFile('art.svg',Buffer.from('<!DOCTYPE svg [<!ENTITY a SYSTEM "file:///etc/passwd">]><svg/>')));
 const pdf=await PDFDocument.create();pdf.addPage([595,842]);const bytes=Buffer.from(await pdf.save());assert.equal((await inspectDigitalFile('poster.pdf',bytes)).pages,1);
 pdf.catalog.set(PDFName.of('OpenAction'),pdf.context.obj({S:PDFName.of('JavaScript'),JS:PDFString.of('alert(1)')}));await assert.rejects(inspectDigitalFile('poster.pdf',Buffer.from(await pdf.save())),/Active PDF|active PDF/);
 await assert.rejects(inspectDigitalFile('fake.pdf',Buffer.from('%PDF-1.7\nnot a document\n%%EOF')));
});
test('metadata requires real licensing, price and checked repeat; taxonomy does not invent IDs or ambiguous categories',()=>{
 const m=metadata();assert.equal(m.price,4.99);assert.equal(m.sectionTitle,'Digital Downloads');assert.equal(selectTaxonomy(m,taxonomies).id,20);assert.equal(selectTaxonomy({...m,kind:'poster'},taxonomies).id,30);assert.throws(()=>selectTaxonomy({...m,taxonomyId:999},taxonomies));assert.throws(()=>selectTaxonomy(m,[...taxonomies,{id:99,name:'Clip Art & Image Files',children:[]}]));
 assert.throws(()=>productMetadata({kind:'pattern',price:5,licence:'x',instructions:'y'},'Leaves.zip','digital'),/repeat/);assert.throws(()=>productMetadata({kind:'poster',price:5},'Poster.zip','digital'),/licence/);assert.throws(()=>productMetadata({kind:'poster',price:1.234,licence:'x',instructions:'y'},'Poster.zip','digital'),/price/);
 const text=digitalListingText(m,[{name:'art.png',format:'png',bytes:123,width:80,height:80}]);assert.match(text.description,/no physical item will be shipped/);assert.doesNotMatch(text.description,/commercial use permitted|300 DPI|A1/);assert.ok(text.tags.length<=13);
});
test('Etsy-specific digital title survives metadata validation and is used in the prepared listing',()=>{
 const title='Blue Grid Geometric Seamless Pattern Digital Download';
 const m=productMetadata({kind:'pattern',name:'Blue Grid',subject:'Blue Grid',etsyTitle:title,price:4.99,licence:'Commercial-use licence supplied',instructions:'Download and unzip',seamlessConfirmed:true,tags:'blue grid pattern,blue textile tile'},'Blue-Grid.zip','digital');
 assert.equal(m.etsyTitle,title);
 const listing=digitalListingText(m,[{name:'tile.png',format:'png',bytes:123,width:80,height:80}]);
 assert.equal(listing.title,title);
 assert.match(listing.description,/DIGITAL DOWNLOAD/);
 assert.throws(()=>productMetadata({...m,etsyTitle:'x'.repeat(141)},'Blue-Grid.zip','digital'),/Etsy title/);
});
async function publicationFixture({update=false,failFiles=false}={}){
 const uploads=memory(),etsyStore=memory(),calls=[],source=await archiveFixture();const a={phase:'preparing',type:'digital',productId:id,filename:'Green-Leaves.zip',metadata:metadata(),bytes:source.original.length,chunks:1,previewCount:0,sourcePreviewCount:0,createdAt:Date.now()};await uploads.set('uploads/'+id+'/chunks/0',source.original);await uploads.setJSON('uploads/'+id+'/state',a);await recordRevision(uploads,id);
 let listing,files=[],images=[],sections=[{shop_section_id:44,title:'Digital Downloads'},{shop_section_id:45,title:'Hen & Bea Activity Books'}],created=0;const listingId=555;
 const money=n=>({amount:Math.round(Number(n)*100),divisor:100,currency_code:'GBP'});
 if(update){listing={listing_id:listingId,shop_id:456,state:'active',listing_type:'download',title:'Old',description:'Old',price:money(3),tags:['old'],taxonomy_id:20,shop_section_id:44,who_made:'i_did',when_made:'2020_2026',has_variations:false};files=[{listing_file_id:90,listing_id:listingId,filename:'old.zip',size_bytes:999}];await uploads.setJSON(recordKey(id),{productId:id,type:'digital',etsyListingId:listingId,etsyUrl:'https://www.etsy.com/listing/555/old',phase:'published',currentRevision:'q'.repeat(32),pendingRevision:id,metadata:metadata(),files:[]});await uploads.setJSON('uploads/'+id+'/state',{...a,updateProductId:id});}
 const client={session:async()=>({shop_id:456,shop_name:'SapiverPrints'}),api:async(path,o={})=>{calls.push([path,o]);if(path==='/seller-taxonomy/nodes')return {results:taxonomies};if(path==='/shops/456/sections')return {results:sections};
  if(path==='/shops/456/listings'&&o.method==='POST'){created++;const b=Object.fromEntries(new URLSearchParams(o.body));listing={...b,listing_id:listingId,shop_id:456,state:'draft',url:'https://www.etsy.com/listing/555/green-leaves',listing_type:b.type,price:money(b.price),taxonomy_id:Number(b.taxonomy_id),shop_section_id:Number(b.shop_section_id),tags:b.tags.split(','),has_variations:false,is_personalizable:false};return listing;}
  if(path==='/listings/555/images'&&(!o.method||o.method==='GET'))return {count:images.length,results:images};
  if(path.startsWith('/listings/555'))return {...listing,images};
  if(path==='/shops/456/listings/555'&&o.method==='PATCH'){const b=Object.fromEntries(new URLSearchParams(o.body));for(const [k,v]of Object.entries(b)){if(k==='price')listing.price=money(v);else if(k==='taxonomy_id'||k==='shop_section_id')listing[k]=Number(v);else if(k==='tags')listing.tags=v.split(',');else if(k==='type')listing.listing_type=v;else if(k==='image_ids')images=images.filter(i=>v.split(',').includes(String(i.listing_image_id)));else listing[k]=v;}return listing;}
  if(path==='/shops/456/listings/555/files'){if(o.method==='POST'){if(failFiles)throw Error('Ambiguous API upload');const blob=o.body.get('file'),f={listing_file_id:100+files.length,listing_id:listingId,filename:o.body.get('name'),size_bytes:blob.size};files.push(f);return f;}return {count:files.length,results:files};}
  if(path.startsWith('/shops/456/listings/555/files/')&&o.method==='DELETE'){files=files.filter(f=>f.listing_file_id!==Number(path.split('/').pop()));return null;}
  if(path==='/shops/456/listings/555/images'){if(o.method!=='POST')throw Error('Obsolete shop-scoped image GET');const image={listing_image_id:200+images.length,listing_id:listingId,rank:images.length+1,alt_text:o.body.get('alt_text')};images.push(image);return image;}
  throw Error('Unexpected API endpoint: '+path);
 }};return {id,uploads,etsyStore,client,env,calls,source,created:()=>created,listing:()=>listing,files:()=>files};
}
async function approve(f){const a=await f.uploads.get('uploads/'+id+'/state');await f.uploads.setJSON('uploads/'+id+'/state',{...a,phase:'publishing',approvedAt:Date.now()});await f.uploads.setJSON('claims/'+id+'/publish',{approvalHash:a.approvalHash});return a.approvalHash;}
test('digital prepare and Deploy produce one download listing, verified files/images/section and permanent record without PrintShrimp',async()=>{
 const f=await publicationFixture();await prepareDigitalProduct(f);assert.deepEqual(Buffer.from(await f.uploads.get('uploads/'+id+'/original.zip')),f.source.original);const hash=await approve(f);const result=await publishDigitalProduct({...f,approvalHash:hash});assert.equal(result.listingId,555);assert.equal(f.created(),1);assert.equal(f.files().length,2);const record=await f.uploads.get(recordKey(id));assert.equal(record.phase,'published');assert.equal(record.etsyListingId,555);assert.equal(record.supplierProductId,null);assert.equal(record.etsyUrl,'https://www.etsy.com/listing/555/green-leaves');const prepared=await f.uploads.get('uploads/'+id+'/state');const imageCalls=f.calls.filter(([path,o])=>path==='/shops/456/listings/555/images'&&o.method==='POST');assert.equal(imageCalls.length,prepared.plan.imageAltTexts.length);for(let i=0;i<imageCalls.length;i++)assert.equal(imageCalls[i][1].body.get('alt_text'),prepared.plan.imageAltTexts[i]);
 assert.ok(f.calls.some(([path,o])=>path==='/listings/555/images'&&o.method!=='POST'),'Etsy image alt-text readback is required before publication');
 for(const [path,o]of f.calls){assert.doesNotMatch(path,/printshrimp|shipping|production-partners|inventory|orders/);if(o.method==='POST'&&path==='/shops/456/listings'){assert.doesNotMatch(o.body,/shipping_profile_id|readiness_state_id|return_policy_id/);assert.equal(new URLSearchParams(o.body).get('should_auto_renew'),'true');}}
 await assert.rejects(publishDigitalProduct({...f,approvalHash:hash}));assert.equal(f.created(),1);
});
test('wrong approval, changed customer ZIP or changed preview prevents every merchant write',async()=>{
 for(const mode of ['wrong','zip','preview']){const f=await publicationFixture();await prepareDigitalProduct(f);const hash=await approve(f);if(mode==='zip')await f.uploads.set('uploads/'+id+'/original.zip',Buffer.from('tampered'));if(mode==='preview')await f.uploads.set('uploads/'+id+'/mockups/0.jpg',Buffer.from('changed'));await assert.rejects(publishDigitalProduct({...f,approvalHash:mode==='wrong'?'wrong':hash}));assert.equal(f.created(),0);assert.equal(f.calls.filter(([,o])=>o.method==='POST'||o.method==='PATCH').length,0);}
});
test('partial Etsy file failure retains known ID and reservation; reattempt cannot create a duplicate',async()=>{
 const f=await publicationFixture({failFiles:true});await prepareDigitalProduct(f);const hash=await approve(f);await assert.rejects(publishDigitalProduct({...f,approvalHash:hash}));assert.equal((await f.uploads.get('uploads/'+id+'/state')).listingId,555);assert.equal(f.listing().state,'draft');await assert.rejects(publishDigitalProduct({...f,approvalHash:hash}));assert.equal(f.created(),1);assert.ok(!f.calls.some(([,o])=>o.body==='state=active'));
});
test('updating digital delivery deactivates and replaces files on the same listing ID then verifies before activation',async()=>{
 const f=await publicationFixture({update:true});await prepareDigitalProduct(f);const hash=await approve(f);f.listing().url='https://www.etsy.com/listing/555/green-leaves';const result=await publishDigitalProduct({...f,approvalHash:hash});assert.equal(result.listingId,555);assert.equal(f.created(),0);assert.equal(f.files().some(f=>f.filename==='old.zip'),false);assert.equal(f.listing().state,'active');assert.ok(f.calls.some(([,o])=>o.body==='state=inactive'));
});
test('shop sections reuse exact names and ambiguous creation never automatically repeats',async()=>{
 const store=memory();let created=0,sections=[];const client={api:async(p,o={})=>{if(o.method==='POST'){created++;throw Error('Timeout');}return {results:sections};}};await assert.rejects(ensureSection({client,shopId:456,title:'Printable Posters',store}));await assert.rejects(ensureSection({client,shopId:456,title:'Printable Posters',store}));assert.equal(created,1);sections=[{title:'Printable Posters',shop_section_id:99}];assert.equal(await ensureSection({client,shopId:456,title:'Printable Posters',store}),99);assert.equal(created,1);
 sections=Array.from({length:20},(_,i)=>({title:'Section '+i,shop_section_id:i+1}));await assert.rejects(ensureSection({client,shopId:456,title:'New section',store}),/twenty/);
});
test('website accepts digital ZIP without a physical reference, preserves CSRF and exposes Deploy only on reviewed state',async()=>{
 const uploads=memory(),queued=[],handler=createPosterUploadHandler({env,uploads,dispatchJob:async(...args)=>queued.push(args)}),cookie='__Host-poster_owner='+seal({csrf:'csrf',expiry:Date.now()+3600000},secret,'poster-owner');
 const req=(path,method='GET',body)=>new Request(origin+path,{method,body,headers:{cookie,origin,'X-Poster-CSRF':'csrf','Content-Type':'application/json'}});
 const body=JSON.stringify({type:'digital',filename:'Green-Leaves.zip',bytes:500,metadata:metadata()});const response=await handler(req('/poster/uploads','POST',body),{});assert.equal(response.status,201);const created=await response.json();assert.equal((await uploads.get('uploads/'+created.id+'/state')).type,'digital');assert.equal((await uploads.get('uploads/'+created.id+'/state')).referenceListingId,null);
 assert.equal((await handler(req('/poster/uploads/'+created.id+'/finish','POST'),{})).status,202);assert.equal(queued.length,1);assert.equal((await handler(req('/poster/uploads/'+created.id+'/finish','POST'),{})).status,409);
 const dashboard=await handler(req('/poster/products?type=digital'),{});assert.equal(dashboard.status,200);assert.match(await dashboard.text(),/Green Leaves/);
 const unauth=await handler(new Request(origin+'/poster/products'),{});assert.equal(unauth.status,303);
});

test('corrected review reuses the original ZIP without treating generated previews as uploaded inputs; stale Deploy is refused',async()=>{
 const f=await publicationFixture();await prepareDigitalProduct(f);const original=await f.uploads.get('uploads/'+id+'/state');
 const queued=[],handler=createPosterUploadHandler({env,uploads:f.uploads,dispatchJob:async(...args)=>queued.push(args)}),cookie='__Host-poster_owner='+seal({csrf:'csrf',expiry:Date.now()+3600000},secret,'poster-owner');
 const response=await handler(new Request(origin+'/poster/uploads/'+id+'/configure',{method:'POST',headers:{cookie,origin,'X-Poster-CSRF':'csrf'},body:JSON.stringify({metadata:{...metadata(),tags:'leaves,green pattern',name:'Corrected Leaves'}})}),{});assert.equal(response.status,202);const revision=await response.json();
 const pending=await f.uploads.get('uploads/'+revision.id+'/state');assert.equal(pending.sourcePreviewCount,0);assert.equal(pending.reusePreviewKeys.length,0);assert.equal(pending.reuseArchiveKey,original.archiveKey);assert.equal(queued.length,1);
 await prepareDigitalProduct({...f,id:revision.id});assert.equal((await f.uploads.get('uploads/'+revision.id+'/state')).phase,'ready_for_approval');
 const stale=await handler(new Request(origin+'/poster/uploads/'+id+'/approve',{method:'POST',headers:{cookie,origin},body:new URLSearchParams({csrf:'csrf',approvalHash:original.approvalHash})}),{});assert.equal(stale.status,409);assert.equal(f.created(),0);
});

test('digital update detects marketplace edits since review and does not change or duplicate the listing',async()=>{
 const f=await publicationFixture({update:true});await prepareDigitalProduct(f);const hash=await approve(f);f.listing().title='An independent Etsy edit';
 await assert.rejects(publishDigitalProduct({...f,approvalHash:hash}),/changed since review/);assert.equal(f.created(),0);assert.equal(f.listing().state,'active');assert.equal(f.files()[0].filename,'old.zip');
});

test('bundle category must be chosen from actual compatible Etsy leaves rather than inferred from a ZIP name',()=>{
 const m={...metadata(),kind:'bundle'};assert.throws(()=>selectTaxonomy(m,taxonomies),/matches the bundle contents/);assert.equal(selectTaxonomy({...m,taxonomyId:30},taxonomies).id,30);assert.equal(selectTaxonomy({...m,taxonomyId:20},taxonomies).id,20);
});

// Seller kit fixtures exercise real ZIP/image decoding without storing customer artwork.
async function sellerKitFixture(){
 const f=await archiveFixture(),m=metadata();
 const buyer=await zipFiles([{name:'tile.png',data:f.png},{name:'tile.jpg',data:f.jpg},{name:'README.txt',data:Buffer.from(m.instructions)},{name:'LICENSE.txt',data:Buffer.from(m.licence)},{name:'ABOUT-SAPIVER-PRINTS.txt',data:Buffer.from('Independent UK creative design studio.')}]);
 const photo=await sharp(f.png).resize(240,180,{fit:'contain',background:'#f7f3ec'}).jpeg().toBuffer();
 const outer=await zipFiles([{name:'UPLOAD-TO-ETSY/green-leaves-buyer.zip',data:buyer},{name:'LISTING-IMAGES/01-pattern.jpg',data:photo},{name:'LISTING-IMAGES/02-tile.jpg',data:photo},{name:'LISTING-IMAGES/03-detail.jpg',data:photo},{name:'SELLER-CHECKLIST.txt',data:Buffer.from('Seller only: check price and approve.')},{name:'QUALITY-CHECK.txt',data:Buffer.from('Seller report')}]);
 return {buyer,photo,outer};
}

test('seller kit separates customer ZIP and three photographs, preserving original buyer bytes',async()=>{
 const {inspectDigitalUpload,sellerKitDelivery}=await import('../lib/seller-kit.mjs');const f=await sellerKitFixture();
 const k=await inspectDigitalUpload(f.outer),d=sellerKitDelivery(k);assert.equal(k.kit,true);assert.equal(k.previews.length,3);assert.equal(d.files.length,1);assert.equal(d.files[0].name,'green-leaves-buyer.zip');assert.deepEqual(d.files[0].data,f.buyer);assert.ok(d.contents.every(f=>!f.name.startsWith('LISTING-IMAGES/')&&!f.name.includes('SELLER')));assert.equal(k.sellerFiles.length,2);await assert.rejects(inspectArchive(f.outer),/Unsupported customer file/);
});

test('every seamless-pattern buyer ZIP retains the identical licence, About and instructions, even after splitting',async()=>{
 const {inspectDigitalUpload,sellerKitDelivery}=await import('../lib/seller-kit.mjs');
 const artwork=await archiveFixture(),m=metadata();
 const docs=[
  {name:'LICENSE.txt',data:Buffer.from(m.licence)},
  {name:'README.txt',data:Buffer.from(m.instructions)},
  {name:'ABOUT-SAPIVER-PRINTS.txt',data:Buffer.from('Independent UK creative design studio.')}
 ];
 const first=await zipFiles([{name:'tile.png',data:artwork.png},...docs]);
 const second=await zipFiles([{name:'tile.jpg',data:artwork.jpg},...docs]);
 const outer=async(a,b)=>zipFiles([
  {name:'UPLOAD-TO-ETSY/pattern-part-1.zip',data:a},
  {name:'UPLOAD-TO-ETSY/pattern-part-2.zip',data:b},
  {name:'LISTING-IMAGES/01-pattern.jpg',data:artwork.jpg}
 ]);
 const good=await inspectDigitalUpload(await outer(first,second),{requireDocumentsPerBuyerZip:true});
 assert.equal(good.packages.length,2);
 assert.deepEqual(sellerKitDelivery(good).files.map(p=>p.data),[first,second]);
 const names=good.inspection.files.map(f=>f.name);
 assert.equal(names.filter(n=>n==='LICENSE.txt').length,1);
 assert.equal(names.filter(n=>n==='README.txt').length,1);
 assert.equal(names.filter(n=>n==='ABOUT-SAPIVER-PRINTS.txt').length,1);
 const noAbout=await zipFiles([{name:'tile.jpg',data:artwork.jpg},...docs.filter(d=>d.name!=='ABOUT-SAPIVER-PRINTS.txt')]);
 await assert.rejects(inspectDigitalUpload(await outer(first,noAbout),{requireDocumentsPerBuyerZip:true}),/missing about-sapiver-prints.txt/);
 const altered=await zipFiles([{name:'tile.jpg',data:artwork.jpg},...docs.map(d=>d.name==='LICENSE.txt'?{...d,data:Buffer.from('Conflicting licence')}:d)]);
 await assert.rejects(inspectDigitalUpload(await outer(first,altered),{requireDocumentsPerBuyerZip:true}),/conflicting customer filenames/);
 const artDuplicate=await zipFiles([{name:'tile.png',data:artwork.png},...docs]);
 await assert.rejects(inspectDigitalUpload(await outer(first,artDuplicate),{requireDocumentsPerBuyerZip:true}),/duplicate or conflicting customer filenames/);
 // Legacy non-pattern seller kits may still use one set of legal documents.
 const legacy=await inspectDigitalUpload(await outer(first,noAbout));
 assert.equal(legacy.packages.length,2);
});

test('seller-kit prepare and publication attach only buyer ZIP, use listing photographs and bypass supplier',async()=>{
 const f=await publicationFixture(),kit=await sellerKitFixture();const a=await f.uploads.get('uploads/'+id+'/state');
 await f.uploads.set('uploads/'+id+'/chunks/0',kit.outer);await f.uploads.setJSON('uploads/'+id+'/state',{...a,bytes:kit.outer.length,metadata:productMetadata({kind:'pattern',subject:'Leaves',price:4.99,useEmbeddedText:true,seamlessConfirmed:true},'Green-Leaves.zip','digital')});
 await prepareDigitalProduct(f);const prepared=await f.uploads.get('uploads/'+id+'/state');assert.equal(prepared.sourceKind,'seller-kit');assert.equal(prepared.metadata.licence,metadata().licence);assert.equal(prepared.metadata.instructions,metadata().instructions);assert.equal(prepared.previewCount,3);assert.deepEqual(prepared.listingPreviewSizes,[{width:240,height:180},{width:240,height:180},{width:240,height:180}]);assert.deepEqual(Buffer.from(await f.uploads.get(prepared.archiveKey)),kit.outer);
 assert.equal((await sharp(Buffer.from(await f.uploads.get('uploads/'+id+'/mockups/0.jpg'))).metadata()).width,240);assert.equal(prepared.plan.parts.length,1);
 const hash=await approve(f);await publishDigitalProduct({...f,approvalHash:hash});assert.equal(f.files().length,1);assert.equal(f.files()[0].filename,'green-leaves-buyer.zip');assert.equal(f.files()[0].size_bytes,kit.buyer.length);const posted=f.calls.filter(([p,o])=>p.endsWith('/files')&&o.method==='POST');assert.deepEqual(Buffer.from(await posted[0][1].body.get('file').arrayBuffer()),kit.buyer);assert.ok(f.calls.every(([p])=>!/printshrimp|shipping|inventory|orders/.test(p)));
});

test('seller-kit safety rejects arbitrary nesting, seller files in wrong paths, missing artwork and invalid SVG dimensions',async()=>{
 const {inspectDigitalUpload}=await import('../lib/seller-kit.mjs');const f=await sellerKitFixture();
 await assert.rejects(inspectDigitalUpload(await zipFiles([{name:'nested.zip',data:f.buyer}])),/Unsupported/);
 await assert.rejects(inspectDigitalUpload(await zipFiles([{name:'UPLOAD-TO-ETSY/a.zip',data:await zipFiles([{name:'nested.zip',data:f.buyer}])},{name:'LISTING-IMAGES/1.jpg',data:f.photo}])),/failed validation/);
 await assert.rejects(inspectDigitalUpload(await zipFiles([{name:'UPLOAD-TO-ETSY/a.zip',data:f.buyer},{name:'LISTING-IMAGES/1.jpg',data:f.photo},{name:'unknown.txt',data:Buffer.from('not categorised')}])),/unexpected file/);
 await assert.rejects(inspectDigitalFile('tile.svg',Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="undefinedin" height="undefinedin" viewBox="0 0 4000 4000"><rect width="4000" height="4000"/></svg>')),/invalid dimensions/);
 await assert.rejects(inspectDigitalFile('tile.svg',Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 0 4000"/>')),/invalid viewBox/);
});

test('seller kit cannot contradict its included licence or lose customer data after approval',async()=>{
 const {inspectDigitalUpload,resolveEmbeddedText}=await import('../lib/seller-kit.mjs');const k=await inspectDigitalUpload((await sellerKitFixture()).outer);
 assert.throws(()=>resolveEmbeddedText(k,{...metadata(),licence:'Commercial permission invented'}),/differs from/);
 const f=await publicationFixture(),kit=await sellerKitFixture();const a=await f.uploads.get('uploads/'+id+'/state');await f.uploads.set('uploads/'+id+'/chunks/0',kit.outer);await f.uploads.setJSON('uploads/'+id+'/state',{...a,bytes:kit.outer.length});await prepareDigitalProduct(f);const hash=await approve(f);await f.uploads.set('uploads/'+id+'/delivery/0',Buffer.from('changed'));await assert.rejects(publishDigitalProduct({...f,approvalHash:hash}),/Customer package changed/);assert.equal(f.created(),0);
});

test('original seller-kit format supports seven listing photos without adding them to customer files',async()=>{const {inspectDigitalUpload,sellerKitDelivery,sellerKitPreviews}=await import('../lib/seller-kit.mjs');const f=await sellerKitFixture();const files=[{name:'UPLOAD-TO-ETSY/buyer.zip',data:f.buyer},...Array.from({length:7},(_,i)=>({name:'LISTING-IMAGES/'+(i+1)+'.jpg',data:f.photo}))];const k=await inspectDigitalUpload(await zipFiles(files));assert.equal(k.previews.length,7);assert.equal((await sellerKitPreviews(k.previews)).length,7);assert.deepEqual(sellerKitDelivery(k).files[0].data,f.buyer);assert.equal(sellerKitDelivery(k).files.length,1);await assert.rejects(inspectDigitalUpload(await zipFiles([...files,...Array.from({length:4},(_,i)=>({name:'LISTING-IMAGES/extra-'+i+'.jpg',data:f.photo}))])),/one to ten/);});

test('seller-kit owner review reports actual Etsy preview dimensions without blocking legacy photos',()=>{
 const product={type:'digital',sourceKind:'seller-kit',metadata:{subject:'Floral Hearts',name:'Floral Hearts'},listingPreviewSizes:[{width:2400,height:2400},{width:1100,height:1100}],previewCount:2,contents:[],plan:{body:{title:'Floral Hearts',description:'Digital pattern',tags:'heart,digital',price:4.99,taxonomy_id:1},taxonomy:{path:'Digital'},sectionTitle:'Digital Downloads',parts:[{name:'art.zip',bytes:2000}]}};
 const html=reviewBody(product,'a'.repeat(32),'csrf',false);
 assert.match(html,/Image 1: 2400 × 2400 pixels — size check passed/);
 assert.match(html,/Image 2: 1100 × 1100 pixels — below the recommended 2000px minimum/);
 assert.match(html,/This checks pixel dimensions, not actual sharpness/);
});

test('activity book: generator-shaped PDF, age-specific review, exact buyer attachment and approved simulated listing',async()=>{
 const f=await publicationFixture(),doc=await PDFDocument.create();
 // Use deterministic colourful test pixels, not random bytes that can accidentally
 // contain a forbidden PDF name in the JPEG stream under the legacy raw-byte check.
 const imagePixels=Buffer.alloc(100*141*3);for(let i=0;i<imagePixels.length;i++)imagePixels[i]=((i*37)^(i>>>5)^(i>>>9))&255;
 let jpeg,cover;
 for(let quality=95;quality>=60;quality--){jpeg=await sharp(imagePixels,{raw:{width:100,height:141,channels:3}}).resize(2481,3508,{kernel:'nearest',fit:'fill'}).jpeg({quality}).toBuffer();cover=await sharp(jpeg).negate().jpeg({quality}).toBuffer();if(![jpeg,cover].some(b=>/\/(JavaScript|JS|Launch|EmbeddedFile|RichMedia|OpenAction)\b/.test(b.toString('latin1'))))break;}
 assert.ok(![jpeg,cover].some(b=>/\/(JavaScript|JS|Launch|EmbeddedFile|RichMedia|OpenAction)\b/.test(b.toString('latin1'))));
 const imageRefs=[cover,jpeg].map(data=>doc.context.register(doc.context.stream(data,{Type:'XObject',Subtype:'Image',Width:2481,Height:3508,ColorSpace:'DeviceRGB',BitsPerComponent:8,Filter:'DCTDecode'})));
 for(let i=0;i<41;i++){
  const page=doc.addPage([595.275591,841.889764]);
  page.node.set(PDFName.of('Resources'),doc.context.obj({XObject:{Im0:imageRefs[i===0?0:1]}}));
  page.node.set(PDFName.of('Contents'),doc.context.register(doc.context.stream('q\n595.275591 0 0 841.889764 0 0 cm\n/Im0 Do\nQ\n')));
 }
 const pdf=Buffer.from(await doc.save({useObjectStreams:false}));
 const plan={title:'Hen & Bea Example',age:'7-8',pages:Array.from({length:35},(_,i)=>({page:i+1,area:['bsl','music','hand','math','spell','maze','color'][i%7],title:i===4?'Word Search':'Exercise'})),endMatter:[36,37,38,39,40]};
 const entries=[{name:'BOOK_PLAN.json',data:Buffer.from(JSON.stringify(plan))},{name:'Etsy/Activity_Book_A4.pdf',data:pdf},{name:'Etsy/PRINTING_GUIDE.txt',data:Buffer.from('Solutions are interior pages 36–38. Upload only the PDF parts to Etsy.')},{name:'KDP/private.pdf',data:Buffer.from('private')},{name:'Interactive/index.html',data:Buffer.from('<html>private</html>')}];
 const yazl=await import('yazl');const zip=new yazl.ZipFile(),chunks=[];const done=new Promise((resolve,reject)=>{zip.outputStream.on('data',c=>chunks.push(c));zip.outputStream.on('end',()=>resolve(Buffer.concat(chunks)));zip.outputStream.on('error',reject);});
 for(const e of entries)zip.addBuffer(e.data,e.name,{compress:false});zip.end();const outer=await done;
 const a=await f.uploads.get('uploads/'+id+'/state'),chunkBytes=2_000_000;
 for(let offset=0,i=0;offset<outer.length;offset+=chunkBytes,i++)await f.uploads.set('uploads/'+id+'/chunks/'+i,outer.subarray(offset,offset+chunkBytes));
 await f.uploads.setJSON('uploads/'+id+'/state',{...a,filename:'Sapiver_Complete_Book_Pack.zip',bytes:outer.length,chunks:Math.ceil(outer.length/chunkBytes),metadata:productMetadata({kind:'activity-book',useEmbeddedText:true},'Sapiver_Complete_Book_Pack.zip','digital')});
 await prepareDigitalProduct(f);
 const prepared=await f.uploads.get('uploads/'+id+'/state');assert.equal(prepared.sourceKind,'activity-book');assert.equal(prepared.plan.body.price,1.99);assert.match(prepared.plan.body.tags,/ages 7 8/);assert.equal(prepared.plan.body.tags.split(',').length,13);assert.match(prepared.plan.body.description,/Solutions are on interior pages 36–38/);assert.doesNotMatch(prepared.plan.body.description,/Upload only the PDF parts/);assert.equal(prepared.plan.sectionTitle,'Hen & Bea Activity Books');assert.equal(prepared.previewCount,2,'One unique interior JPEG is not copied into multiple slots');assert.match(prepared.plan.imageAltTexts[0],/Front cover/);
 const front=Buffer.from(await f.uploads.get('uploads/'+id+'/mockups/0.jpg'));const frontRaw=await sharp(front).resize(30,42).raw().toBuffer();const coverRaw=await sharp(cover).resize(30,42).raw().toBuffer();const interiorRaw=await sharp(jpeg).resize(30,42).raw().toBuffer();
 const distance=(x,y)=>x.reduce((sum,v,i)=>sum+Math.abs(v-y[i]),0);assert.ok(distance(frontRaw,coverRaw)<distance(frontRaw,interiorRaw));
 assert.equal(f.created(),0);const hash=await approve(f);await publishDigitalProduct({...f,approvalHash:hash});
 assert.equal(f.created(),1);assert.equal(f.listing().state,'active');assert.equal(f.files().length,1);
 const uploaded=f.calls.find(([p,o])=>p.endsWith('/files')&&o.method==='POST')[1].body.get('file');
 const buyer=await inspectArchive(Buffer.from(await uploaded.arrayBuffer()));assert.deepEqual(buyer.files.map(e=>e.name),['Activity_Book_A4.pdf']);assert.deepEqual(buyer.files[0].data,pdf);
 const photo=f.calls.find(([p,o])=>p.endsWith('/images')&&o.method==='POST')[1].body;assert.equal(photo.get('rank'),'1');assert.deepEqual(Buffer.from(await photo.get('image').arrayBuffer()),front);
 assert.ok(f.calls.every(([p])=>!/printshrimp|shipping|inventory|orders/.test(p)));
});

test('exact existing activity-book recovery verifies saved files and images, activates only once, and reconciles without creating another listing',async()=>{
 const {recoverExactBook}=await import('../lib/woodland-book-recovery.mjs');
 async function failedBook(){
  const f=await publicationFixture();await prepareDigitalProduct(f);
  const key='uploads/'+id+'/state',a=await f.uploads.get(key);
  const metadata={...a.metadata,kind:'activity-book',taxonomyId:51,sectionTitle:'Hen & Bea Activity Books'},taxonomy=selectTaxonomy(metadata,taxonomies),plan={...a.plan,metadata,taxonomy,sectionTitle:metadata.sectionTitle,body:{...a.plan.body,taxonomy_id:taxonomy.id}};
  await f.uploads.setJSON(key,{...a,sourceKind:'activity-book',metadata,plan,approvalHash:digest(plan)});
  const approvalHash=await approve(f),originalApi=f.client.api;
  f.client.api=async(p,o={})=>{if(p==='/listings/555/images'&&!o.method){const error=Error('Etsy request failed');error.etsyStatus=404;throw error;}return originalApi(p,o);};
  await assert.rejects(publishDigitalProduct({...f,approvalHash}));
  f.client.api=originalApi;
  const failed=await f.uploads.get(key);assert.equal(failed.stage,'verifying_images');assert.equal(f.listing().state,'draft');
  // Recreate legacy incident where image IDs were not checkpointed.
  const {etsyImageIds,...legacy}=failed;await f.uploads.setJSON(key,{...legacy,phase:'needs_investigation',stage:'attaching_downloads'});await recordRevision(f.uploads,id);
  return {...f,key,listingId:555,expected:a.sourceHash};
 }
 const f=await failedBook(),start=f.calls.length;
 const result=await recoverExactBook(f);assert.equal(result.phase,'published');assert.equal(f.created(),1);assert.equal(f.listing().state,'active');assert.equal((await f.uploads.get(recordKey(id))).currentRevision,id);
 const writes=f.calls.slice(start).filter(([,o])=>o.method&&o.method!=='GET');assert.equal(writes.length,1);assert.equal(writes[0][0],'/shops/456/listings/555');assert.equal(writes[0][1].body,'state=active');
 const again=f.calls.length;await recoverExactBook(f);assert.ok(f.calls.slice(again).every(([,o])=>!o.method||o.method==='GET'));
 const wrong=await failedBook(),wrongStart=wrong.calls.length;await assert.rejects(recoverExactBook({...wrong,expected:'0'.repeat(64)}),/approval_or_archive_mismatch/);assert.equal(wrong.calls.length,wrongStart);
 const broken=await failedBook(),originalApi=broken.client.api;broken.client.api=async(p,o={})=>{const out=await originalApi(p,o);return p==='/listings/555/images'?{...out,results:out.results.map((v,i)=>i===0?{...v,alt_text:'Changed'}:v)}:out;};
 const brokenStart=broken.calls.length;await assert.rejects(recoverExactBook(broken),/gallery_rank_or_alt_mismatch/);assert.equal(broken.listing().state,'draft');assert.ok(broken.calls.slice(brokenStart).every(([,o])=>!o.method||o.method==='GET'));
 const lost=await failedBook();lost.files().pop();const lostStart=lost.calls.length;await assert.rejects(recoverExactBook(lost),/Digital file count mismatch/);assert.equal(lost.listing().state,'draft');assert.ok(lost.calls.slice(lostStart).every(([,o])=>!o.method||o.method==='GET'));
});

test('bundle stages private edition chunks in one product and refuses incomplete sources',async()=>{
 const uploads=memory(),dispatched=[];
 const web=createPosterUploadHandler({env,uploads,client:{},dispatchJob:async(...args)=>dispatched.push(args)});
 const csrf='unit-test-csrf',cookie='__Host-poster_owner='+seal({csrf,expiry:Date.now()+60000},secret,'poster-owner');
 const req=(path,method,body,token=csrf)=>web(new Request(origin+path,{
  method,headers:{cookie,origin,'sec-fetch-site':'same-origin','x-poster-csrf':token},body
 }),{});
 const archives=[4,5,6].map(n=>Buffer.alloc(40,n));
 const companions=archives.map((buf,i)=>({age:(i+4)+'-'+(i+5),bytes:buf.length,sha256:digest(buf)}));
 const body=JSON.stringify({filename:'Sibling.zip',bytes:40,type:'digital',metadata:{kind:'activity-book-bundle',price:3.99,useEmbeddedText:true},bundleCompanions:companions});
 const init=await req('/poster/uploads','POST',body);
 assert.equal(init.status,201,await init.clone().text());
 const revision=(await init.json()).id,base='/poster/uploads/'+revision,blob=base+'/bundle-companions/';
 assert.equal((await req(base+'/finish','POST')).status,409);
 assert.equal((await req(blob+'4-5/0','PUT',archives[0],'wrong')).status,403);
 assert.equal((await req(blob+'7-8/0','PUT',archives[0])).status,400);
 assert.equal((await req(blob+'4-5/0','PUT',Buffer.alloc(39))).status,400);
 for(let i=0;i<3;i++)assert.equal((await req(blob+companions[i].age+'/0','PUT',archives[i])).status,200);
 assert.equal((await req(blob+'4-5/0','PUT',archives[0])).status,200);
 assert.equal((await req(blob+'4-5/0','PUT',archives[2])).status,409);
 assert.equal((await req(base+'/finish','POST')).status,202);
 assert.equal(dispatched.length,1);
 const keys=[...uploads.map.keys()];
 assert.equal(keys.filter(k=>/^products\/[^/]+\/record$/.test(k)).length,1);
 assert.equal(keys.filter(k=>k.startsWith('claims/')&&k.endsWith('/publish')).length,0);
});
