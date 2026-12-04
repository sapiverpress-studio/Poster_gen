// Browser-side preflight: extracts only the verified Etsy edition and plan.
const MAX=100_000_000,AGE_SETS=['4-5,5-6,6-7','5-6,6-7,7-8'];
const dec=new TextDecoder('utf-8',{fatal:true}),enc=new TextEncoder();
const crcTable=Uint32Array.from({length:256},(_,i)=>{let c=i;for(let j=0;j<8;j++)c=(c>>>1)^((c&1)?0xedb88320:0);return c>>>0;});
export function crc32(bytes){let c=0xffffffff;for(const v of bytes)c=(c>>>8)^crcTable[(c^v)&255];return (c^0xffffffff)>>>0;}
const u16=(v,o)=>v.getUint16(o,true),u32=(v,o)=>v.getUint32(o,true),view=async b=>new DataView(await b.arrayBuffer());
const pdfName=/^Etsy\/(?:Activity_Book_A4|Activity_Book_Part_\d+_PDF_Pages_\d+-\d+)\.pdf$/;
export async function readBookSource(file){
 if(!file||file.size<22||file.size>MAX)throw Error('Use a complete Worksheet Forge ZIP under 100 MB.');
 const tailStart=Math.max(0,file.size-65557),tail=await view(file.slice(tailStart));let e=-1;
 for(let i=tail.byteLength-22;i>=0;i--)if(u32(tail,i)===0x06054b50&&i+22+u16(tail,i+20)===tail.byteLength){e=i;break;}
 if(e<0||u16(tail,e+4)||u16(tail,e+6)||u16(tail,e+8)!==u16(tail,e+10))throw Error('Invalid ZIP directory');
 const count=u16(tail,e+10),size=u32(tail,e+12),start=u32(tail,e+16);
 if(count<2||count>100||size>100000||start+size>tailStart+e)throw Error('Invalid book ZIP directory');
 const dir=await view(file.slice(start,start+size)),entries=[],seen=new Set();let at=0;
 for(let i=0;i<count;i++){
  if(at+46>size||u32(dir,at)!==0x02014b50)throw Error('Invalid ZIP entry');
  const flags=u16(dir,at+8),method=u16(dir,at+10),crc=u32(dir,at+16),compressed=u32(dir,at+20),expanded=u32(dir,at+24),nl=u16(dir,at+28),xl=u16(dir,at+30),cl=u16(dir,at+32),offset=u32(dir,at+42);
  if(at+46+nl+xl+cl>size||flags&1||![0,8].includes(method)||offset>=start||u16(dir,at+34)!==0)throw Error('Unsupported ZIP entry');
  const name=dec.decode(new Uint8Array(dir.buffer,at+46,nl));at+=46+nl+xl+cl;
  if(!name||name.length>200||/[\\\x00-\x1f<>:]/.test(name)||name.startsWith('/')||name.split('/').some(p=>p==='.'||p==='..')||seen.has(name.normalize('NFC').toLowerCase()))throw Error('Unsafe or duplicate book ZIP filename');
  seen.add(name.normalize('NFC').toLowerCase());
  if(name==='Etsy/EXPORT_ERROR.txt')throw Error('Worksheet Forge Etsy export failed. Regenerate this book.');
  if(name!=='BOOK_PLAN.json'&&!pdfName.test(name))continue;
  if(!expanded||expanded>(name==='BOOK_PLAN.json'?2_000_000:20_000_000)||expanded/Math.max(1,compressed)>100)throw Error('Oversized book entry');
  const local=await view(file.slice(offset,offset+30));if(local.byteLength!==30||u32(local,0)!==0x04034b50||u16(local,6)!==flags||u16(local,8)!==method)throw Error('ZIP header mismatch');
  const n=u16(local,26),x=u16(local,28),dataStart=offset+30+n+x;
  if(dec.decode(new Uint8Array(await file.slice(offset+30,offset+30+n).arrayBuffer()))!==name||dataStart+compressed>start||entries.some(v=>offset<v.end&&dataStart+compressed>v.offset))throw Error('ZIP entry overlap');
  const raw=file.slice(dataStart,dataStart+compressed);
  const stream=method===0?raw.stream():raw.stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const reader=stream.getReader(),data=new Uint8Array(expanded);let p=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;if(p+value.length>expanded){await reader.cancel();throw Error('ZIP expansion exceeded declared length');}data.set(value,p);p+=value.length;}}finally{reader.releaseLock();}
  if(p!==expanded||crc32(data)!==crc)throw Error('Book entry checksum mismatch');
  if(pdfName.test(name)&&dec.decode(data.subarray(0,5))!=='%PDF-')throw Error('Invalid Etsy PDF');
  entries.push({name,data,crc,offset,end:dataStart+compressed});
 }
 if(at!==size)throw Error('ZIP central directory differs from declared size');
 const manifest=entries.find(v=>v.name==='BOOK_PLAN.json'),pdfs=entries.filter(v=>pdfName.test(v.name));
 if(!manifest||!pdfs.length)throw Error('Missing Etsy printable PDFs or BOOK_PLAN.json');
 const plan=JSON.parse(dec.decode(manifest.data)),age=String(plan.age).replace(/[–\s]/g,v=>v==='–'?'-':'');
 if(!['4-5','5-6','6-7','7-8'].includes(age)||typeof plan.title!=='string'||!plan.title.trim()||plan.title.length>100||typeof plan.seed!=='string'||!plan.seed||plan.pages?.length!==35||JSON.stringify(plan.endMatter)!=='[36,37,38,39,40]')throw Error('Invalid book manifest');
 if(pdfs.length===1&&pdfs[0].name==='Etsy/Activity_Book_A4.pdf'){}
 else{let next=1;pdfs.sort((a,b)=>a.name.localeCompare(b.name,'en',{numeric:true})).forEach((v,i)=>{const m=/Part_(\d+)_PDF_Pages_(\d+)-(\d+)\.pdf$/.exec(v.name);if(!m||+m[1]!==i+1||+m[2]!==next||+m[3]<next)throw Error('Missing or inconsistent Etsy PDF part');next=+m[3]+1;});if(next!==42)throw Error('Etsy page range must contain 41 pages');}
 return {file,plan,age,entries:[manifest,...pdfs].map(v=>({name:'Ages_'+age+'/'+v.name.replace(/^Etsy\//,''),data:v.data,crc:v.crc}))};
}
function header(size){const data=new Uint8Array(size);return {data,v:new DataView(data.buffer)};}
const put16=(v,o,n)=>v.setUint16(o,n,true),put32=(v,o,n)=>v.setUint32(o,n,true);
export function writeStoredZip(entries){
 const local=[],central=[];let offset=0,centralSize=0;
 for(const e of entries){
  const name=enc.encode(e.name),bytes=e.data.length,h=header(30),c=header(46);
  put32(h.v,0,0x04034b50);put16(h.v,4,20);put16(h.v,6,0x800);put16(h.v,12,0x5021);put32(h.v,14,e.crc);put32(h.v,18,bytes);put32(h.v,22,bytes);put16(h.v,26,name.length);
  put32(c.v,0,0x02014b50);put16(c.v,4,20);put16(c.v,6,20);put16(c.v,8,0x800);put16(c.v,14,0x5021);put32(c.v,16,e.crc);put32(c.v,20,bytes);put32(c.v,24,bytes);put16(c.v,28,name.length);put32(c.v,42,offset);
  local.push(h.data,name,e.data);central.push(c.data,name);offset+=30+name.length+bytes;centralSize+=46+name.length;
 }
 const end=header(22);put32(end.v,0,0x06054b50);put16(end.v,8,entries.length);put16(end.v,10,entries.length);put32(end.v,12,centralSize);put32(end.v,16,offset);
 if(offset+centralSize+22>MAX)throw Error('Combined printable source exceeds 100 MB. Regenerate smaller Etsy PDF parts; no uploads started.');
 return new Blob([...local,...central,end.data],{type:'application/zip'});
}
export function siblingBatchMode(state){
 if(!state)return 'bundle';
 const mode=state.items?.length===1?'bundle':state.items?.length===4?'trio':null;
 if(!mode||(state.mode&&state.mode!==mode))throw Error('Saved batch mode is invalid. Inspect Products before starting.');
 return mode;
}
export function siblingSlotCount(mode){if(!['bundle','trio'].includes(mode))throw Error('Invalid sibling upload mode');return mode==='bundle'?1:4;}
export async function prepareSiblingSources(files,{mode='trio'}={}){
 siblingSlotCount(mode);
 if(files.length!==3)throw Error('Choose exactly three complete book ZIPs.');
 const books=[];for(const file of files)books.push(await readBookSource(file));
 books.sort((a,b)=>a.age.localeCompare(b.age));
 if(!AGE_SETS.includes(books.map(b=>b.age).join(','))||new Set(books.map(b=>b.plan.title)).size!==1||new Set(books.map(b=>b.plan.seed)).size!==1)throw Error('Choose three consecutive age editions from the same title and generation seed.');
 const title=books[0].plan.title,stem=(title.normalize('NFKD').replace(/[^A-Za-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,60)||'Hen-Bea')+'-'+books[0].plan.seed.replace(/[^a-z0-9]/gi,'').slice(0,20);
 const bundle=writeStoredZip(books.flatMap(b=>b.entries));
 return {title,books,items:[{label:'Sibling bundle',kind:'activity-book-bundle',blob:bundle,filename:stem+'-Sibling-Bundle.zip'},...(mode==='trio'?books.map(b=>({label:'Ages '+b.age,kind:'activity-book',blob:b.file,filename:stem+'-Ages-'+b.age+'.zip'})):[])]};
}
