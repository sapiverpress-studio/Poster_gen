import {inspectArchive,ETSY_FILE_MAX} from './digital-archive.mjs';
import {digest,ETSY_LISTING_IMAGE_LIMIT} from './product-metadata.mjs';
import {activityBookEtsyTitle} from './activity-book.mjs';

const schema='sapiver-phonics-pack-v1';
const tags=['satpin phonics','phonics worksheets','early reading','cvc words','learn to read','phonics activities','word blending','word tracing','handwriting sheets','colouring activities','reception phonics','reading practice','a4 printable'];
const safe=(v,min,max)=>typeof v==='string'&&v.trim().length>=min&&v.length<=max&&!/[\x00-\x1f<>]/.test(v);
const pdfPath=/^Etsy\/[A-Za-z0-9_-]{1,80}\.pdf$/;
export async function inspectPhonicsBook(bytes){
 const archive=await inspectArchive(bytes);
 const byName=new Map(archive.files.map(f=>[f.name,f]));
 const control=byName.get('PHONICS_PACK.json');
 if(!control||control.bytes>16000)throw Error('Choose the Phonics Uploader ZIP, not the buyer Etsy ZIP or the KDP ZIP.');
 const m=JSON.parse(control.data.toString('utf8'));
 if(m?.schema!==schema||!safe(m.title,4,100)||!Array.isArray(m.books)||![1,4].includes(m.books.length)||!Array.isArray(m.previews)||m.previews.length!==ETSY_LISTING_IMAGE_LIMIT)throw Error('Invalid phonics listing manifest');
 const used=new Set([control.name]),ids=new Set(),hashes=new Set();
 const pdfs=m.books.map(b=>{
  if(!safe(b?.title,4,90)||!Number.isInteger(b.number)||b.number<1||b.number>4||ids.has(b.number)||!pdfPath.test(b.file)||used.has(b.file))throw Error('Invalid or repeated phonics book');
  const f=byName.get(b.file);
  if(!f||f.bytes>ETSY_FILE_MAX||f.sha256!==b.sha256||f.pages!==25||f.pagePoints.some(p=>Math.abs(p.width-595.276)>1||Math.abs(p.height-841.89)>1))throw Error('Phonics requires the matching A4 front cover and 24 interior pages.');
  used.add(b.file);ids.add(b.number);
  return {...f,name:b.file.slice(5)};
 });
 const images=[],alts=[],pages=new Set();
 for(const [i,p] of m.previews.entries()){
  const name='Previews/'+String(i+1).padStart(2,'0')+'.jpg', f=byName.get(name);
  if(p?.file!==name||!ids.has(p.book)||!Number.isInteger(p.page)||p.page<0||p.page>24||pages.has(p.book+':'+p.page)||!safe(p.alt,35,250)||!f||f.width<2000||f.height<2000||f.orientation||f.sha256!==p.sha256||hashes.has(f.sha256))throw Error('Invalid or repeated phonics listing image.');
  used.add(name);hashes.add(f.sha256);pages.add(p.book+':'+p.page);
  images.push(f.data);alts.push(p.alt);
 }
 if(!m.books.every(b=>pages.has(b.number+':0'))||archive.files.length!==used.size)throw Error('Each book needs its cover; unrelated or private files are not allowed.');
 const count=m.books.length,description=(count===1?'Practise SATPIN reading with '+m.books[0].title+'.':'Four progressive SATPIN workbooks covering 64 words: '+m.books.map(b=>b.title).join(', ')+'.')+' Each book has 24 activity and guide pages plus a front cover. Includes word-to-picture matching, handwriting, five colouring breaks and optional fingerspelling exercises. Created with AI assistance.';
 return {inspection:{...archive,files:pdfs},pdfs,details:{name:m.title,subject:'SATPIN early reading printables',etsyTitle:activityBookEtsyTitle(m.title),description,tags},
  gallery:{images,alts},delivery:{files:pdfs,contents:pdfs,split:false},
  instructions:'Download the PDF files directly. Print on A4 paper at actual size (100%). Every PDF starts with an optional front cover.',
  sku:'DG-PHONICS-'+digest(pdfs.map(p=>p.sha256).sort()).slice(0,22).toUpperCase()
 };
}
