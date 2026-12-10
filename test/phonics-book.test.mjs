import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import test from 'node:test';
import {productMetadata,selectTaxonomy} from '../lib/product-metadata.mjs';
import {prepareDigitalProduct} from '../lib/digital-product.mjs';
import {inspectPhonicsBook} from '../lib/phonics-book.mjs';
import {inspectDigitalUpload} from '../lib/seller-kit.mjs';
import {ensureSection} from '../lib/product-records.mjs';
import {bulkCollectionBody} from '../lib/product-web.mjs';
const taxonomy=[{id:10,name:'Toys & Games',children:[{id:11,name:'Learning & School'}]}];
const folder=process.env.PHONICS_FIXTURE_DIR;
const title='Phonics Books';
test('Phonics group uses its own shop section, a learning taxonomy, and the entered price',()=>{
 const input={kind:'phonics-book',price:'5.95',sectionTitle:'Nature',digitalAltTexts:Array.from({length:20},()=> 'An actual meaningful description for this listing image.').join('\n')};
 const meta=productMetadata(input,'SATPIN_Phonics_Uploader.zip','digital');
 assert.equal(meta.sectionTitle,title);
 assert.equal(meta.price,5.95);
 assert.equal(meta.digitalAltTexts.length,20);
 assert.equal(selectTaxonomy(meta,taxonomy).id,11);
 assert.throws(()=>productMetadata({...input,price:''},'SATPIN.zip','digital'),/GBP price/);
 const html=bulkCollectionBody({monthly:{remaining:3}});
 assert.match(html,/kind=phonics-book/);
 assert.match(html,/id="bulk-phonics-fields"/);
 assert.match(html,/id="bulk-sibling-fields"/);
});
test('shop section reuses a verified existing section, or creates and reads it back exactly once',async()=>{
 let rows=[{title:'Hen & Bea Activity Books',shop_section_id:110}],writes=0;
 const store={setJSON:async()=>({modified:true})};
 const client={api:async(path,opt)=>{assert.equal(path,'/shops/2/sections');if(opt?.method==='POST'){writes++;assert.equal(new URLSearchParams(opt.body).get('title'),title);const x={title,shop_section_id:111};rows.push(x);return x;}return {results:rows};}};
 assert.equal(await ensureSection({client,shopId:2,title,store}),111);
 assert.equal(await ensureSection({client,shopId:2,title,store}),111);
 assert.equal(writes,1);
 assert.equal(rows[0].title,'Hen & Bea Activity Books');
});
test('real single and series seller packages prepare intact PDFs and 20 images, with no marketplace writes',{skip:!folder},async()=>{
 const picks=[
  ['00_SATPIN_Readers_Complete_Phonics_Uploader.zip',4],
  ['01_First_Sounds_Phonics_Uploader.zip',1],
  ['02_Sounds_Side_by_Side_Phonics_Uploader.zip',1],
  ['03_One_More_Letter_Phonics_Uploader.zip',1],
  ['04_SATPIN_Word_Explorers_Phonics_Uploader.zip',1],
 ];
 for(const [filename,number] of picks){
  const source=await readFile(join(folder,filename));
  const id='a'.repeat(32), prefix='uploads/'+id+'/',records=new Map();
  const metadata=productMetadata({kind:'phonics-book',price:'5.95'},filename,'digital');
  records.set(prefix+'state',{type:'digital',phase:'preparing',metadata,reuseArchiveKey:'source'});
  records.set('source',source);
  const uploads={get:async key=>records.get(key),set:async(key,value)=>records.set(key,value),setJSON:async(key,value)=>records.set(key,structuredClone(value))};
  const client={session:async()=>({shop_id:2,shop_name:'SapiverPrints'}),api:async(path,opt)=>{
    assert.equal(path,'/seller-taxonomy/nodes');assert(!opt);return {results:taxonomy};
  }};
  await prepareDigitalProduct({id,uploads,client});
  const review=records.get(prefix+'state');
  assert.equal(review.phase,'ready_for_approval');
  assert.equal(review.sourceKind,'phonics-book');
  assert.equal(review.plan.sectionTitle,title);
  assert.equal(review.plan.body.price,5.95);
  assert.equal(review.plan.body.tags.split(',').length,13);
  assert.equal(review.previewCount,20);
  assert.equal(review.plan.parts.length,number);
  assert.equal(review.plan.imageAltTexts.length,20);
  assert.ok(review.plan.parts.every(p=>p.name.endsWith('.pdf')&&p.bytes<20_000_000));
  assert.ok(review.contents.every(f=>f.pages===25));
  assert.ok(review.listingPreviewSizes.every(d=>d.width>=2000&&d.height>=2000));
  if(number===1)assert.doesNotMatch(review.plan.body.description,/64 words/);
 }
});
test('wrong product and wrong ZIP cannot fall through to generic buyer delivery',{skip:!folder},async()=>{
 const single=await readFile(join(folder,'01_First_Sounds_Phonics_Uploader.zip'));
 await assert.rejects(inspectDigitalUpload(single),/Phonics Books/);
 const ordinary=await readFile(join(folder,'../output/Hen_and_Bea_SATPIN_Complete_Etsy.zip'));
 await assert.rejects(inspectPhonicsBook(ordinary),/Phonics Uploader ZIP/);
});
