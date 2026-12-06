const form=document.getElementById('robot-companion-repair');
if(form){
 const csrf=document.querySelector('meta[name="poster-csrf"]')?.content,files=document.getElementById('robot-repair-zips'),approval=document.getElementById('robot-repair-approval'),status=document.getElementById('robot-repair-status');
 const button=form.querySelector('button'),members=JSON.parse(form.dataset.members),chunk=Number(form.dataset.chunk),path=form.dataset.path;
 const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
 const PREFIX='sapiver-robot-repair-v1';
 const hash=async file=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer()))].map(n=>n.toString(16).padStart(2,'0')).join('');
 async function send(part,method,body,contentType){
  const r=await fetch(path+part,{method,body,credentials:'same-origin',headers:{'Content-Type':contentType,'X-Poster-CSRF':csrf}});
  if(r.status===429)throw Error('Upload rate limit reached. Resume with the same three ZIPs in this tab.');
  if(r.status===401||r.redirected)throw Error('Sign in again and resume the same ZIPs.');
  const data=await r.json();if(!r.ok)throw Error(data.error||'The repair stopped.');return data;
 }
 form.addEventListener('submit',async event=>{
  event.preventDefault();if(button.disabled)return;
  button.disabled=true;files.disabled=true;approval.disabled=true;
  try{
   if(!csrf||!approval.checked||files.files.length!==3)throw Error('Choose all three original ZIPs and confirm public online use.');
   status.textContent='Checking the three original editions…';
   const selected=new Map();
   for(const file of files.files){
    const candidate=members.find(m=>m.bytes===file.size);
    if(!candidate||selected.has(candidate.age)||await hash(file)!==candidate.sha256)throw Error('An upload does not match the original Robot Building edition.');
    selected.set(candidate.age,file);
   }
   let progress;try{progress=JSON.parse(sessionStorage.getItem(PREFIX)||'{}');}catch{progress={};}
   for(const {age,bytes} of members){
    for(let i=progress[age]||0;i<Math.ceil(bytes/chunk);i++){
     status.textContent='Staging ages '+age+': '+Math.round(100*i/Math.ceil(bytes/chunk))+'%';
     await send('/'+age+'/'+i,'PUT',selected.get(age).slice(i*chunk,(i+1)*chunk),'application/octet-stream');
     progress[age]=i+1;sessionStorage.setItem(PREFIX,JSON.stringify(progress));
     await pause(1750);
    }
   }
   const result=await send('/approve','POST',new URLSearchParams({publicCompanionApproved:'yes'}),'application/x-www-form-urlencoded');
   if(result.phase!=='queued')throw Error('Repair request not confirmed.');
   status.textContent='Robot Building website repair queued. The existing Etsy listing was not changed.';
  }catch(e){status.textContent=e.message;}
  finally{button.disabled=false;files.disabled=false;approval.disabled=false;}
 });
}
