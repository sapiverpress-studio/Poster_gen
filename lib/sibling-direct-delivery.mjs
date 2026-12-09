import {PDFDocument, StandardFonts, rgb} from 'pdf-lib';
import sharp from 'sharp';
import {pageImage} from './activity-book.mjs';
import {inspectDigitalFile, ETSY_FILE_MAX, ETSY_FILE_COUNT} from './digital-archive.mjs';

// The original archives, SKU and companion hashes remain untouched. Only buyer
// delivery copies may be recompressed. Prefer a lossless merge where it fits.
export async function completeEdition(edition, name, {max=ETSY_FILE_MAX}={}){
 const limit=Math.min(max,19_500_000);
 const docs=[];
 for(const pdf of edition.pdfs) docs.push(await PDFDocument.load(pdf.data,{updateMetadata:false}));
 const pages=docs.flatMap(d=>d.getPages());
 if(pages.length!==41) throw Error('Expected exactly 41 buyer PDF pages');
 const merged=await PDFDocument.create();
 for(const doc of docs) for(const p of await merged.copyPages(doc,doc.getPageIndices())) merged.addPage(p);
 let data=docs.length===1?Buffer.from(edition.pdfs[0].data):Buffer.from(await merged.save());
 if(data.length>limit){
  // Only the verified full-page RGB JPEG layout may be rebuilt. All other
  // layouts, annotations, or oversized content use the original ZIP fallback.
  const images=[];
  for(const page of pages){
   if(page.node.Annots()?.size()) throw Error('Cannot rebuild annotated book page');
   images.push(await pageImage(page,{original:true}));
  }
  data=null;
  for(const quality of [75,70,65]){
   const target=await PDFDocument.create();
   for(let i=0;i<pages.length;i++){
    const source=images[i], meta=await sharp(source).metadata();
    const candidate=await sharp(source,{failOn:'warning'}).jpeg({quality,chromaSubsampling:'4:2:0',mozjpeg:true}).toBuffer();
    const jpg=candidate.length<source.length?candidate:source;
    const check=await sharp(jpg).metadata();
    if(check.width!==meta.width||check.height!==meta.height) throw Error('Image dimensions changed');
    const page=target.addPage([pages[i].getWidth(),pages[i].getHeight()]);
    const image=await target.embedJpg(jpg);
    page.drawImage(image,{x:0,y:0,width:page.getWidth(),height:page.getHeight()});
   }
   const result=Buffer.from(await target.save());
   if(result.length<=limit){data=result;break;}
  }
  if(!data)return null;
 }
 const info=await inspectDigitalFile(name,data);
 if(info.pages!==41||info.pagePoints.some((p,i)=>Math.abs(p.width-pages[i].getWidth())>.02||Math.abs(p.height-pages[i].getHeight())>.02)) throw Error('Buyer PDF page dimensions or count changed');
 return {...info,data};
}
const navy=rgb(.13,.27,.34),ink=rgb(.14,.20,.24), white=rgb(1,1,1);
async function guidePDF(editions, files, title, instructions, licence, phonics){
 const doc=await PDFDocument.create(), regular=await doc.embedFont(StandardFonts.Helvetica), bold=await doc.embedFont(StandardFonts.HelveticaBold);
 let p,y;
 const line=(text,{font=regular,size=11,color=ink,x=42}={})=>{
  if(y<65)start(false);
  p.drawText(text,{x,y,font,size,color});y-=size+6;
 };
 const start=(first)=>{
  p=doc.addPage([595.276,841.89]);
  p.drawRectangle({x:0,y:730,width:595.276,height:112,color:navy});
  p.drawText('SAPIVER PRESS  /  HEN & BEA',{x:42,y:805,font:bold,size:11,color:white});
  p.drawText(first?'Start here':'Start here - continued',{x:42,y:760,font:bold,size:28,color:white});
  p.drawText('Digital download only  |  Household activity books',{x:42,y:31,font:regular,size:9,color:navy});
  y=704;
 };
 const paragraph=(value,opts={})=>{
  const font=opts.font||regular,size=opts.size||11;
  for(const segment of String(value).split(/\r?\n/)){
   let text='';
   for(const word of segment.split(/\s+/)){
    if(!word)continue;
    const next=text?text+' '+word:word;
    if(font.widthOfTextAtSize(next,size)>510&&text){line(text,opts);text=word;}
    else text=next;
    // Avoid clipping long tokens, including pasted support URLs.
    while(font.widthOfTextAtSize(text,size)>510){
     let n=text.length-1;while(n>0&&font.widthOfTextAtSize(text.slice(0,n),size)>510)n--;
     if(!n)throw Error('Unsupported customer guide character');
     line(text.slice(0,n),opts);text=text.slice(n);
    }
   }
   if(text)line(text,opts);else y-=8;
  }
  y-=6;
 };
 const section=text=>{if(y<105)start(false);y-=9;paragraph(text,{font:bold,size:15,color:navy});};
 start(true);
 paragraph(title,{font:bold,size:15,color:navy});
 section('01  Choose a book');
 paragraph('Three complete A4 activity books. Choose the edition(s) you need. No ZIP extraction required.');
 files.forEach((f,i)=>paragraph((editions[i]?'Ages '+editions[i].age:'Phonics & BSL Fingerspelling (early readers)')+'  |  '+f.name,{font:bold,size:10}));
 section('02  Print your activities');
 paragraph(instructions);
 if(phonics)paragraph('The separate Phonics & BSL PDF has 15 pages including three word-matched colouring pages, the cover and answers.');
 paragraph('Each age-band PDF contains one cover and 40 interior pages. Print a test page first and select only the pages you need. Grayscale printing is optional where colour is not required.');
 section('03  Household licence');
 paragraph(licence);
 section('04  Need help?');
 paragraph('If downloads fail in the Etsy app, sign in at etsy.com in a browser and open Purchases. Contact Sapiver Prints through your Etsy order for missing files or printing problems.');
 paragraph('More from Hen & Bea: suite.sapiverpress.co.uk',{font:bold,color:navy,size:10});
 doc.setTitle('Hen & Bea - Start Here');doc.setAuthor('Sapiver Press');
 return Buffer.from(await doc.save());
}
export const DIRECT_INSTRUCTIONS='Download the age-specific PDF(s) you need and open them directly; no ZIP extraction is needed. Select A4 portrait and actual size (100%) if your printer supports the margins, or Fit to printable area if the border is clipped.';
export async function directSiblingDownloads(editions,{title,instructions,licence,phonics=null,max=ETSY_FILE_MAX,count=ETSY_FILE_COUNT}={}){
 if(editions.length!==3||count<(phonics?5:4))return null;
 const files=[];
 // Short, stable, Etsy-safe names; avoid theme punctuation in file names.
 for(let i=0;i<editions.length;i++){
  const age=editions[i].age;
  const f=await completeEdition(editions[i],String(i+1).padStart(2,'0')+'_Activity_Book_Ages_'+age+'.pdf',{max});
  if(!f)return null;
  files.push(f);
 }
 if(phonics)files.push(phonics);
 const guide=await guidePDF(editions,files,title,instructions,licence,phonics);
 const guideInfo=await inspectDigitalFile(phonics?'05_Start_Here.pdf':'04_Start_Here.pdf',guide);
 files.push({...guideInfo,data:guide,generated:true});
 if(files.some(f=>f.bytes>max))return null;
 return {files,contents:files,split:false};
}
