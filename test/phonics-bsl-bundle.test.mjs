import test from 'node:test';
import assert from 'node:assert/strict';
import {PDFDocument} from 'pdf-lib';
import {prepareSiblingSources,crc32,writeStoredZip} from '../public/sibling-book-source.mjs';
import {inspectSiblingBundle} from '../lib/sibling-book-bundle.mjs';

const title="Hen and Bea's Light and Shadow",seed='same-day';
const entry=(name,value)=>{
 const data=value instanceof Uint8Array?value:new TextEncoder().encode(JSON.stringify(value));
 return {name,data,crc:crc32(data)};
};
async function source(plan,pdfName,count,wrongSize=false){
 const d=await PDFDocument.create();
 for(let i=0;i<count;i++)d.addPage(wrongSize?[612,792]:[595.276,841.89]);
 return writeStoredZip([entry('BOOK_PLAN.json',plan),entry('Etsy/'+pdfName,await d.save())]);
}
const books=await Promise.all(['4-5','5-6','6-7'].map(age=>{
 const areas=['bsl','spell','math','maze','hand','color','music'];
 const pages=Array.from({length:35},(_,i)=>({page:i+1,area:areas[i%areas.length],variant:'example',title:'Example'}));
 return source({title,age,seed,pages,endMatter:[36,37,38,39,40]},'Activity_Book_A4.pdf',41);
}));
const extra=(options={},count=15,wrongSize=false)=>source({schema:'phonics-bsl-v1',title,seed,pdfPages:15,...options},'Phonics_and_BSL_A4.pdf',count,wrongSize);
const inspect=async batch=>inspectSiblingBundle(Buffer.from(await batch.items[0].blob.arrayBuffer()));
test('optional fourth printable is a fifth buyer PDF with guide, not a fourth companion or fifth listing',async()=>{
 const batch=await prepareSiblingSources(books,{phonicsFile:await extra()});
 assert.equal(batch.items.length,4);
 assert.equal(batch.books.length,3);
 const result=await inspect(batch);
 assert.equal(result.editions.length,3);
 assert.equal(result.phonics.pages,15);
 assert.deepEqual(result.delivery.files.map(f=>f.name),['01_Activity_Book_Ages_4-5.pdf','02_Activity_Book_Ages_5-6.pdf','03_Activity_Book_Ages_6-7.pdf','04_Phonics_and_BSL.pdf','05_Start_Here.pdf']);
 assert.match(result.details.description,/15-page Phonics & BSL/);
 assert.ok(result.details.tags.includes('bsl fingerspelling'));
});
test('legacy bundles keep four buyer PDFs and unchanged listing scope',async()=>{
 const batch=await prepareSiblingSources(books,{mode:'bundle'});
 const result=await inspect(batch);
 assert.equal(batch.items.length,1);
 assert.equal(result.phonics,null);
 assert.equal(result.delivery.files.length,4);
 assert.equal(result.delivery.files.at(-1).name,'04_Start_Here.pdf');
});
test('rejects unrelated edition, wrong PDF page count, and wrong A4 dimensions',async()=>{
 const other=await extra({seed:'wrong-batch'});
 await assert.rejects(prepareSiblingSources(books,{phonicsFile:other}),/same Worksheet Forge batch/);
 for(const fixture of [await extra({},14),await extra({},15,true)]){
  const batch=await prepareSiblingSources(books,{phonicsFile:fixture});
  await assert.rejects(inspect(batch),/15-page A4 PDF/);
 }
});
