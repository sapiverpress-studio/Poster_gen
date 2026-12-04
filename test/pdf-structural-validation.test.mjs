import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import {PDFDocument,PDFName,PDFString} from 'pdf-lib';
import {inspectDigitalFile,inspectArchive,zipFiles} from '../lib/digital-archive.mjs';

test('valid image-heavy printable PDF containing /JS binary bytes is accepted unchanged',async()=>{
 const original=await sharp({create:{width:32,height:32,channels:3,background:'#dfa5a3'}}).jpeg().toBuffer();
 // JPEG COM marker: legitimate image data with an incidental PDF-like token.
 const payload=Buffer.from('artwork /JS bytes /Launch /OpenAction ');
 const marker=Buffer.alloc(4);marker.writeUInt16BE(0xfffe,0);marker.writeUInt16BE(payload.length+2,2);
 const jpeg=Buffer.concat([original.subarray(0,2),marker,payload,original.subarray(2)]);
 await sharp(jpeg).raw().toBuffer();
 // pdf-lib's JPEG reader requires an independent zero-offset ArrayBuffer.
 const doc=await PDFDocument.create();const image=await doc.embedJpg(Uint8Array.from(jpeg));
 for(let i=0;i<41;i++)doc.addPage([595.276,841.89]).drawImage(image,{x:0,y:0,width:595.276,height:841.89});
 const pdf=Buffer.from(await doc.save({useObjectStreams:false}));
 assert.match(pdf.toString('latin1'),/\/(JS|Launch|OpenAction)\b/);
 const name='Ages_4-5/Activity_Book_A4.pdf';
 const info=await inspectDigitalFile(name,pdf);
 assert.equal(info.pages,41);
 assert.ok(info.pagePoints.every(p=>Math.abs(p.width-595.276)<1&&Math.abs(p.height-841.89)<1));
 const zip=await zipFiles([{name,data:pdf}]);const inspected=await inspectArchive(zip);
 assert.deepEqual(inspected.files[0].data,pdf);
});
test('reject actual active PDF keys and names including compressed objects',async()=>{
 for(const useObjectStreams of [false,true]){
  for(const key of ['JavaScript','JS','Launch','EmbeddedFile','EmbeddedFiles','RichMedia','OpenAction','AA','XFA','FileAttachment']){
   const doc=await PDFDocument.create();doc.addPage();
   doc.catalog.set(PDFName.of(key),PDFString.of('blocked'));
   const pdf=Buffer.from(await doc.save({useObjectStreams}));
   await assert.rejects(inspectDigitalFile('active.pdf',pdf),/Active PDF objects/);
  }
  for(const type of ['JavaScript','Launch','EmbeddedFile','RichMedia','FileAttachment']){
   const doc=await PDFDocument.create();doc.addPage();
   const action=doc.context.obj({S:PDFName.of(type)});
   doc.catalog.set(PDFName.of('Test'),doc.context.register(action));
   await assert.rejects(inspectDigitalFile('active.pdf',Buffer.from(await doc.save({useObjectStreams}))),/Active PDF objects/);
  }
 }
});
test('reject escaped active names, invalid files and oversized page counts',async()=>{
 const doc=await PDFDocument.create();doc.addPage();
 doc.catalog.set(PDFName.of('OpenAction'),PDFString.of('blocked'));
 const pdf=Buffer.from(await doc.save({useObjectStreams:false}));
 // Same byte length is not needed: pdf-lib rebuilds its index by parsing objects.
 const escaped=Buffer.from(pdf.toString('latin1').replace('/OpenAction','/Open#41ction'),'latin1');
 await assert.rejects(inspectDigitalFile('escaped.pdf',escaped),/Active PDF objects/);
 await assert.rejects(inspectDigitalFile('broken.pdf',Buffer.from('not pdf')),/Invalid or active PDF/);
 const large=await PDFDocument.create();for(let i=0;i<101;i++)large.addPage();
 await assert.rejects(inspectDigitalFile('too-many.pdf',Buffer.from(await large.save())),/page count/);
});
