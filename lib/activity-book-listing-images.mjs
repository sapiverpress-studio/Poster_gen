import sharp from 'sharp';

// Listing presentation only. The supplied covers/pages are fitted in full;
// nothing here writes to the PDF, customer archive or original artwork.
const SIZE=2400;
const palette={ink:'#123d46',teal:'#184b55',cream:'#fff8e9',gold:'#f8c65b',coral:'#ed957e',mint:'#c9e5d6'};
const xml=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
const svg=body=>Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="2400" height="2400" viewBox="0 0 2400 2400">'+body+'</svg>');

// Render text separately and measure its actual bounds before fitting. Long
// themes and different installed sans-serif metrics cannot clip a headline.
async function lettering(value,{left,top,width,size,colour=palette.cream,weight=700,align='left'}){
 const text=String(value).replace(/\s+/g,' ').trim();
 if(!text||text.length>240)throw Error('Invalid activity-book listing text');
 const input=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="'+Math.ceil(text.length*size*1.5+size)+'" height="'+size*2+'">'+
  '<text x="'+size/4+'" y="'+size*1.3+'" font-family="DejaVu Sans, sans-serif" font-size="'+size+'" font-weight="'+weight+'" fill="'+colour+'">'+xml(text)+'</text></svg>');
 const {data,info}=await sharp(input).trim().png().toBuffer({resolveWithObject:true});
 const fitted=await sharp(data).resize({width:Math.min(width,info.width),withoutEnlargement:true}).png().toBuffer();
 const m=await sharp(fitted).metadata();
 return {input:fitted,left:Math.round(left+(align==='centre'?(width-m.width)/2:0)),top};
}

async function paper(image,box){
 if(!Buffer.isBuffer(image))throw Error('Original book image required');
 const m=await sharp(image,{limitInputPixels:100_000_000,failOn:'warning'}).metadata();
 if(m.format!=='jpeg'||!m.width||!m.height||(m.pages||1)!==1)throw Error('Expected original book JPEG');
 const {left,top,width,height}=box;
 const frame=svg('<rect x="'+(left+14)+'" y="'+(top+22)+'" width="'+width+'" height="'+height+'" rx="8" fill="#092c34" opacity=".24"/>'+
  '<rect x="'+(left-7)+'" y="'+(top-7)+'" width="'+(width+14)+'" height="'+(height+14)+'" rx="6" fill="white"/>');
 // contain, never cover: all four edges of every supplied page remain visible.
 const fitted=await sharp(image).resize(width,height,{fit:'contain',background:'#fff'}).png().toBuffer();
 return [{input:frame,left:0,top:0},{input:fitted,left,top}];
}

