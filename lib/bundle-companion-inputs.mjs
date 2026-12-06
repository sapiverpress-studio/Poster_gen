// Keep full edition ZIPs in private chunks, outside the Etsy buyer archive.
const AGES=['4-5,5-6,6-7','5-6,6-7,7-8'], HASH=/^[a-f0-9]{64}$/;
export function normalizeBundleCompanions(value){
 if(!Array.isArray(value)||!AGES.includes(value.map(v=>v?.age).join(','))||value.some(v=>!Number.isSafeInteger(v.bytes)||v.bytes<33||v.bytes>100_000_000||!HASH.test(v.sha256||'')))throw Error('Expected three exact companion edition ZIPs');
 return value.map(({age,bytes,sha256})=>({age,bytes,sha256}));
}
export const bundleCompanionPrefix=(revision,age)=>'uploads/'+revision+'/bundle-companions/'+age+'/';
export function bundleCompanionKeys(input,revision,chunkBytes){
 const prefix=bundleCompanionPrefix(revision,input.age);
 return Array.from({length:Math.ceil(input.bytes/chunkBytes)},(_,i)=>prefix+i);
}
