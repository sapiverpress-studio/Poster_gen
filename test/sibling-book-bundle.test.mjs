import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {PDFDocument} from 'pdf-lib';
import {prepareSiblingSources,siblingBatchMode,siblingSlotCount,crc32,writeStoredZip} from '../public/sibling-book-source.mjs';
import {inspectSiblingBundle,packSiblingDownloads,validateSiblingEntries} from '../lib/sibling-book-bundle.mjs';
import {inspectArchive,zipFiles} from '../lib/digital-archive.mjs';
import {productMetadata,selectTaxonomy,digitalListingText,digest} from '../lib/product-metadata.mjs';
import {companionRequested} from '../lib/companion-request.mjs';
const ages=['4-5','5-6','6-7'],areas=['bsl','music','hand','math','spell','maze','color'];
const plan=age=>({title:'Hen & Bea Winter Biscuit Bake',seed:'same-batch',age,pages:Array.from({length:35},(_,i)=>({page:i+1,area:areas[i%areas.length],title:'Activity'})),endMatter:[36,37,38,39,40]});
async function fixture(age,p=plan(age)){
 const doc=await PDFDocument.create();for(let i=0;i<41;i++)doc.addPage([595.276,841.89]);
 const pdf=Buffer.from(await doc.save()),zip=await zipFiles([{name:'BOOK_PLAN.json',data:Buffer.from(JSON.stringify(p))},{name:'Etsy/Activity_Book_A4.pdf',data:pdf},{name:'KDP/private.pdf',data:Buffer.from('private')},{name:'Interactive/index.html',data:Buffer.from('<html>private</html>')}]);
 return {file:new Blob([zip]),zip,pdf,age};
}
test('one browser batch, four exact sources, only three manifests and printable PDFs in bundle',async()=>{
 const fixtures=await Promise.all(ages.map(a=>fixture(a))),batch=await prepareSiblingSources(fixtures.map(f=>f.file).reverse());
 assert.equal(batch.items.length,4);assert.deepEqual(batch.items.map(i=>i.kind),['activity-book-bundle','activity-book','activity-book','activity-book']);
 for(let i=0;i<3;i++)assert.deepEqual(Buffer.from(await batch.items[i+1].blob.arrayBuffer()),fixtures[i].zip);
 const outer=Buffer.from(await batch.items[0].blob.arrayBuffer()),source=await inspectArchive(outer);
 const single=await prepareSiblingSources(fixtures.map(f=>f.file),{mode:'bundle'});
 assert.equal(single.items.length,1);assert.equal(single.items[0].kind,'activity-book-bundle');assert.equal(single.items[0].filename,batch.items[0].filename);assert.deepEqual(Buffer.from(await single.items[0].blob.arrayBuffer()),outer);
 await assert.rejects(()=>prepareSiblingSources(fixtures.map(f=>f.file),{mode:'unknown'}),/Invalid sibling upload mode/);
 assert.equal(source.files.length,6);assert.equal(validateSiblingEntries(source.files).length,3);
 assert.ok(source.files.every(f=>/^Ages_\d-\d\/(?:BOOK_PLAN\.json|Activity_Book_A4\.pdf)$/.test(f.name)));
 const bundle=await inspectSiblingBundle(outer);
 assert.equal(bundle.editions.length,3);assert.equal(bundle.details.etsyTitle,'Hen & Bea Winter Biscuit Bake - Print Ready Pack');assert.ok(bundle.details.etsyTitle.split(/\s+/).length<15);assert.ok(bundle.details.description.includes('move on to harder activities'));assert.ok(bundle.details.tags.includes('progressive learning'));assert.equal(bundle.details.tags.length,13);assert.ok(bundle.details.tags.every(t=>t.length<=20));assert.ok(bundle.details.description.includes('120 numbered interior pages'));
 const all=bundle.delivery.files;
 assert.equal(all.length,4);assert.ok(all.every(f=>f.bytes<=20_000_000));assert.equal(all.slice(0,3).reduce((s,f)=>s+f.pages,0),123);
 assert.equal(all[3].name,'04_Start_Here.pdf');assert.ok(bundle.instructions.includes('no ZIP extraction'));
 for(const [i,f] of fixtures.entries()){assert.equal(all[i].name,String(i+1).padStart(2,'0')+'_Activity_Book_Ages_'+f.age+'.pdf');assert.deepEqual(all[i].data,f.pdf);}
 const changed=await inspectSiblingBundle(outer,{instructions:'Corrected printing instructions',licence:'Corrected personal licence'});
 assert.ok(changed.instructions.includes('Corrected printing instructions'));assert.equal(changed.licence,'Corrected personal licence');assert.equal(changed.delivery.files.at(-1).name,'04_Start_Here.pdf');
 const fallback=await inspectSiblingBundle(outer,{instructions:'Unzip the ZIP files.',licence:'Corrected personal licence'});
 assert.ok(fallback.delivery.files.every(f=>f.name.endsWith('.zip')));
 const readme=fallback.delivery.contents.find(f=>f.name==='READ_ME_FIRST.txt');assert.ok(readme.data.toString().includes('Corrected personal licence'));
 assert.equal(bundle.sku,fallback.sku);assert.equal(bundle.editions[0].pdfs[0].sha256,fallback.editions[0].pdfs[0].sha256);
 await assert.rejects(()=>prepareSiblingSources([fixtures[0].file,fixtures[0].file,fixtures[2].file]),/consecutive/);
 const other=await fixture('6-7',{...plan('6-7'),seed:'wrong'});
 await assert.rejects(()=>prepareSiblingSources([fixtures[0].file,fixtures[1].file,other.file]),/generation seed/);
 const wrong=source.files.map(f=>f.name.startsWith('Ages_6-7/')&&f.format==='json'?{...f,data:Buffer.from(JSON.stringify({...plan('6-7'),title:'Other'}))}:f);
 assert.throws(()=>validateSiblingEntries(wrong),/title/);
 assert.throws(()=>validateSiblingEntries([...source.files,{name:'KDP/private.pdf',format:'pdf'}]),/consecutive/);
});
test('bounded exact-size grouping: six source files fit five lossless downloads',async()=>{
 const files=[18,18,18,8,9,10].map((n,i)=>({name:'file-'+i+'.txt',data:randomBytes(n*1000)}));
 const result=await packSiblingDownloads(files,{max:20000,count:5});
 assert.equal(result.files.length,5);assert.ok(result.files.every(f=>f.bytes<=20000));
 await assert.rejects(()=>packSiblingDownloads(files,{max:20000,count:4}),/five Etsy downloads/);
 await assert.rejects(()=>packSiblingDownloads(files,{max:1000,count:5}),/exceeds/);
});
test('bundle uses learning category and no separate companion website',()=>{
 const m=productMetadata({kind:'activity-book-bundle',price:3.99,useEmbeddedText:true},'Sibling.zip','digital');
 assert.equal(m.price,3.99);assert.equal(m.sectionTitle,'Hen & Bea Activity Books');
 const t=selectTaxonomy(m,[{id:50,name:'Toys & Games',children:[{id:51,name:'Learning & School',children:[]}]}]);assert.equal(t.id,51);
 const text=digitalListingText(m,[{name:'book.pdf',format:'pdf',bytes:123}]);assert.ok(text.description.includes('Three complete 40-page interior books'));
 assert.equal(companionRequested({type:'digital',sourceKind:'activity-book-bundle',metadata:m},new URLSearchParams({publicCompanionApproved:'yes'})),false);
 assert.equal(productMetadata({kind:'activity-book',price:3.99,useEmbeddedText:true},'Single.zip','digital').price,1.99);
});

