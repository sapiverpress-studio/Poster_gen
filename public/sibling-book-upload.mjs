import {prepareSiblingSources,siblingBatchMode,siblingSlotCount} from './sibling-book-source.mjs';
const section=document.getElementById('bulk-sibling-fields');
if(section){
 const input=document.getElementById('sibling-zips'),run=document.getElementById('sibling-prepare'),status=document.getElementById('sibling-status'),reviews=document.getElementById('sibling-reviews');
 const phonics=document.getElementById('sibling-phonics');
 const bundleOnly=document.getElementById('sibling-bundle-only'),summary=document.getElementById('sibling-mode-summary');
 const csrf=document.querySelector('meta[name="poster-csrf"]')?.content,KEY='sapiver-sibling-batch-v1',idPattern=/^[A-Za-z0-9_-]{32}$/;
 const pause=ms=>new Promise(r=>setTimeout(r,ms));let busy=false,lastCall=0;
 function read(){const raw=sessionStorage.getItem(KEY);return raw?JSON.parse(raw):null;}
 function save(state){sessionStorage.setItem(KEY,JSON.stringify(state));}
 function syncMode(saved){
  if(saved)bundleOnly.checked=siblingBatchMode(saved)==='bundle';
  bundleOnly.disabled=busy||!!saved;
  summary.textContent=bundleOnly.checked?'One progressive learning bundle. Uses one monthly product slot. No individual Etsy listings. Approve all three Activity House editions on the bundle review.':'One bundle and three individual editions (£1.99 each). Uses four monthly product slots. Individual reviews retain their Activity House option.';
  run.textContent=bundleOnly.checked?'Check and prepare / resume bundle':'Check and prepare / resume all four';
 }
 bundleOnly.addEventListener('change',()=>syncMode(read()));
 function render(state){syncMode(state);reviews.replaceChildren();if(!state)return;for(const item of state.items){const p=document.createElement('p');p.append(document.createTextNode(item.label+' — '+(item.phase||'not started')+' '));if(idPattern.test(item.id||'')){const a=document.createElement('a');a.href='/poster/upload?id='+encodeURIComponent(item.id);a.textContent='Open saved review';p.append(a);}reviews.append(p);}}
 async function api(path,{method='GET',body,headers={}}={}){
  const delay=1750-(Date.now()-lastCall);if(delay>0)await pause(delay);lastCall=Date.now();
  let res;try{res=await fetch(path,{method,body,credentials:'same-origin',headers:{'X-Poster-CSRF':csrf,...headers}});}catch{throw Error('Connection interrupted. Resume the saved batch; do not create another upload.');}
  if(res.status===429)throw Error('Upload rate limit reached. Resume this saved batch when the limit resets.');
  if(res.status===401||res.redirected)throw Error('Owner session expired. Sign in again and resume the same files.');
  let data;try{data=await res.json();}catch{throw Error('Unexpected server response. Check the saved review before retrying.');}
  if(!res.ok)throw Error(data.error||'Product service rejected the request.');return data;
 }
 async function sha(blob){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer()))].map(x=>x.toString(16).padStart(2,'0')).join('');}
 async function refresh(item,state){const r=await api('/poster/uploads/'+item.id);item.phase=r.phase;save(state);render(state);return r;}
 const accepted=['ready_for_approval','publishing','published'];
 async function process(src,state,n,price,companionBooks){
  const item=state.items[n];
  if(item.creating&&!item.id)throw Error('A previous create request has no receipt. Inspect Products before attempting a new batch. No automatic duplicate create is permitted.');
  if(!item.id){
   item.creating=true;save(state);
   const receipt=await api('/poster/uploads',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({filename:src.filename,bytes:src.blob.size,type:'digital',previewCount:0,...(n===0&&state.companions?{bundleCompanions:state.companions}:{}),metadata:{kind:src.kind,price:src.kind==='activity-book-bundle'?price:1.99,name:state.title.slice(0,100),subject:src.label,useEmbeddedText:true}})});
   if(!idPattern.test(receipt.id||'')||!Number.isSafeInteger(receipt.chunkBytes)||receipt.chunkBytes<1||receipt.chunkBytes>2_000_000)throw Error('Server did not confirm upload ID. Inspect Products before retrying.');
   Object.assign(item,{id:receipt.id,chunkBytes:receipt.chunkBytes,creating:false,phase:receipt.phase,next:0});save(state);render(state);
  }
  const r=await refresh(item,state);
  if(accepted.includes(r.phase))return;
  if(r.phase==='uploading'){
   const count=Math.ceil(src.blob.size/item.chunkBytes);
   for(let i=item.next||0;i<count;i++){
    status.textContent='Uploading '+(n+1)+' of '+state.items.length+': '+item.label+' — '+Math.round(i/count*100)+'%';
    const bytes=await src.blob.slice(i*item.chunkBytes,(i+1)*item.chunkBytes).arrayBuffer();
    await api('/poster/uploads/'+item.id+'/chunks/'+i,{method:'PUT',headers:{'Content-Type':'application/octet-stream'},body:bytes});
    item.next=i+1;save(state);
   }
   if(n===0&&state.companions){
    item.companionNext||={};
    for(const {age,file} of companionBooks){
     const count=Math.ceil(file.size/item.chunkBytes);
     for(let i=item.companionNext[age]||0;i<count;i++){
      status.textContent='Saving private companion (ages '+age+') — '+Math.round(i/count*100)+'%';
      const body=await file.slice(i*item.chunkBytes,(i+1)*item.chunkBytes).arrayBuffer();
      await api('/poster/uploads/'+item.id+'/bundle-companions/'+age+'/'+i,{method:'PUT',headers:{'Content-Type':'application/octet-stream'},body});
      item.companionNext[age]=i+1;save(state);
     }
    }
   }
   const done=await api('/poster/uploads/'+item.id+'/finish',{method:'POST'});item.phase=done.phase;save(state);render(state);
  }else if(r.phase!=='preparing')throw Error(item.label+' is '+r.phase+'. Open its saved review; no replacement was created.');
  // Wait for the exact current review. A failed bundle prevents new age uploads.
  for(let i=0;i<120;i++){
   status.textContent='Preparing '+(n+1)+' of '+state.items.length+': '+item.label+' — saved; no listing published.';
   const current=await refresh(item,state);if(accepted.includes(current.phase))return;
   if(current.phase!=='preparing')throw Error(item.label+' preparation requires attention. Open its saved review.');
   await pause(5000);
  }
  throw Error('Preparation is still running. Resume this saved batch to continue.');
 }
 try{render(read());}catch{status.textContent='Saved batch state cannot be read. Inspect Products before starting.';}
 document.getElementById('sibling-new-batch')?.addEventListener('click',()=>{
  if(busy)return;
  try{const prior=read();if(prior&&prior.items.some(x=>!accepted.includes(x.phase)))throw Error('An unfinished batch is saved. Resume it or inspect Products first.');
  sessionStorage.removeItem(KEY);bundleOnly.checked=true;render(null);input.value='';phonics.value='';status.textContent='Ready for a new themed collection.';}catch(e){status.textContent=e.message;}
 });
 run.addEventListener('click',async()=>{
  if(busy)return;busy=true;run.disabled=true;bundleOnly.disabled=true;phonics.disabled=true;
  try{
   if(!csrf)throw Error('Owner session unavailable.');
   const saved=read(),mode=saved?siblingBatchMode(saved):bundleOnly.checked?'bundle':'trio',slots=siblingSlotCount(mode);
   if(!saved&&Number(section.dataset.remaining)<slots)throw Error(slots+' monthly product slot(s) required. Refresh the uploader to recheck the allowance.');
   const price=Number(document.getElementById('sibling-price').value);
   if(!Number.isFinite(price)||price<0.2||price>10000||Math.abs(price*100-Math.round(price*100))>0.000001)throw Error('Choose a valid bundle price in GBP.');
   status.textContent='Validating the age ZIPs and optional Phonics & BSL ZIP locally…';
   const batch=await prepareSiblingSources([...input.files],{mode,phonicsFile:phonics.files[0]||null});
   const hashes=[];for(const item of batch.items)hashes.push(await sha(item.blob));
   let state=read(),companions=null;
   if(mode==='bundle'&&(!state||state.companions)){
    companions=[];
    for(const {age,file} of batch.books)companions.push({age,bytes:file.size,sha256:await sha(file)});
   }
   const signature=JSON.stringify(companions?[hashes,price,companions]:[hashes,price]);
   if(state&&state.signature!==signature)throw Error('A different saved batch exists. Use its original ZIPs and price, or choose New collection after it is prepared.');
   if(!state){state={signature,mode,...(companions?{companions}:{}),title:batch.title,items:batch.items.map(x=>({label:x.label,phase:'not started'}))};save(state);}
   render(state);
   for(let n=0;n<batch.items.length;n++)await process(batch.items[n],state,n,price,batch.books);
   status.textContent=mode==='bundle'?'Bundle review prepared. Open the saved review to approve the one listing and, for a new bundle, its three public companions.':'All four reviews prepared. Open each review to approve the exact listing details. The three individual books retain their Activity House approval option; the bundle is printable-only.';
  }catch(e){status.textContent=e.message;try{render(read());}catch{}}
  finally{busy=false;run.disabled=false;phonics.disabled=false;try{syncMode(read());}catch{bundleOnly.disabled=true;}}
 });
}
