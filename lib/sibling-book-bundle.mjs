import {PDFDocument} from 'pdf-lib';
import sharp from 'sharp';
import {inspectArchive,zipFiles,ETSY_FILE_MAX,ETSY_FILE_COUNT} from './digital-archive.mjs';
import {bookDetails,pageImage,activityBookEtsyTitle} from './activity-book.mjs';
import {digest,ETSY_LISTING_IMAGE_LIMIT} from './product-metadata.mjs';
import {bookGallerySamples} from './book-gallery.mjs';
import {directSiblingDownloads,DIRECT_INSTRUCTIONS} from './sibling-direct-delivery.mjs';
export const AGE_SETS=['4-5,5-6,6-7','5-6,6-7,7-8'];
export async function packSiblingDownloads(files,{zip=zipFiles,max=ETSY_FILE_MAX,count=ETSY_FILE_COUNT}={}){
 const sized=await Promise.all(files.map(async f=>({f,bytes:(await zip([f])).length})));
 sized.sort((a,b)=>b.bytes-a.bytes||a.f.name.localeCompare(b.f.name));
 const groups=[];
 for(const {f,bytes} of sized){
  if(bytes>max)throw Error('A PDF exceeds the Etsy file limit: '+f.name);
  let placed=false;
  for(const g of groups){if((await zip([...g,f])).length<=max){g.push(f);placed=true;break;}}
  if(!placed)groups.push([f]);
 }
 if(groups.length>count)throw Error('Sibling bundle needs more than five Etsy downloads. No files were altered; use smaller printable PDFs.');
 const result=[];
 for(let i=0;i<groups.length;i++){
  const data=await zip(groups[i]);if(data.length>max)throw Error('Final ZIP exceeds Etsy limit');
  result.push({name:'Sibling_Bundle_Download_'+(i+1)+'.zip',data,bytes:data.length,sha256:digest(data)});
 }
 return {files:result,contents:files,split:result.length>1};
}
const EXTRA_PREFIX='Phonics_BSL/';
function phonicsEdition(files,main){
 const extra=files.filter(f=>f.name.startsWith(EXTRA_PREFIX));
 if(!extra.length)return null;
 const manifest=extra.find(f=>f.name===EXTRA_PREFIX+'BOOK_PLAN.json');
 const pdf=extra.find(f=>f.name===EXTRA_PREFIX+'Phonics_and_BSL_A4.pdf');
 if(extra.length!==2||!manifest||manifest.bytes>100000||!pdf||pdf.format!=='pdf'||pdf.bytes>19_000_000||pdf.pages!==15||pdf.pagePoints.length!==15||pdf.pagePoints.some(p=>Math.abs(p.width-595.276)>1||Math.abs(p.height-841.89)>1))throw Error('Phonics & BSL requires one 15-page A4 PDF and its manifest.');
 const plan=JSON.parse(manifest.data.toString('utf8'));
 if(plan.schema!=='phonics-bsl-v1'||plan.pdfPages!==15||plan.title!==main.title||plan.seed!==main.seed)throw Error('Phonics & BSL must match the exact title and generation seed.');
 return {...pdf,name:'04_Phonics_and_BSL.pdf'};
}
export function validateSiblingEntries(files){
 files=files.filter(f=>!f.name.startsWith(EXTRA_PREFIX));
 const editions=[];
 for(const age of ['4-5','5-6','6-7','7-8']){
  const prefix='Ages_'+age+'/',group=files.filter(f=>f.name.startsWith(prefix));
  if(!group.length)continue;
  const manifests=group.filter(f=>f.name===prefix+'BOOK_PLAN.json');
  if(manifests.length!==1||manifests[0].bytes>2_000_000)throw Error('Each age needs one book plan');
  const plan=JSON.parse(manifests[0].data.toString('utf8')),details=bookDetails(plan);
  if(plan.age.replace(/[–\s]/g,v=>v==='–'?'-':'')!==age)throw Error('Age folder and book plan differ');
  const pdfs=group.filter(f=>f.format==='pdf').sort((a,b)=>a.name.localeCompare(b.name,'en',{numeric:true}));
  if(group.length!==pdfs.length+1||!pdfs.length)throw Error('Unexpected sibling edition file');
  let page=1;
  pdfs.forEach((f,i)=>{
   const name=f.name.slice(prefix.length);if(name==='Activity_Book_A4.pdf'&&pdfs.length===1&&f.pages===41&&f.pagePoints.every(p=>Math.abs(p.width-595.276)<=1&&Math.abs(p.height-841.89)<=1)){page=42;return;}const m=/^Activity_Book_Part_(\d+)_PDF_Pages_(\d+)-(\d+)\.pdf$/.exec(name);
   if(!m||Number(m[1])!==i+1||Number(m[2])!==page||Number(m[3])!==page+f.pages-1||f.pagePoints.some(p=>Math.abs(p.width-595.276)>1||Math.abs(p.height-841.89)>1))throw Error('Invalid or missing A4 PDF page range');
   page+=f.pages;
  });
  if(page!==42)throw Error('Each sibling edition must have 41 A4 pages');
  editions.push({age,plan,details,manifestHash:manifests[0].sha256,pdfs:pdfs.map(f=>({...f,name:'Ages_'+age+'_'+f.name.slice(prefix.length)}))});
 }
 if(!AGE_SETS.includes(editions.map(e=>e.age).join(','))||files.length!==editions.reduce((n,e)=>n+1+e.pdfs.length,0))throw Error('Choose three consecutive age editions from Worksheet Forge');
 if(new Set(editions.map(e=>e.plan.title)).size!==1||new Set(editions.map(e=>e.plan.seed)).size!==1||typeof editions[0].plan.seed!=='string'||!editions[0].plan.seed)throw Error('Books must share the exact title and generation seed');
 return editions;
}
export async function inspectSiblingBundle(bytes,{instructions:approvedInstructions='',licence:approvedLicence=''}={}){
 const outer=await inspectArchive(bytes),editions=validateSiblingEntries(outer.files),title=editions[0].plan.title,range=editions[0].age[0]+'–'+editions.at(-1).age.at(-1);
 const phonics=phonicsEdition(outer.files,editions[0].plan);
 const ages=editions.map(e=>e.age.replace('-','–')).join(', ');
 const tags=[...new Set([...(phonics?['phonics printable','bsl fingerspelling','satpin activities']:[]),'progressive learning','sibling activities','family activity pack','printable kids pack','homeschool bundle','kids colouring','activity book bundle','ages '+range.replace('–',' '),...editions.flatMap(e=>e.details.tags.filter(t=>!/^ages\s/.test(t)))])].filter(s=>s.length<=20).slice(0,13);
 if(tags.length!==13)throw Error('Not enough distinct bundle tags');
 const etsyTitle=activityBookEtsyTitle(title);
 const legacyInstructions='Download and unzip ALL numbered ZIP files. The PDF filenames identify the age range and page range. Print on A4 at actual size (100%). Each edition includes a front cover and 40 interior pages.';
 const custom=[legacyInstructions,DIRECT_INSTRUCTIONS].reduce((s,prefix)=>s===prefix?'':s.startsWith(prefix+' ')?s.slice(prefix.length+1):s,approvedInstructions).trim();
 const licence=approvedLicence||'Personal use by one household only. Print copies for children in that household. Do not redistribute or resell digital files.';
 const pdfs=[...editions.flatMap(e=>e.pdfs),...(phonics?[phonics]:[])];
 let instructions=DIRECT_INSTRUCTIONS+(custom?' '+custom:''),delivery=null;
 // Preserve explicit ZIP-specific custom instructions rather than contradict them.
 if(!/\b(?:unzip|zip files|zip archive|numbered zips)\b/i.test(custom)){
  try{delivery=await directSiblingDownloads(editions,{title,instructions,licence,phonics});}catch(err){
   // Nonstandard source layouts or unsupported guide glyphs must never be
   // silently rebuilt; retain the already validated original delivery.
   console.warn('Complete sibling PDF unavailable; using original ZIP delivery');
  }
 }
 if(!delivery){
  instructions=legacyInstructions+(custom?' '+custom:'');
  const guide=Buffer.from(instructions+'\n\n'+licence+'\n');
  delivery=await packSiblingDownloads([...pdfs,{name:'READ_ME_FIRST.txt',format:'txt',generated:true,data:guide,bytes:guide.length,sha256:digest(guide)}]);
 }
 const areas={math:'maths',spell:'spelling',maze:'mazes',hand:'handwriting',color:'colouring',music:'music',bsl:'BSL fingerspelling'};
 const shared=Object.keys(areas).filter(k=>editions.every(e=>e.plan.pages.some(p=>p.area===k))).map(k=>areas[k]).join(', ');
 const details={name:(title+' – Progressive Learning Pack').slice(0,100),subject:'Three ages: '+ages,etsyTitle,description:title+' — Progressive Learning Activity Pack for ages '+range+'. Three complete printable editions for ages '+ages+' (120 numbered interior pages plus three covers). Choose the level that suits your child and move on to harder activities as their skills develop, or let siblings colour and explore the same theme together at different levels. '+(phonics?'Includes a fourth printable: 15-page Phonics & BSL Fingerspelling for early readers. Practise SATPIN sound blending, writing and BSL alphabet handshapes, plus three word-matched colouring pages. ':'')+'Practise age-appropriate '+shared+'. Created with AI assistance. Not a complete curriculum or sign language course.',tags};
 return {inspection:{...outer,files:pdfs},editions,phonics,details,delivery,instructions,licence,sku:'DG-SIBLING-'+digest(pdfs.map(f=>f.sha256)).slice(0,24).toUpperCase()};
}
export async function siblingBundlePreviews(bundle){
 const docs=await Promise.all(bundle.editions.map(async e=>(await Promise.all(e.pdfs.map(p=>PDFDocument.load(p.data,{updateMetadata:false})))).flatMap(d=>d.getPages())));
 const coverImages=await Promise.all(docs.map(p=>pageImage(p[0],{original:true})));
 const coverWidth=660,coverHeight=934,top=480;
 const composites=await Promise.all(coverImages.map(async (c,i)=>({input:await sharp(c).resize(coverWidth,coverHeight,{fit:'contain',background:'#fff'}).jpeg({quality:95}).toBuffer(),left:170+i*700,top})));
 const svg=Buffer.from('<svg width="2400" height="2400"><rect width="2400" height="2400" fill="#f7f2e7"/><text x="1200" y="170" font-size="80" font-weight="bold" text-anchor="middle" fill="#26394d">PROGRESSIVE LEARNING PACK</text><text x="1200" y="285" font-size="56" text-anchor="middle" fill="#26394d">Three levels · learn at your own pace</text>'+bundle.editions.map((e,i)=>'<text x="'+(500+i*700)+'" y="1550" font-size="68" font-weight="bold" text-anchor="middle" fill="#26394d">Ages '+e.age.replace('-','–')+'</text>').join('')+'<text x="1200" y="1770" font-size="72" text-anchor="middle" fill="#26394d">3 complete printable books</text><text x="1200" y="1900" font-size="60" text-anchor="middle" fill="#26394d">'+(bundle.phonics?'Plus Phonics &amp; BSL Fingerspelling':'120 interior pages + 3 covers')+'</text><text x="1200" y="2050" font-size="52" text-anchor="middle" fill="#26394d">Learn at your level · colour together</text><text x="1200" y="2260" font-size="48" text-anchor="middle" fill="#26394d">A4 PDF · digital download · no physical item</text></svg>');
 const lead=await sharp(svg).composite(composites).jpeg({quality:94}).toBuffer();
 const extra=[];
 if(bundle.phonics){
  const pdf=await PDFDocument.load(bundle.phonics.data,{updateMetadata:false});
  for(const [index,alt] of [[0,'Phonics & BSL Fingerspelling printable cover'],[3,'Actual SATPIN sound blending activity'],[4,'Actual BSL alphabet fingerspelling and writing activity'],[11,'Actual tap colouring page with the matching SATPIN word, BSL handshapes and tracing']]){
   extra.push({image:await pageImage(pdf.getPage(index),{original:true}),alt});
  }
 }
 const samples=await bookGallerySamples(bundle.editions.map(e=>e.plan),(edition,index)=>pageImage(docs[edition][index],{original:true}),{count:ETSY_LISTING_IMAGE_LIMIT-1-coverImages.length-extra.length,reserved:[...coverImages,...extra.map(v=>v.image)]});
 // Let buyers see the full range immediately, not four successive cover shots.
 const gallery=[
  {image:lead,alt:'Three actual book covers shown together, with age ranges and the 120 interior page progressive learning bundle.'+(bundle.phonics?' Includes a fourth Phonics & BSL printable.':'')},
  ...samples.slice(0,5),
  ...extra,
  ...samples.slice(5,7),
  ...coverImages.map((image,i)=>({image,alt:'Full front cover of the printable activity book, ages '+bundle.editions[i].age.replace('-','–')+'.'})),
  ...samples.slice(7)
 ];
 return {images:gallery.map(s=>s.image),alts:gallery.map(s=>s.alt)};
}