test('new bundle-only mode uses one slot; existing four-item batches retain their original mode',()=>{
 assert.equal(siblingBatchMode(null),'bundle');assert.equal(siblingSlotCount('bundle'),1);assert.equal(siblingSlotCount('trio'),4);
 assert.equal(siblingBatchMode({items:[{}]}),'bundle');assert.equal(siblingBatchMode({items:[{},{},{},{}]}),'trio');
 assert.equal(siblingBatchMode({mode:'trio',items:[{},{},{},{}]}),'trio');
 assert.throws(()=>siblingBatchMode({mode:'bundle',items:[{},{},{},{}]}),/invalid/);
 assert.throws(()=>siblingBatchMode({items:[]}),/invalid/);
 assert.throws(()=>siblingSlotCount('unexpected'),/Invalid/);
});

test('actual upload controller prepares one or four reviews and blocks insufficient slots',async()=>{
 const controller=readFileSync(new URL('../public/sibling-book-upload.mjs',import.meta.url),'utf8').replace(/^import .*;\n/,'');
 for(const scenario of [{mode:'bundle',slots:1,expected:1},{mode:'trio',slots:4,expected:4},{mode:'trio',slots:1,expected:0},{mode:'bundle',slots:0,expected:0}]){
  const els={},storage=new Map(),posts=[];
  function el(id){return els[id]??={checked:id==='sibling-bundle-only',disabled:false,dataset:{remaining:String(scenario.slots)},files:[1,2,3],textContent:'',handlers:{},addEventListener(k,v){this.handlers[k]=v},replaceChildren(){},append(){}};}
  const doc={getElementById:el,querySelector:()=>({content:'csrf'}),createElement:()=>el('dummy'),createTextNode:s=>s};
  const prepare=async(files,{mode})=>({title:'Test',books:ages.map(age=>({age,file:new Blob([age])})),items:Array.from({length:siblingSlotCount(mode)},(_,i)=>({label:i?'Age '+i:'Bundle',kind:i?'activity-book':'activity-book-bundle',filename:'file'+i+'.zip',blob:{size:1,arrayBuffer:async()=>new Uint8Array([i]).buffer}}))});
  const fetch=async(path,opt)=>{let data;if(opt.method==='POST'){posts.push(JSON.parse(opt.body));data={id:String(posts.length).padStart(32,'0'),chunkBytes:1,phase:'ready_for_approval'};}else data={phase:'ready_for_approval'};return {ok:true,status:200,json:async()=>data};};
  new Function('document','sessionStorage','prepareSiblingSources','siblingBatchMode','siblingSlotCount','crypto','fetch','setTimeout',controller)(doc,{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},prepare,siblingBatchMode,siblingSlotCount,{subtle:{digest:async()=>new Uint8Array([1]).buffer}},fetch,fn=>fn());
  el('sibling-price').value='3.99';el('sibling-bundle-only').checked=scenario.mode==='bundle';el('sibling-bundle-only').handlers.change();
  await el('sibling-prepare').handlers.click();
  assert.equal(posts.length,scenario.expected,el('sibling-status').textContent);
  if(scenario.expected){assert.equal(el('sibling-bundle-only').disabled,true);assert.equal(posts[0].metadata.kind,'activity-book-bundle');assert.equal(posts[0].metadata.price,3.99);assert.equal(posts[0].bundleCompanions?.length||0,scenario.mode==='bundle'?3:0);await el('sibling-prepare').handlers.click();assert.equal(posts.length,scenario.expected,'Resuming must not create duplicate reviews');}
 }
});

