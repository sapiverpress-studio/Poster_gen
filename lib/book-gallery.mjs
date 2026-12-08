import {digest,ETSY_LISTING_IMAGE_LIMIT} from './product-metadata.mjs';

const categories=['color','maze','bsl','music','spell','hand','math'];
const spotlight={
 color:/colou?r/, maze:/challenge/, bsl:/fingerspell/, music:/symbols|notation/,
 spell:/word.?search|\bsearch\b/i, hand:/trace|tracing/, math:/addition|subtraction/
};

// First pass is one example of each available subject. Later passes alternate
// subjects, prefer unseen kinds of exercise, and spread the samples across ages.
export function* rankedBookPages(plans){
 const preferred=plans.length===3?[1,0,2]:plans.map((_,i)=>i);
 const sources=plans.flatMap((plan,edition)=>plan.pages.map(page=>({page:page.page,area:page.area,title:page.title,variant:page.variant,edition,age:plan.age})));
 const editionCounts=plans.map(()=>0), chosen=new Set(), variants=new Set();
 const variantOf=p=>p.area+':' + String(p.variant||p.title).trim().toLowerCase();
 for(let pass=0;chosen.size<sources.length;pass++){
  const start=chosen.size;
  for(const area of categories){
   const picks=sources.filter(p=>p.area===area&&!chosen.has(p));
   picks.sort((a,b)=>(pass===0?Number(featured(b))-Number(featured(a)):0)
    || Number(variants.has(variantOf(a)))-Number(variants.has(variantOf(b)))
    || editionCounts[a.edition]-editionCounts[b.edition]
    || preferred.indexOf(a.edition)-preferred.indexOf(b.edition)||a.page-b.page);
   const pick=picks[0];
   if(!pick)continue;
   chosen.add(pick);variants.add(variantOf(pick));editionCounts[pick.edition]++;
   yield pick;
  }
  if(chosen.size===start)break;
 }
}
function featured(p){return !!spotlight[p.area]?.test((p.title+' '+(p.variant||'')).toLowerCase());}

export async function bookGallerySamples(plans,readPage,{count,reserved=[]}){
 if(!Number.isInteger(count)||count<1||count>ETSY_LISTING_IMAGE_LIMIT)throw Error('Invalid book gallery size');
 const seen=new Set(reserved.map(digest)),samples=[];
 for(const p of rankedBookPages(plans)){
  const image=await readPage(p.edition,p.page),hash=digest(image);
  if(seen.has(hash))continue;
  seen.add(hash);
  const age=p.age.replace(/\s*[-–]\s*/,'–');
  samples.push({image,alt:'Ages '+age+' · printable activity page '+p.page+': '+p.title+(/[.!?]$/.test(p.title)?'':'.')});
  if(samples.length===count)break;
 }
 return samples;
}
