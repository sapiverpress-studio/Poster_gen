import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {PDFDocument,PDFName} from 'pdf-lib';
import sharp from 'sharp';
import {activityBookListingHero,activityBookHeroAlt} from '../lib/activity-book-listing-images.mjs';
import {activityBookPreviews} from '../lib/activity-book.mjs';
import {siblingBundlePreviews} from '../lib/sibling-book-bundle.mjs';

const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const colours=['#dd243b','#277bc7','#a154a1','#e4a029'];
const title='Hen & Bea’s Spring Garden';
async function cornerCover(){
 return sharp(Buffer.from('<svg width="2000" height="2828"><rect width="1000" height="1414" fill="'+colours[0]+'"/><rect x="1000" width="1000" height="1414" fill="'+colours[1]+'"/><rect y="1414" width="1000" height="1414" fill="'+colours[2]+'"/><rect x="1000" y="1414" width="1000" height="1414" fill="'+colours[3]+'"/></svg>')).jpeg({quality:95}).toBuffer();
}
async function checkCorners(image,{left,top,width,height}){
 const {data,info}=await sharp(image).removeAlpha().raw().toBuffer({resolveWithObject:true});
 for(const [i,[x,y]] of [[.15,.15],[.85,.15],[.15,.85],[.85,.85]].entries()){
  const offset=(Math.round(top+y*height)*info.width+Math.round(left+x*width))*info.channels;
  const expected=colours[i].slice(1).match(/../g).map(c=>parseInt(c,16));
  expected.forEach((v,c)=>assert.ok(Math.abs(v-data[offset+c])<8,'all four original cover quadrants must survive uncropped and unobscured'));
 }
}

test('single listing hero preserves the original cover and real samples in full',async()=>{
 const cover=await cornerCover(),before=hash(cover);
 const image=await activityBookListingHero({covers:[cover],ages:['7-8'],title,samples:[cover,cover]});
 const m=await sharp(image).metadata();assert.equal(m.format,'jpeg');assert.equal(m.width,2400);assert.equal(m.height,2400);
 await checkCorners(image,{left:210,top:720,width:790,height:1117});
 await checkCorners(image,{left:1175,top:940,width:510,height:722});
 await checkCorners(image,{left:1730,top:940,width:510,height:722});
 assert.equal(hash(cover),before,'the source artwork must not be mutated');
});

test('both supported sibling age sets keep every original cover and readable age-specific copy',async()=>{
 const cover=await cornerCover(),before=hash(cover);
 for(const ages of [['4-5','5-6','6-7'],['5-6','6-7','7-8']]){
  const image=await activityBookListingHero({covers:[cover,cover,cover],ages,title});
  for(let i=0;i<3;i++)await checkCorners(image,{left:160+i*720,top:815,width:640,height:905});
  const alt=activityBookHeroAlt({title,ages});
  for(const age of ages)assert.ok(alt.includes(age.replace('-','–')));
  assert.ok(alt.includes('120 interior pages'));assert.ok(alt.includes('digital download'));
 }
 assert.equal(hash(cover),before);
});

test('long and XML-sensitive themes render safely; image-specific alts fit Etsy limits',async()=>{
 const cover=await cornerCover();
 for(const name of ['Hen & Bea’s "Print & Play"',('Wide Spring Garden ').repeat(6).slice(0,100)]){
  await activityBookListingHero({covers:[cover],ages:['5-6'],title:name,samples:[cover]});
  for(const ages of [['5-6'],['4-5','5-6','6-7']]){
   const alt=activityBookHeroAlt({title:name,ages});assert.ok(alt.length<=250);assert.ok(!/[<>\x00-\x1f]/.test(alt));
  }
 }
 await assert.rejects(()=>activityBookListingHero({covers:[cover,cover],ages:['5-6','6-7'],title}),/Verified book/);
 await assert.rejects(()=>activityBookListingHero({covers:[cover],ages:['unknown'],title}),/Verified book/);
});

async function bookFixture(age,cover,sample){
 const doc=await PDFDocument.create();
 const images=[cover,sample].map(data=>doc.context.register(doc.context.stream(data,{Type:'XObject',Subtype:'Image',Width:2000,Height:2828,ColorSpace:'DeviceRGB',BitsPerComponent:8,Filter:'DCTDecode'})));
 for(let i=0;i<41;i++){
  const page=doc.addPage([595.275591,841.889764]);
  page.node.set(PDFName.of('Resources'),doc.context.obj({XObject:{Im0:images[i===0?0:1]}}));
  page.node.set(PDFName.of('Contents'),doc.context.register(doc.context.stream('q\n595.275591 0 0 841.889764 0 0 cm\n/Im0 Do\nQ\n')));
 }
 const data=Buffer.from(await doc.save({useObjectStreams:false}));
 return {age,plan:{title,age,seed:'same-test-batch',pages:Array.from({length:35},(_,i)=>({page:i+1,area:['math','bsl','music'][i%3],title:'Actual activity'})),endMatter:[36,37,38,39,40]},details:{name:title,age},pdfs:[{data}]};
}

test('both real PDF preview paths use the new hero and retain three full-page samples without changing PDFs',async()=>{
 const cover=await cornerCover(),sample=await sharp(cover).negate().jpeg({quality:95}).toBuffer();
 const books=await Promise.all(['4-5','5-6','6-7'].map(age=>bookFixture(age,cover,sample)));
 const before=books.map(book=>hash(book.pdfs[0].data));
 const single=await activityBookPreviews(books[0]),bundle=await siblingBundlePreviews({editions:books});
 for(const result of [single,bundle]){
  assert.equal(result.images.length,4);assert.equal(result.alts.length,4);assert.ok(result.alts.every(alt=>alt.length<=250));
  assert.equal((await sharp(result.images[0]).metadata()).width,2400);
  for(const page of result.images.slice(1)){const m=await sharp(page).metadata();assert.equal(m.width,2000);assert.equal(m.height,2828);}
 }
 assert.deepEqual(books.map(book=>hash(book.pdfs[0].data)),before);
 assert.match(single.alts[0],/Original cover and actual activity pages/);
 assert.match(bundle.alts[0],/Three original covers/);
});