test('long bundle titles keep the same bounded format as individual books',async()=>{
 const title='One Two Three Four Five Six Seven Eight Nine Ten Eleven Twelve';
 const fixtures=await Promise.all(ages.map(age=>fixture(age,{...plan(age),title})));
 const batch=await prepareSiblingSources(fixtures.map(f=>f.file),{mode:'bundle'});
 const bundle=await inspectSiblingBundle(Buffer.from(await batch.items[0].blob.arrayBuffer()));
 assert.equal(bundle.details.etsyTitle,'One Two Three Four Five Six Seven Eight Nine Ten - Print Ready Pack');
 assert.ok(bundle.details.etsyTitle.split(/\s+/).length<15);
 assert.ok(bundle.details.description.includes('Three complete printable editions'));
});


test('complete editions preserve page order and size; oversized non-image PDF fails safely',async()=>{
 const {completeEdition,directSiblingDownloads}=await import('../lib/sibling-direct-delivery.mjs');
 const a=await PDFDocument.create(),b=await PDFDocument.create();
 for(let i=0;i<20;i++)a.addPage([595.276,841.89]);
 for(let i=0;i<21;i++)b.addPage([595.276,841.89]);
 const edition={age:'4-5',pdfs:[{data:Buffer.from(await a.save())},{data:Buffer.from(await b.save())}]};
 const f=await completeEdition(edition,'01_Activity_Book_Ages_4-5.pdf');
 assert.equal(f.pages,41);assert.equal((await PDFDocument.load(f.data)).getPageCount(),41);
 await assert.rejects(()=>completeEdition(edition,'book.pdf',{max:100}),/single full-page image/);
 assert.equal(await directSiblingDownloads([edition,edition,edition],{count:3}),null);
});