/** One reusable lead-image system for every individual and three-age pack. */
export async function activityBookListingHero({covers,ages,title,samples=[]}){
 const bundle=covers?.length===3;
 if(!Array.isArray(covers)||![1,3].includes(covers.length)||!Array.isArray(ages)||ages.length!==covers.length||
  ages.some(age=>!/^\d{1,2}[–-]\d{1,2}$/.test(age))||typeof title!=='string'||!title.trim()||title.length>100||
  !Array.isArray(samples)||(!bundle&&samples.length>2))throw Error('Verified book covers, title and age ranges required');
 const background=svg('<rect width="2400" height="2400" fill="'+palette.cream+'"/>'+
  '<path d="M0 0H2400V1770Q1200 1870 0 1770Z" fill="'+palette.ink+'"/>'+
  '<circle cx="2240" cy="840" r="570" fill="'+palette.teal+'"/>'+
  '<circle cx="130" cy="1330" r="420" fill="'+palette.teal+'"/>'+
  '<path d="M115 600l48-14m30-50l17-44m1935 172l46 14m-8 47l29 34" stroke="'+palette.gold+'" stroke-width="14" stroke-linecap="round"/>'+
  '<path d="M143 1660l35 24m2023-102l32-27" stroke="'+palette.coral+'" stroke-width="13" stroke-linecap="round"/>'+
  '<rect x="'+(bundle?320:190)+'" y="'+(bundle?688:660)+'" width="'+(bundle?1760:1940)+'" height="'+(bundle?1005:1030)+'" rx="160" fill="'+palette.mint+'"/>'+
  '<rect x="1460" y="138" width="780" height="112" rx="56" fill="'+palette.gold+'"/>');
 const layers=[{input:background,left:0,top:0}];
 async function text(value,box){layers.push(await lettering(value,box));}
 await text('HEN & BEA',{left:160,top:155,width:1040,size:84,colour:palette.gold});
 await text('PRINTABLE PDF',{left:1490,top:170,width:720,size:61,colour:palette.ink,align:'centre'});
 await text(bundle?'LEARN TOGETHER':'PRINT, PLAY & LEARN',{left:150,top:335,width:2100,size:bundle?183:164,align:'centre'});
 await text(bundle?'ONE THEME. THREE LEVELS.':title,{left:180,top:555,width:2040,size:bundle?83:74,weight:400,align:'centre'});

 if(bundle){
  // Matching, unobscured A4 faces. Age labels sit outside the cover artwork.
  for(let i=0;i<3;i++){
   const left=160+i*720;
   layers.push(...await paper(covers[i],{left,top:815,width:640,height:905}));
   layers.push({input:svg('<rect x="'+(left+60)+'" y="700" width="520" height="100" rx="50" fill="'+[palette.coral,palette.gold,palette.mint][i]+'"/>'),left:0,top:0});
   await text('AGES '+ages[i].replace('-','–'),{left:left+80,top:723,width:480,size:60,colour:palette.ink,align:'centre'});
  }
 }else{
  // The actual front cover stays prominent. Real interior pages add context;
  // no character art, worksheet or sample content is invented for a theme.
  for(let i=0;i<samples.length;i++)layers.push(...await paper(samples[i],{left:1175+i*555,top:940,width:510,height:722}));
  layers.push(...await paper(covers[0],{left:210,top:720,width:790,height:1117}));
  layers.push({input:svg('<rect x="1260" y="740" width="820" height="120" rx="60" fill="'+palette.gold+'"/>'),left:0,top:0});
  await text('AGES '+ages[0].replace('-','–'),{left:1290,top:770,width:760,size:72,colour:palette.ink,align:'centre'});
 }
 await text(bundle?'3 BOOKS · 3 LEVELS':'40 INTERIOR PAGES + COVER',{left:150,top:1935,width:2100,size:bundle?124:100,colour:palette.ink,align:'centre'});
 await text(bundle?'120 interior pages + 3 covers':'Print at home · learn at their pace',{left:180,top:2105,width:2040,size:69,colour:palette.ink,weight:400,align:'centre'});
 await text('A4 PDF · DIGITAL DOWNLOAD · NO PHYSICAL ITEM',{left:170,top:2270,width:2060,size:49,colour:palette.ink,weight:400,align:'centre'});
 return sharp({create:{width:SIZE,height:SIZE,channels:3,background:palette.cream}}).composite(layers).jpeg({quality:94,chromaSubsampling:'4:4:4'}).toBuffer();
}

export function activityBookHeroAlt({title,ages}){
 // Clamp only the descriptive title, so the actual offer/format remains intact.
 const name=String(title).replace(/[<>\x00-\x1f]/g,' ').replace(/\s+/g,' ').trim().slice(0,85);
 const ranges=ages.map(age=>age.replace('-','–')).join(', ');
 return ages.length===3
  ?'Three original covers of '+name+', ages '+ranges+', on a teal background. Three printable books with 120 interior pages plus covers. A4 PDF digital download.'
  :'Original cover and actual activity pages from '+name+', ages '+ranges+', on a teal background. 40 interior pages plus cover. A4 PDF digital download.';
}
