// Portable validation: Apps Script does not provide the browser URL constructor.
function isSafeDictionaryReferenceUrl(value) {
  const url=String(value??'');
  if(url.length>8192 || /[\x00-\x20\x7f-\x9f\\<>"`\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/.test(url) || /%(?![0-9a-f]{2})|%(?:0[0-9a-f]|1[0-9a-f]|7f)/i.test(url))return false;
  const parsed=/^https?:\/\/([^/?#]+)(?:[/?#][\s\S]*)?$/i.exec(url);
  if(!parsed || parsed[1].includes('@'))return false;
  const authority=/^(\[[0-9a-f:]+\]|[^:]+)(?::([0-9]+))?$/i.exec(parsed[1]);
  if(!authority || (authority[2]!==undefined && Number(authority[2])>65535))return false;
  const host=authority[1];
  if(host.startsWith('[')){
    const address=host.slice(1,-1),parts=address.split('::');
    if(parts.length>2 || address.includes(':::') || (address.startsWith(':')&&!address.startsWith('::')) || (address.endsWith(':')&&!address.endsWith('::')))return false;
    const groups=address.split(':').filter(Boolean);
    return groups.every(group=>/^[0-9a-f]{1,4}$/i.test(group)) && (parts.length===2?groups.length<8:groups.length===8);
  }
  if(/^[0-9.]+$/.test(host)){const parts=host.split('.');return parts.length===4 && parts.every(part=>/^\d{1,3}$/.test(part)&&Number(part)<=255);}
  return host.length<=253 && host.replace(/\.$/,'').split('.').every(part=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part));
}

// Consolidate only an unambiguous existing PDF citation and matching plain
// reference-score line. The Sheet data and unrelated references stay untouched.
function normalizeDictionaryScoreReferences(value) {
  const original=String(value??''),lines=original.split(/\r?\n/);
  const identity=text=>String(text).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
  let changed=false;
  // A generic source-list link may repeat a named score citation on the same page.
  for(let i=0;i<lines.length;i++){
    const extra=/^\s*\[([^\]\r\n]+)\]\((https?:\/\/[^\r\n]+)\)\s*$/.exec(lines[i]);
    if(!extra||!isSafeDictionaryReferenceUrl(extra[2]))continue;
    const ja=/^使用楽譜一覧掲載の参照譜，当該頁/.test(extra[1]),en=/^Score linked in the source list, corresponding page/.test(extra[1]);
    const page=/#page=([1-9][0-9]*)$/.exec(extra[2]);if((!ja&&!en)||!page)continue;
    const matches=[];
    for(let j=0;j<i;j++){
      const end=lines[j].indexOf(']('+extra[2]+')');if(end<0)continue;
      const start=lines[j].lastIndexOf('[',end),label=lines[j].slice(start+1,end);
      const pdf=/PDF\s*(?:p\.\s*)?([0-9]+)/i.exec(label),printed=/(?:楽譜|印刷|printed\s+p\.)\s*([0-9]+)/i.exec(label);
      if(start>=0&&pdf?.[1]===page[1]&&printed?.[1]===page[1])matches.push({j,start,end,label});
    }
    if(matches.length!==1)continue;
    const m=matches[0],label=ja?'（参照譜：'+m.label+'，使用楽譜一覧掲載）':'(Reference score: '+m.label+'; linked in the source list.)';
    lines[m.j]=lines[m.j].slice(0,m.start+1)+label+lines[m.j].slice(m.end);lines.splice(i,1);i--;changed=true;
  }
  for(let i=0;i<lines.length;i++){
    const ja=/^\s*（参照譜[：:]\s*(.+)）\s*$/.exec(lines[i]);
    const en=/^\s*\(Reference score:\s*(.+)\)\s*$/i.exec(lines[i]);
    if(!ja&&!en)continue;
    const spec=(ja||en)[1],parts=/^(.*)[：:]\s*((?:印刷(?:\s*p\.)?|printed\s+p\.)\s*\d+[^]*)$/i.exec(spec);
    if(!parts||spec.includes(']('))continue;
    const work=parts[1].trim(),printed=parts[2].replace(/[.。．]\s*$/,'').trim(),key=identity(work);
    if(key.length<8)continue;
    let header=-1;for(let j=i-1;j>=0;j--)if(/^\s*【[^】]+】\s*$/.test(lines[j])){if(/^\s*【(?:参考資料|References)】\s*$/i.test(lines[j]))header=j;break;}
    if(header<0)continue;
    const candidates=[];
    for(let j=header+1;j<i;j++){
      const link=/^\s*(?:[・-]\s*)?\[([^\]\r\n]+)\]\((https?:\/\/[^\r\n]+)\)\s*$/.exec(lines[j]);
      if(!link||!isSafeDictionaryReferenceUrl(link[2]))continue;
      const page=/#page=([1-9][0-9]*)$/.exec(link[2]),label=/^(.*?)[：:]\s*(.*)$/.exec(link[1]);
      if(!page||!label||identity(label[1])!==key)continue;
      const displayed=/(?:PDF\s*(?:通算\s*)?(?:p\.\s*)?)([0-9]+)/i.exec(link[1]);
      if(displayed&&displayed[1]!==page[1])continue;
      const already=/(?:PDF\s*(?:通算\s*)?(?:p\.\s*)?)([0-9]+)/i.exec(printed);
      if(already&&already[1]!==page[1])continue;
      const printedNumber=/^(?:印刷(?:\s*p\.)?|printed\s+p\.)\s*([0-9]+)/i.exec(printed)?.[1];
      const labelPrinted=/(?:印刷(?:\s*p\.)?|printed\s+p\.)\s*([0-9]+)/i.exec(label[2])?.[1];
      const verifiedNowak=/\/IMSLP563860-PMLP10607-B_5_Nowak_IMSLP\.pdf#page=[0-9]+$/.test(link[2]);
      if(labelPrinted ? labelPrinted!==printedNumber : !verifiedNowak||Number(printedNumber)+2!==Number(page[1]))continue;
      const detail=label[2].replace(/[（(]\s*PDF\s*(?:通算\s*)?(?:p\.\s*)?[0-9]+\s*(?:頁)?\s*[）)]/i,'').trim();
      const jaPdf=/pdf通算\s*p\./i.test(link[1])?'／pdf通算 p. '+page[1]:'／PDF'+page[1]+'頁';
      const pages=already?printed:printed+(ja?jaPdf:' / PDF p. '+page[1]);
      const caption=ja?'（参照譜：'+work+'：'+pages+(detail?'，'+detail:'')+'）':'(Reference score: '+work+': '+pages+(detail?'; '+detail:'')+'.)';
      candidates.push({index:j,markdown:'['+caption+']('+link[2]+')'});
    }
    if(candidates.length!==1)continue;
    const match=candidates[0],other=lines.slice(header+1,i).some((line,j)=>header+1+j!==match.index&&line.trim());
    if(!other){lines.splice(header,i-header+1,match.markdown);i=header;}
    else {lines[i]=match.markdown;lines.splice(match.index,1);i--;}
    changed=true;
  }
  return changed?lines.join('\n'):original;
}

// Only [plain label](http(s) URL) and plain web URLs are interpreted. Protected
// spans never reach the internal-term linker; all source HTML stays literal.
function renderDictionaryReferenceText(value,renderPlain) {
  const text=typeof normalizeDictionaryScoreReferences==='function'?normalizeDictionaryScoreReferences(value):String(value??''),escape=part=>String(part).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#039;');
  const literal=part=>escape(part).replace(/\r?\n/g,'<br>');
  const plain=typeof renderPlain==='function'?renderPlain:literal;
  const safePlain=part=>{
    const references=/^[ \t]*[（(](?:参照譜[：:]|Reference score:)[^\r\n]*[）)][ \t]*$/gmi;let html='',last=0,m;
    while((m=references.exec(part))){html+=plain(part.slice(last,m.index))+literal(m[0]);last=m.index+m[0].length;}
    return html+plain(part.slice(last));
  };
  const starts=/\[\[nolink:[^\[\]\r\n]{1,120}\]\]|<a\b[^>]*>[\s\S]*?<\/a\s*>|<[^>]*>|\[[^\]\r\n]*\]\(|https?:\/\//gi;
  let html='',last=0,match;
  while((match=starts.exec(text))){
    html+=safePlain(text.slice(last,match.index));
    const start=match.index;
    let end=starts.lastIndex,url='',label='',valid=false;
    if(match[0].startsWith('[[nolink:')){html+=literal(match[0].slice(9,-2));last=end;continue;}
    if(match[0][0]==='['){
      label=match[0].slice(1,-2);
      let depth=1,index=end;
      for(;index<text.length&&!/[\r\n]/.test(text[index]);index++){
        if(text[index]==='(')depth++;
        else if(text[index]===')'&&--depth===0)break;
      }
      if(depth===0){url=text.slice(end,index);end=index+1;valid=!!label.trim()&&!/[\x00-\x1f\x7f]/.test(label)&&text[start-1]!=='!';}
      else end=index;
    }else if(/^https?:/i.test(match[0])){
      end=start+(text.slice(start).match(/^[^\s<>"`「」『』【】（）]+/)||[''])[0].length;
      url=text.slice(start,end);
      while(url){
        if(/[.,;:!?。、，．！？]$/.test(url)){url=url.slice(0,-1);continue;}
        const close=url.slice(-1),open={')':'(',']':'[','}':'{'}[close];
        if(open&&url.split(close).length>url.split(open).length){url=url.slice(0,-1);continue;}
        break;
      }
      label=url;end=start+url.length;
      valid=!/[\w/:]/.test(text[start-1]||' ');
    }
    valid=valid&&isSafeDictionaryReferenceUrl(url);
    html+=valid?'<a class="dictionary-reference-link" style="overflow-wrap:anywhere" href="'+escape(url)+'" target="_blank" rel="noopener noreferrer">'+escape(label)+'</a>':literal(text.slice(start,end));
    last=end;starts.lastIndex=end;
  }
  return html+safePlain(text.slice(last));
}

// Add new approved artwork here, with semantic IDs and stable source context.
const SCORE_EXAMPLE_REGISTRY = Object.freeze({
  'mahler-trill-chain': {renderer:'direction',kind:'gm325-example',data:'M-2-5-55-dir&',notesSource:'[GM]',notesGerman:"Anmerk. f. d. Dirigenten : hier, wie bei der folgende gleichartigen Stelle ist darauf zu achten, dass sich die Triller der 1. u. 2. Geigen dicht an einander schliessen, und keine Pause dazwischen entsteht (eine 'Trillerkette') also so:"},
  'mahler-editorial-g2': {renderer:'direction',kind:'gm1550-example',data:'M-b1-t1-380-chor&'},
  'feuersnot-desk-division': {renderer:'direction',kind:'rs651-example',searchText:'～ etc.',Oper:'feuersnot',Aufzug:'',Szene:'',page:320},
  'salome-timpani-layout': {renderer:'direction',kind:'rs782-example',Oper:'salome',Aufzug:'',Szene:4,page:287},
  'heldenleben-portamento-strong': {renderer:'dictionary',kind:'portamento-wave-down',searchText:'/',sourceTab:'Notes',source:'[RS: Held]',headingExact:'/ bedeutet stets: starkes Portamento!'},
  'heldenleben-portamento-slide': {renderer:'dictionary',kind:'portamento-wave-up',searchText:'/',sourceTab:'Notes',source:'[RS: Held]',headingExact:'/ bedeutet: von einem Ton zum andern schleifen (portamento)'},
  'hindemith-glockenspiel-fsharp5': {renderer:'dictionary',kind:'glockenspiel-fsharp5',sourceTab:'Notes',source:'[H: KM1-1]',headingPrefix:'Ein Stab aus einem Glockenspiel'}
});
function scoreExampleRegistryEntry(row,id) {
  if(!Object.prototype.hasOwnProperty.call(SCORE_EXAMPLE_REGISTRY,id))return null;
  const entry=SCORE_EXAMPLE_REGISTRY[id];
  if(entry.renderer==='dictionary'){
    const heading=scoreExampleSearchText(row?.de??row?.[0]??'').normalize('NFC').trim();
    return String(row?.source??row?.[2]??'').trim()===entry.source && (entry.headingExact ? heading===entry.headingExact : heading.startsWith(entry.headingPrefix)) ? entry : null;
  }
  if(entry.data)return String(row?.data??row?.[3]??'')===entry.data ? entry : null;
  return ['Oper','Aufzug','Szene','page'].every(key=>String(row?.[key]??'')===String(entry[key]??'')) ? entry : null;
}
// Plain-text score tokens are data, never HTML. IDs describe artwork, not Sheet rows.
function stripScoreExampleTokens(value) {
  return String(value ?? '').replace(/\[\[score:[a-z][a-z0-9-]{0,95}\]\]/gi, '');
}
function scoreExampleSearchText(value) {
  const text=String(value??'');
  if(!/\[\[score:[a-z][a-z0-9-]{0,95}\]\]/i.test(text))return text;
  return text.replace(/\[\[score:([a-z][a-z0-9-]{0,95})\]\]/gi,(_,id)=>Object.prototype.hasOwnProperty.call(SCORE_EXAMPLE_REGISTRY,id.toLowerCase()) ? SCORE_EXAMPLE_REGISTRY[id.toLowerCase()].searchText||'' : '').trim();
}
function renderScoreExampleTokens(value, resolve, renderText, language='ja', scopeAt) {
  const text=String(value ?? ''),regex=/\[\[score:([a-z][a-z0-9-]{0,95})\]\]/gi,seen=new Set();
  let last=0,html='',found=false,match;
  while((match=regex.exec(text))){
    found=true;html+=renderText(text.slice(last,match.index));
    const id=match[1].toLowerCase(),image=resolve(id,match.index),key=id+':'+(scopeAt?scopeAt(match.index):'');
    html+=image ? (seen.has(key)?'':image) : '<span class="score-example-unavailable" role="note">'+renderText((language==='en'?'[Score example unavailable: ':'[譜例を表示できません: ')+id+']')+'</span>';
    if(image)seen.add(key);last=match.index+match[0].length;
  }
  return {found,html:found ? html+renderText(text.slice(last)) : ''};
}
function notesGlockenspielImage(language) {
    const escape=value=>String(value??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#039;');
    const english = language === 'en';
    const label = english ? 'Glockenspiel example: treble clef, F-sharp5 quarter note on the top staff line, downward stem, and end barline' : 'グロッケンシュピールの譜例：ト音記号、最上線のF♯5四分音符、下向き符幹、末線';
    let body='<metadata>'+escape(NOTES_GLOCKENSPIEL_ASSET.license)+'</metadata><g fill="black" stroke="black">';
    for (const y of [38,44,50,56,62]) body+='<path d="M8 '+y+' H97" fill="none" stroke-width=".7"/>';
    body+='<path data-clef="treble" d="'+NOTES_GLOCKENSPIEL_ASSET.gClef+'" transform="translate(12 56) scale(.024 -.024)" stroke="none"/>';
    body+='<path data-accidental="sharp" d="'+NOTES_GLOCKENSPIEL_ASSET.sharp+'" transform="translate(40 38) scale(.024 -.024)" stroke="none"/>';
    body+='<ellipse data-pitch="F-sharp5" data-duration="quarter" cx="55" cy="38" rx="4.6" ry="3.1" transform="rotate(-20 55 38)" stroke="none"/>';
    body+='<path data-stem="down" d="M51 38 V63" fill="none" stroke-width="1.25"/><path data-barline="end" d="M97 38 V62" fill="none" stroke-width="1"/></g>';
    const svg='<svg xmlns="http://www.w3.org/2000/svg" width="105" height="96" viewBox="0 0 105 96">'+body+'</svg>';
    return '<img class="gm-music-notation dictionary-music-notation dictionary-glockenspiel-example" data-notation="glockenspiel-fsharp5" src="data:image/svg+xml,'+encodeURIComponent(svg)+'" width="105" height="96" alt="'+escape(label)+'" aria-label="'+escape(label)+'" title="'+escape(label)+'">';
}
// Engraved from the two footnotes in Ein Heldenleben, printed pp.220/210.
// Their descending long wave and ascending short wave are intentionally distinct.
function notesPortamentoImage(kind,language) {
  const down=kind==='portamento-wave-down',english=language==='en';
  const width=down?72:32,height=22;
  const label=english ? (down?'Descending wavy portamento sign (pronounced portamento)':'Ascending wavy portamento sign (slide from one note to the next)') : (down?'右下がりの波線によるポルタメント記号（はっきりとしたポルタメント）':'右上がりの波線によるポルタメント記号（2音間のポルタメント）');
  let d=down?'M4 5':'M4 15';
  const waves=down?8:3,step=down?8:8,rise=down?1.5:-2;
  for(let i=0;i<waves;i++){
    const x=4+i*step,y=(down?5:15)+i*rise;
    d+=' C'+(x+2)+' '+(y-3)+' '+(x+2)+' '+(y-3)+' '+(x+4)+' '+(y+rise/2)+' S'+(x+6)+' '+(y+rise+3)+' '+(x+8)+' '+(y+rise);
  }
  const svg='<svg xmlns="http://www.w3.org/2000/svg" width="'+width+'" height="'+height+'" viewBox="0 0 '+width+' '+height+'"><path data-portamento="'+(down?'descending':'ascending')+'" d="'+d+'" fill="none" stroke="black" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  return '<img class="gm-music-notation dictionary-music-notation dictionary-portamento-sign" data-notation="'+kind+'" src="data:image/svg+xml,'+encodeURIComponent(svg)+'" width="'+width+'" height="'+height+'" style="width:'+(down?'3.4':'1.5')+'em;height:auto" alt="'+label+'" aria-label="'+label+'" title="'+label+'">';
}
// Notes235 (formerly 236): approved Hindemith Glockenspiel score, display only.
// Stable identity is the complete Notes heading + [H: KM1-1], never a GM key or row number.
const NOTES_GLOCKENSPIEL_ASSET = {"gClef": "M376 415C374 427 376 428 382 434C398 449 419 470 438 491C522 583 572 702 572 815C572 902 548 988 507 1048C492 1070 466 1098 455 1098C441 1098 410 1072 390 1050C316 968 292 843 292 739C292 681 299 616 306 575C308 563 309 561 297 551C233 498 164 437 112 373C43 287 0 194 0 87C0 -87 119 -252 364 -252C387 -252 413 -250 433 -246C444 -244 446 -243 448 -255C460 -322 475 -409 475 -456C475 -604 375 -622 316 -622C262 -622 236 -606 236 -593C236 -586 245 -583 268 -576C299 -567 335 -540 335 -482C335 -427 300 -380 239 -380C172 -380 132 -433 132 -495C132 -560 171 -658 322 -658C389 -658 519 -628 519 -458C519 -401 501 -306 490 -244C488 -232 489 -233 503 -227C604 -187 671 -102 671 11C671 139 577 252 430 252C404 252 404 252 401 270ZM470 943C503 943 530 916 530 861C530 792 497 728 419 650C403 634 379 611 356 591C349 585 345 586 343 599C339 625 337 659 337 691C337 847 409 943 470 943ZM361 262C364 243 364 244 346 238C258 208 201 129 201 44C201 -46 248 -110 316 -133C324 -136 336 -139 343 -139C351 -139 355 -134 355 -128C355 -121 347 -118 340 -115C298 -97 268 -54 268 -8C268 49 307 92 368 109C384 113 386 112 388 101L438 -197C440 -208 439 -208 424 -211C408 -214 388 -216 368 -216C193 -216 80 -119 80 20C80 79 90 158 173 252C233 319 279 356 326 394C336 402 338 401 340 390ZM430 103C428 115 429 118 441 117C522 110 589 42 589 -46C589 -109 551 -160 495 -188C483 -194 481 -194 479 -182Z", "sharp": "M237 118C244 121 249 129 249 135V206C249 211 246 214 242 214C240 214 239 214 237 213C237 213 217 205 212 204C205 204 198 209 198 217V339C198 345 192 350 184 350C174 350 168 345 168 339V209C167 199 164 186 155 180C143 173 109 159 92 155C83 155 80 167 80 175V295C80 301 73 306 66 306C56 306 50 301 50 295V160C50 146 44 136 38 133C32 130 12 122 12 122C5 120 0 112 0 106V35C0 29 3 26 8 26C9 26 11 27 12 27C12 27 27 33 34 37C35 37 36 38 37 38C44 38 50 28 50 20V-79C50 -90 45 -99 39 -102C33 -104 12 -113 12 -113C5 -115 0 -123 0 -129V-200C0 -206 3 -209 8 -209C9 -209 11 -208 12 -208C12 -208 26 -202 35 -199C36 -198 37 -198 38 -198C45 -198 50 -209 50 -214V-337C50 -343 56 -348 63 -348C73 -348 80 -343 80 -337V-198C80 -185 85 -178 90 -176L151 -151C152 -151 154 -150 155 -150C163 -150 168 -162 168 -168V-293C168 -299 174 -304 181 -304C192 -304 198 -299 198 -293V-151C198 -143 202 -131 209 -128C216 -125 237 -117 237 -117C244 -114 249 -106 249 -100V-29C249 -24 246 -21 242 -21C240 -21 239 -21 237 -22L211 -32C205 -32 198 -26 198 -14V79C198 86 203 105 211 108ZM168 -45C162 -65 115 -85 92 -85C86 -85 81 -83 80 -80C78 -76 77 -54 77 -30C77 1 78 36 80 44C82 61 128 82 153 82C160 82 166 80 168 76C170 71 172 46 172 19C172 -8 170 -36 168 -45Z", "license": "Copyright © 2026, Steinberg Media Technologies GmbH (http://www.steinberg.net/),\nwith Reserved Font Name \"Bravura\".\n\nThis Font Software is licensed under the SIL Open Font License, Version 1.1.\nThis license is copied below, and is also available with a FAQ at:\nhttp://scripts.sil.org/OFL\n\n-----------------------------------------------------------\nSIL OPEN FONT LICENSE Version 1.1 - 26 February 2007\n-----------------------------------------------------------\n\nPREAMBLE\nThe goals of the Open Font License (OFL) are to stimulate worldwide\ndevelopment of collaborative font projects, to support the font creation\nefforts of academic and linguistic communities, and to provide a free and\nopen framework in which fonts may be shared and improved in partnership\nwith others.\n\nThe OFL allows the licensed fonts to be used, studied, modified and\nredistributed freely as long as they are not sold by themselves. The\nfonts, including any derivative works, can be bundled, embedded,\nredistributed and/or sold with any software provided that any reserved\nnames are not used by derivative works. The fonts and derivatives,\nhowever, cannot be released under any other type of license. The\nrequirement for fonts to remain under this license does not apply\nto any document created using the fonts or their derivatives.\n\nDEFINITIONS\n\"Font Software\" refers to the set of files released by the Copyright\nHolder(s) under this license and clearly marked as such. This may\ninclude source files, build scripts and documentation.\n\n\"Reserved Font Name\" refers to any names specified as such after the\ncopyright statement(s).\n\n\"Original Version\" refers to the collection of Font Software components as\ndistributed by the Copyright Holder(s).\n\n\"Modified Version\" refers to any derivative made by adding to, deleting,\nor substituting -- in part or in whole -- any of the components of the\nOriginal Version, by changing formats or by porting the Font Software to a\nnew environment.\n\n\"Author\" refers to any designer, engineer, programmer, technical\nwriter or other person who contributed to the Font Software.\n\nPERMISSION AND CONDITIONS\nPermission is hereby granted, free of charge, to any person obtaining\na copy of the Font Software, to use, study, copy, merge, embed, modify,\nredistribute, and sell modified and unmodified copies of the Font\nSoftware, subject to the following conditions:\n\n1) Neither the Font Software nor any of its individual components,\nin Original or Modified Versions, may be sold by itself.\n\n2) Original or Modified Versions of the Font Software may be bundled,\nredistributed and/or sold with any software, provided that each copy\ncontains the above copyright notice and this license. These can be\nincluded either as stand-alone text files, human-readable headers or\nin the appropriate machine-readable metadata fields within text or\nbinary files as long as those fields can be easily viewed by the user.\n\n3) No Modified Version of the Font Software may use the Reserved Font\nName(s) unless explicit written permission is granted by the corresponding\nCopyright Holder. This restriction only applies to the primary font name as\npresented to the users.\n\n4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font\nSoftware shall not be used to promote, endorse or advertise any\nModified Version, except to acknowledge the contribution(s) of the\nCopyright Holder(s) and the Author(s) or with their explicit written\npermission.\n\n5) The Font Software, modified or unmodified, in part or in whole,\nmust be distributed entirely under this license, and must not be\ndistributed under any other license. The requirement for fonts to\nremain under this license does not apply to any document created\nusing the Font Software.\n\nTERMINATION\nThis license becomes null and void if any of the above conditions are\nnot met.\n\nDISCLAIMER\nTHE FONT SOFTWARE IS PROVIDED \"AS IS\", WITHOUT WARRANTY OF ANY KIND,\nEXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF\nMERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT\nOF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL THE\nCOPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,\nINCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL\nDAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING\nFROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM\nOTHER DEALINGS IN THE FONT SOFTWARE.\n"};
// Display-only transcription of Don Quixote, IMSLP18787, PDF32/printed p.224.
// One black quarter note, downward stem, three tremolo strokes; no pitch implied.
// The existing GM trill artwork is shared by search results and Notes.
const SCORE_NATURAL_PATH = "M141 181C139 181 138 180 137 180C137 180 73 157 47 157C41 157 37 158 37 162V329C37 336 31 341 25 341H12C5 341 0 336 0 329V-186C0 -192 3 -195 8 -195C9 -195 11 -194 12 -194C12 -194 14 -194 15 -193C29 -187 85 -163 114 -163C124 -163 131 -166 131 -174V-323C131 -330 136 -335 143 -335H156C162 -335 168 -330 168 -323V179C168 184 164 187 160 187C159 187 157 187 156 186ZM37 39C37 53 98 79 122 79C128 79 131 78 131 74V-29C131 -47 74 -70 49 -70C42 -70 37 -68 37 -64Z";
const SCORE_TRILL_PATH = "M266 390C262 390 256 388 253 387L204 371C195 368 191 365 187 355L151 267C147 257 146 255 143 255C139 255 133 260 124 264C110 270 97 273 82 273C35 273 0 245 0 203C0 172 21 146 66 146C78 146 91 148 97 148C99 148 100 147 100 145C100 143 99 140 97 135L86 108C75 81 67 61 67 40C67 12 86 -10 124 -10C176 -10 226 32 226 106C226 130 222 152 213 174C211 179 210 181 210 184C210 190 216 195 232 204L238 207C273 228 297 242 316 242C325 242 329 239 329 227C329 217 326 205 323 198L250 17C248 12 247 9 247 6C247 2 250 0 258 0H307C316 0 319 2 323 12L388 174C401 207 433 244 455 244C461 244 465 242 465 238C465 229 443 226 443 198C443 178 458 166 479 166C503 166 521 186 521 221C521 250 506 274 469 274C443 274 422 260 407 243C398 233 397 229 393 229C388 229 392 236 384 251C377 264 362 273 340 273C300 273 262 253 241 242C228 235 222 231 217 231C215 231 214 232 214 234C214 238 217 244 219 249L269 373C271 378 272 381 272 384C272 388 270 390 266 390ZM82 250C94 250 109 246 120 240C129 235 133 231 133 226C133 223 131 218 129 213L125 203C120 190 116 187 103 184C90 181 78 179 68 179C35 179 27 195 27 209C27 227 42 250 82 250ZM189 167C192 167 192 164 194 159C202 141 203 123 203 105C203 61 176 21 147 21C139 21 136 26 136 33C136 41 140 54 144 64C144 65 145 65 183 160C185 165 186 167 189 167Z";
function scoreTrillChainSvg() {
    const escape=value=>String(value).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#039;');
    let body='<metadata>'+escape(NOTES_GLOCKENSPIEL_ASSET.license)+'</metadata><g fill="black" stroke="black">';
    for (const y of [50,56,62,68,74]) body+='<path d="M8 '+y+' H292" fill="none" stroke-width=".7"/>';
    const ledger=(x,y,small)=>{let lines='';for(let ly=44;ly>=y;ly-=6)lines+='<path data-ledger="'+(small?'grace':'main')+'" d="M'+(x-(small?4.62:7))+' '+ly+' H'+(x+(small?4.62:7))+'" stroke-width=".8"/>';return lines;};
    for (const [x,y,pitch,first,second] of [[30,38,'C6',41,38],[99,44,'A5',47,44],[168,50,'F5',53,50],[237,56,'D5',59,56]]) {
        body+=ledger(x,y,false)+'<ellipse data-duration="quarter" data-pitch="'+pitch+'" cx="'+x+'" cy="'+y+'" rx="4.6" ry="3.1" transform="rotate(-20 '+x+' '+y+')" stroke="none"/>';
        body+='<path data-stem="down" d="M'+(x-4)+' '+y+' V'+(y+25)+'" fill="none" stroke-width="1.25"/><path data-ornament="trill" d="'+SCORE_TRILL_PATH+'" transform="translate('+(x-5)+' '+(y-12)+') scale(.024 -.024)" stroke="none"/>';
        const beam=Math.min(first,second)-13.2,one=x+29,two=x+42;
        body+='<g data-after-notes="thirty-second-pair">';
        for(const [nx,ny] of [[one,first],[two,second]]) body+=ledger(nx,ny,true)+'<ellipse data-grace="thirty-second" cx="'+nx+'" cy="'+ny+'" rx="3.036" ry="2.046" transform="rotate(-20 '+nx+' '+ny+')" stroke="none"/><path data-stem="grace-up" d="M'+(nx+2.64)+' '+ny+' V'+beam+'" fill="none" stroke-width=".825"/>';
        for(const by of [beam,beam+4,beam+8])body+='<path data-beam="thirty-second" d="M'+(one+2.64)+' '+by+' H'+(two+2.64)+'" stroke-width="1.716"/>';
        if(x===30||x===168)body+='<path data-accidental="natural" d="'+SCORE_NATURAL_PATH+'" transform="translate('+(x+19)+' '+first+') scale(.017 -.017)" stroke="none"/>';
        body+='</g>';
    }
    body+='<path data-barline="end" d="M292 50 V74" fill="none" stroke-width="1"/>';
    return {width:300,height:100,body:body+'</g>'};
}

// Explicit Notes examples keep the GM source marker and the complete registered
// German quotation. Only its immediately following translation shares the score.
// Deduplication is per language field, never across the whole Notes body.
function notesUsageScoreRanges(value,source,language) {
  const ranges=[],lines=String(value).match(/[^\r\n]*(?:\r?\n|$)/g)||[];
  let offset=0,musical=false,tag='';
  for(let i=0;i<lines.length;i++){
    const line=lines[i].replace(/\r?\n$/,'');
    if(/^【[^】]+】$/.test(line)){musical=/^【(?:音楽用語としての訳例|Musical translation examples|Examples in musical contexts)】$/.test(line);tag='';}
    if(/^\[[^\]]+\]$/.test(line))tag=line;
    if(musical)for(const [id,entry]of Object.entries(SCORE_EXAMPLE_REGISTRY)){
      if(!entry.notesGerman||tag!==entry.notesSource||!String(source).split(/\s*,\s*/).includes(entry.notesSource))continue;
      const german=line.replace(/^German: /,'');
      if(stripScoreExampleTokens(german).normalize('NFC').trim()!==entry.notesGerman)continue;
      ranges.push({id,start:offset,end:offset+line.length});
      const next=(lines[i+1]||'').replace(/\r?\n$/,'');
      if(next.trim()&&!/^(?:\[|【|German:)/.test(next)&&(language!=='en'||/^English: .+/.test(next)))ranges.push({id,start:offset+lines[i].length,end:offset+lines[i].length+next.length});
    }
    offset+=lines[i].length;
  }
  return ranges;
}
function notesTrillChainImage(language) {
  const label=language==='en'?'Chain of trills: main quarter notes C6, A5, F5, D5; four pairs of small thirty-second after-notes with triple beams; two naturals; no clef.':'トリルの連鎖：主四分音符C6・A5・F5・D5、各トリル後に小32分音符2個を三重連桁で示す4組、ナチュラル2個。音部記号なし。';
  const {width,height,body}=scoreTrillChainSvg();
  const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '+width+' '+height+'" width="'+width+'" height="'+height+'">'+body+'</svg>';
  return '<span class="rs-score-example-scroll" tabindex="0" role="region" aria-label="'+label+'"><img class="gm-music-notation dictionary-music-notation gm-score-example-gm325" data-notation="gm325-example" src="data:image/svg+xml,'+encodeURIComponent(svg)+'" width="'+width+'" height="'+height+'" alt="'+label+'" aria-label="'+label+'" title="'+label+'"></span>';
}

function renderDictionaryNotationText(text, german, source, language, renderText) {
  const escape = value => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
  const heading = 'alle in den Bläsern als トレモロ音符 notirten Stellen sind mit Zungenschlag auszuführen.';
  const value = String(text ?? '');
  const render = typeof renderText === 'function' ? renderText : escape;
  const glockenspielHeading = 'Ein Stab aus einem Glockenspiel (Klang Fis(の譜例) , ebenso notiert)';
  const hasGlockenspielToken=!!scoreExampleRegistryEntry({de:german,source},'hindemith-glockenspiel-fsharp5') && /\[\[score:hindemith-glockenspiel-fsharp5\]\]/i.test(String(german??''));
  const notesContext=String(source??'').trim()==='[H: KM1-1]' && (String(german??'').normalize('NFC').trim()===glockenspielHeading || (hasGlockenspielToken && stripScoreExampleTokens(german).normalize('NFC').trim().startsWith('Ein Stab aus einem Glockenspiel')));
  const portamentoIds=['heldenleben-portamento-strong','heldenleben-portamento-slide'];
  const portamento=portamentoIds.map(id=>scoreExampleRegistryEntry({de:german,source},id)).find(Boolean);
  const usageRanges=/\[\[score:/i.test(value)?notesUsageScoreRanges(value,source,language):[];
  const usageAt=(id,position)=>usageRanges.find(range=>range.id===id&&position>=range.start&&position<range.end);
  const tokenized=renderScoreExampleTokens(value,(id,position)=>{
    if(usageAt(id,position)&&id==='mahler-trill-chain')return notesTrillChainImage(language);
    const entry=scoreExampleRegistryEntry({de:german,source},id);
    if(!entry || entry.renderer!=='dictionary')return '';
    return entry.kind==='glockenspiel-fsharp5' ? notesGlockenspielImage(language) : /^portamento-wave-/.test(entry.kind) ? notesPortamentoImage(entry.kind,language) : '';
  },render,language,position=>usageRanges.find(range=>position>=range.start&&position<range.end)?.start??'');
  if(tokenized.found)return tokenized.html;
  // Narrow legacy bridge, so code can be released before the Sheet token migration.
  if(portamento){
    const marker=/^(?:\s*\/|The symbol \/)/.exec(value);
    if(marker){const position=marker[0].lastIndexOf('/');return render(value.slice(0,position))+notesPortamentoImage(portamento.kind,language)+render(value.slice(position+1));}
  }
  if (notesContext && value) {
    const image=notesGlockenspielImage(language);
    if (value.normalize('NFC').trim() === glockenspielHeading) {
      const token='(の譜例)',position=value.indexOf(token);
      return render(value.slice(0,position))+image+render(value.slice(position+token.length));
    }
    // Translation remains verbatim; one complete approved example follows it.
    return render(value)+' '+image;
  }
  // Preserve the quotation and its explicit short-pause meaning; only draw its signs.
  const quote = '𝄐 bedeutet hier nur ein kurzes Anhalten auf dem Taktstrich und nicht etwa eine Fermate.';
  if (String(german ?? '').normalize('NFC').trim() === 'anhalten' && String(source ?? '').includes('[GM]') && value.includes(quote)) {
    const position = value.indexOf(quote), token = '𝄐';
    const label = language === 'en' ? 'Sign for a brief pause at the barline, without a sustained hold' : '小節線上の短い休止を示す記号（長く保持しない）';
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 39 48" width="39" height="48"><path d="M5 28 C8 7 31 7 34 28" fill="none" stroke="black" stroke-width="2.3"/><circle cx="19.5" cy="27" r="2.5"/></svg>';
    const image = '<img class="gm-music-notation dictionary-music-notation" data-notation="short-pause" src="data:image/svg+xml,' + encodeURIComponent(svg) + '" width="39" height="48" alt="' + escape(label) + '" aria-label="' + escape(label) + '" title="' + token + '">';
    const positions = [position];
    const translation = 'Here the symbol 𝄐 indicates only a brief pause at the barline, not a fermata';
    const translatedPosition = language === 'en' ? value.indexOf(translation, position + quote.length) : -1;
    if (translatedPosition >= 0) positions.push(translatedPosition + 'Here the symbol '.length);
    let last = 0, html = '';
    for (const signPosition of positions) {
      html += render(value.slice(last, signPosition)) + image;
      last = signPosition + token.length;
    }
    return html + render(value.slice(last));
  }
  if (String(german ?? '').normalize('NFC').trim() !== heading || String(source ?? '').trim() !== '[RS: Qui]' || value !== String(german ?? '')) return render(value);
  const token = 'トレモロ音符', position = value.indexOf(token), english = language === 'en';
  const label = english ? 'Single quarter note with a downward stem and three tremolo strokes' : '下向き符幹の四分音符1個に斜線3本のトレモロ表記';
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="38" height="50" viewBox="0 0 38 50">' +
    '<ellipse data-note="quarter" cx="25" cy="10" rx="6" ry="4" transform="rotate(-20 25 10)" fill="black"/>' +
    '<path data-stem="single" data-stem-direction="down" d="M20 11 V44" stroke="black" stroke-width="1.7"/>' +
    [0, 6, 12].map(y => '<path data-tremolo-stroke="true" d="M8 ' + (25 + y) + ' L29 ' + (17 + y) + ' V' + (21 + y) + ' L8 ' + (29 + y) + ' Z" fill="black"/>').join('') + '</svg>';
  const image = '<img class="gm-music-notation dictionary-music-notation" data-notation="quarter-tremolo-three" src="data:image/svg+xml,' + encodeURIComponent(svg) + '" width="38" height="50" alt="' + escape(label) + '" aria-label="' + escape(label) + '" title="' + (english ? '[tremolo notes]' : token) + '">';
  return render(value.slice(0, position)) + image + render(value.slice(position + token.length));
}

/** Present only standalone work citations following a corpus example; never change stored text. */
function renderNotesWorkCitations(html, language) {
  let corpus = false, count = 0, fence = false, inlineExample = false;
  const gm = /^(?:(?:Symphonie Nr\.|Symphony No\.) (?:[1-9]|10)|Das Lied von der Erde|Das klagende Lied(?: ?(?:（(?:1880|1899)年版）|\((?:1880|1899) version\)))?|Lieder eines fahrenden Gesellen|Des Knaben Wunderhorn|Kindertotenlieder|Fünf Rückert-Lieder|Blumine|Totenfeier)$/;
  const catalogue = /^(?:WWV|Op\.|TrV)\s*\d+[A-Za-z]?(?:\s*\/\s*(?:WWV|Op\.|TrV)\s*\d+[A-Za-z]?)?$/;
  function citation(value) {
    const parts = value.split(language === 'en' ? /;\s*/ : /\s*／\s*(?=《)/);
    return parts.every(function (part) {
      const match = language === 'en' ? part.match(/^([^<>]+?), ((?:WWV|Op\.|TrV).+)$/) : part.match(/^《([^《》]+)》(?: (.+))?$/);
      if (match) return /^[A-ZÄÖÜ]/.test(match[1]) && (match[2] ? catalogue.test(match[2]) : true);
      return language === 'en' && gm.test(part);
    });
  }
  return String(html).split('<br>').map(function (line) {
    const plain = line.replace(/<[^>]*>/g, '').trim();
    if (/^(?:\x60{3}|~~~)/.test(plain)) { fence = !fence; count = 0; inlineExample = false; return line; }
    if (fence) return line;
    if (/^\[(?:GM|RW: Oper|RS: Oper)\]$/.test(plain)) { corpus = true; count = 0; inlineExample = false; return line; }
    if (/^【[^】]+】$/.test(plain)) { corpus = false; count = 0; inlineExample = false; return line; }
    if (!plain) { count = 0; inlineExample = false; return line; }
    if (corpus && (count >= 2 || inlineExample) && citation(plain)) {
      count = 0;
      // Only automatic dictionary links are removed; explicit source/reference links survive.
      let content = line.replace(/<a\b([^>]*class=["'][^"']*\bterm-link\b[^"']*["'][^>]*)>([\s\S]*?)<\/a>/gi, '$2');
      // Only collapse plain/automatic-linked citations; never discard explicit source links.
      if (!/<a\b/i.test(content)) {
        const parts = content.split(language === 'en' ? /;\s*/ : /\s*／\s*(?=《)/);
        const keyed = parts.map(function (text) {
          const catalog = text.match(/(?:WWV|Op\.|TrV)\s*\d+[A-Za-z]?(?:\s*\/\s*(?:WWV|Op\.|TrV)\s*\d+[A-Za-z]?)?/);
          const key = catalog ? catalog[0].replace(/\s+/g, '') : text.replace(/[《》]/g, '').replace('Symphony No.', 'Symphonie Nr.').replace(/（(1880|1899)年版）/g, ' ($1 version)').replace(/\s+/g, ' ').trim();
          return {text: text, key: key};
        }).sort(function (a, b) { return a.key < b.key ? -1 : a.key > b.key ? 1 : 0; });
        let hash = 2166136261;
        const seed = keyed.map(function (item) { return item.key; }).join('|');
        for (let i = 0; i < seed.length; i++) { hash ^= seed.charCodeAt(i); hash = Math.imul(hash, 16777619) >>> 0; }
        content = keyed[hash % keyed.length].text;
      }
      inlineExample = false;
      return '<span class="notes-work-citation" lang="' + (language === 'en' ? 'en' : 'ja') + '">' + content + '</span>';
    }
    inlineExample = language !== 'en' && /^[^「」]+[:：]\s*「[^」]+」/.test(plain);
    count++;
    return line;
  }).join('<br>');
}

/** English Notes presentation only: legacy bodies and source data remain unchanged. */
function renderNotesEnglishLayout(html, language) {
  html = renderNotesWorkCitations(html, language);
  if (language !== 'en') return html;
  const lines = html.split('<br>');
  const layoutLines = html.replace(/<br>/g, '\u0000').replace(/&quot;[^]*?&quot;|(?<![A-Za-z0-9])&#0?39;[^]*?&#0?39;(?![A-Za-z0-9])|„[^“]*“|“[^”]*”|‘[^’]*’|«[^»]*»|「[^」]*」|『[^』]*』|`[^`]*`/g,
    function (quoted) { return quoted.replace(/[^\u0000]/g, ' '); }).split('\u0000');
  let italian = lines[0] === 'Italian:', musical = false, fence = null;
  return lines.map(function (line, index) {
    const delimiter = line.match(/^(`{3,}|~{3,})/);
    if (delimiter) {
      if (!fence) fence = delimiter[1];
      else if (delimiter[1][0] === fence[0] && delimiter[1].length >= fence.length && line === delimiter[1]) fence = null;
      return line;
    }
    if (fence) return line;
    if (italian) {
      if (!index) return '<strong class="notes-italian-heading">Italian:</strong>';
      if (!line.trim()) italian = false;
      else {
        const pair = line.match(/^(.+?) — (.+)$/);
        return pair ? '<span class="notes-italian-pair"><span lang="it">' + pair[1] + '</span> — ' + pair[2] + '</span>' : line;
      }
    }
    if (/^【[^】]+】$/.test(layoutLines[index])) {
      musical = /^【(?:Musical translation examples|Examples in musical contexts)】$/.test(layoutLines[index]);
      if (musical) return '<strong class="notes-example-heading">' + line + '</strong>';
    }
    if (musical && /^(?:German|English): /.test(layoutLines[index])) {
      const label = line.startsWith('German:') ? 'German' : 'English';
      return '<span class="notes-example-line" lang="' + (label === 'German' ? 'de' : 'en') + '"><strong class="notes-example-label">' + label + ':</strong> ' + line.slice(label.length + 2) + '</span>';
    }
    return line;
  }).join('<br>');
}

if(typeof module!=='undefined' && module.exports)module.exports={stripScoreExampleTokens,scoreExampleSearchText,SCORE_EXAMPLE_REGISTRY};
