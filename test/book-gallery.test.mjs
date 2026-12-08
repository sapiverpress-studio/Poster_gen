import test from 'node:test';
import assert from 'node:assert/strict';
import {bookGallerySamples,rankedBookPages} from '../lib/book-gallery.mjs';
import {productMetadata} from '../lib/product-metadata.mjs';

const areas=['math','spell','bsl','music','maze','color','hand'];
const makePlan=age=>({age,pages:Array.from({length:35},(_,i)=>({
 page:i+1,area:areas[i%7],title:i===8?'Word Search':'Worksheet '+(i+1)
}))});

test('gallery puts every subject up front, prioritises word search and represents all three ages',async()=>{
 const plans=['4-5','5-6','6-7'].map(makePlan);
 const first=[...rankedBookPages(plans)].slice(0,7);
 assert.deepEqual(first.map(p=>p.area),['color','maze','bsl','music','spell','hand','math']);
 assert.equal(first[4].title,'Word Search');
 const read=(edition,page)=>Buffer.from(edition+'/'+page);
 const result=await bookGallerySamples(plans,read,{count:16});
 assert.equal(result.length,16);
 assert.equal(new Set(result.map(r=>r.image.toString())).size,16);
 assert.equal(new Set(result.map(r=>r.alt.match(/Ages \d–\d/)[0])).size,3);
 assert.ok(result.every(r=>r.alt.length>=35&&r.alt.length<=250));
 const single=await bookGallerySamples(plans.slice(0,1),read,{count:19});
 assert.equal(single.length,19);
});
test('the same real JPEG is never reused to fill gallery space',async()=>{
 const plans=['4-5','5-6','6-7'].map(makePlan);
 const cover=Buffer.from('cover');
 const result=await bookGallerySamples(plans,(e,p)=>p%2?cover:Buffer.from('same interior everywhere'),{count:16,reserved:[cover]});
 assert.equal(result.length,1);
});
test('the book uploader accepts exactly twenty manual alt descriptions',()=>{
 const digitalAltTexts=Array.from({length:20},(_,i)=>'Full printable activity book preview for page '+(i+1)).join('\n');
 const input={kind:'activity-book-bundle',price:3.99,useEmbeddedText:true,digitalAltTexts};
 assert.equal(productMetadata(input,'Book.zip','digital').digitalAltTexts.length,20);
 assert.throws(()=>productMetadata({...input,digitalAltTexts:digitalAltTexts+'\n'+digitalAltTexts.split('\n')[0]},'Book.zip','digital'),/alt description/);
});
