// Only previously verified, public active Etsy IDs may leave the uploader.
export const MAX_AGE_MS = 60 * 60 * 1000;
const SHOP_ID=50893070;
const idOk=id=>Number.isSafeInteger(id)&&id>0;
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
export async function auditedListingIdsResponse(req,uploads,now=Date.now()){
 if(req.method!=='GET')return Response.json({error:'Method not allowed'},{status:405,headers:{...headers,Allow:'GET'}});
 const unavailable=()=>Response.json({error:'Fresh verified Etsy audit unavailable'},{status:503,headers});
 try{
  const a=await uploads.get('catalogue/audit',{type:'json',consistency:'strong'});
  if(a?.version!==1||a.shopId!==SHOP_ID||!Number.isSafeInteger(a.checkedAt)||a.checkedAt>now||now-a.checkedAt>MAX_AGE_MS||
     !Number.isSafeInteger(a.activeCountVerified)||a.activeCountVerified<0||a.activeCountVerified>1000||!Array.isArray(a.listings))return unavailable();
  const ids=a.listings.filter(row=>row.state==='active').map(row=>row.id);
  if(ids.length!==a.activeCountVerified||new Set(ids).size!==ids.length||!ids.every(idOk))return unavailable();
  return Response.json({version:1,shop:'SapiverPrints',shopId:SHOP_ID,checkedAt:a.checkedAt,ids:ids.sort((a,b)=>a-b)},{headers});
 }catch{return unavailable();}
}
