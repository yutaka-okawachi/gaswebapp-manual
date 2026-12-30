'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
const c=vm.createContext({});
vm.runInContext(['dictionary_candidate_workflow.js','sheet_column_layout.js','maintenance_text_style.js','row_completion_notes.js','row_completion_review.js','row_completion.js'].map(f=>fs.readFileSync(path.join(root,'src',f),'utf8')).join('\n'),c);
let passed=0;const test=(name,fn)=>{try{fn();passed++;}catch(e){e.message=name+': '+e.message;throw e;}};
function adoptedBook(tab,mode){
  const file={GM:'mahler',RW:'richard_wagner',RS:'richard_strauss',Notes:'dic_notes'}[tab];
  const ja=JSON.parse(fs.readFileSync(path.join(root,'mahler-search-app/data/'+file+'.json'),'utf8'));
  const en=JSON.parse(fs.readFileSync(path.join(root,'en/mahler-search-app/data/'+file+'.json'),'utf8'));
  const names=['ja_old','en','修正案','de','ja'];
  const identity=r=>tab==='Notes'?r[0]:JSON.stringify([r.de,r.data,r.Oper,r.Aufzug,r.Szene,r.page]);
  const byId=new Map(en.map(r=>[identity(r),r]));
  const rows=[names,...ja.map(a=>{const b=byId.get(identity(a)),de=tab==='Notes'?a[0]:a.de,j=tab==='Notes'?a[1]:a.ja,e=b?(tab==='Notes'?b[1]:b.ja):'';return ['NEVER_SEND_OLD',mode==='old-only'?'':e,'NEVER_SEND_REVIEW',de,mode==='old-only'?'':j];})];
  const sheet={getName:()=>tab,getLastRow:()=>rows.length,getLastColumn:()=>names.length,getRange(r,col,n=1,w=1){return{getValues:()=>rows.slice(r-1,r-1+n).map(a=>a.slice(col-1,col-1+w)),getDisplayValues:()=>rows.slice(r-1,r-1+n).map(a=>a.slice(col-1,col-1+w)),getFormulas:()=>Array.from({length:n},()=>Array(w).fill(''))};}};
  return{getSheetByName:name=>name===tab?sheet:null};
}
function row(tab,values){return{tab,number:1000,draft:{whom_en:'Approved recipient'},snapshot:{values:{de:'Leise',ja:'',en:'',source:'[GM]',data:'M-1-1-1-all&',Oper:'work',Aufzug:'1',Szene:'2',page:'10',whom:'Orchester',whom_en:'',...values}}};}
const opts=(extra={})=>({tab:'Notes',de:'term',basis:'',profile:'dictionary',known:{english:'',italian:''},restrictEquivalents:true,...extra});

for(const tab of ['GM','RW','RS','Notes'])test(tab+' uses two bounded current adopted ja/en examples; never old/review columns',()=>{
  const examples=c.maintenanceStyleExamples_(adoptedBook(tab),tab,999,'dictionary');assert(examples.length>=1&&examples.length<=2);
  assert(!JSON.stringify(examples).includes('NEVER_SEND'));assert(examples.every(e=>e.de&&e.ja&&e.en&&e.columns==='current ja/en'&&!/https?:|\S+@\S+/.test(e.ja+e.en)));
  assert.throws(()=>c.maintenanceStyleExamples_(adoptedBook(tab,'old-only'),tab,999,'dictionary'),/採用例/);
});
for(const [tab,handler]of [['GM','rowCompletionGm_'],['RW','rowCompletionRw_'],['RS','rowCompletionRs_'],['Notes','rowCompletionNotes_']])test(tab+' named context and prompt bind tab-specific rules',()=>{
  const r=row(tab),context=c[handler](adoptedBook(tab),r),request=c.rowCompletionRequest_({tab}, {...r,targets:['ja','en']},'synthetic-model',context),input=JSON.parse(request.input);
  assert.equal(input.tab,tab);assert.equal(context.tab,tab);assert.equal(input.style_version,'2026-12-30');assert(input.format_rules.length>=8);assert(input.adopted_style_examples.length);
  assert(input.format_rules.join('\n').includes('例の内容'));assert(input.format_rules.join('\n').includes('plate'));
  assert(!JSON.stringify(input).includes('NEVER_SEND'));assert.equal(request.store,false);
  assert.equal(input.format_rules.join('\n').includes('説明的な導入文は付けない'),tab==='Notes');
  if(tab==='Notes'){assert.equal(input.domain_context.task,'notes_dictionary');assert.equal(input.domain_context.source_document_fetched,false);}
  else if(tab==='GM'){assert.equal(input.domain_context.task,'gm_performance_translation');assert.equal(input.domain_context.location,r.snapshot.values.data);}
  else{assert.equal(input.domain_context.tab,tab);assert.equal(input.domain_context.work,'work');assert.equal(input.domain_context.approved_whom_en,'Approved recipient');}
});
test('daily-maintenance new Notes request carries the editorial rules without changing completion or request shape',()=>{
  const r={...row('Notes',{de:'offen'}),targets:['ja','en']}, context=c.rowCompletionNotes_(adoptedBook('Notes'),r);
  const normal=c.rowCompletionRequest_({tab:'Notes'},r,'synthetic-model',context);
  const direct=c.rowCompletionRequest_({tab:'Notes',directNotesDraft:true},r,'synthetic-model',context);
  const normalInput=JSON.parse(normal.input), directInput=JSON.parse(direct.input);
  for (const rule of ['RW の用例','RS の用例','Wagner’s example','Richard Strauss’s example','器楽と声楽','均一な pp で']) {
    assert(directInput.format_rules.some(line=>line.includes(rule)),rule);
  }
  assert.match(direct.instructions,/採用例に残る表記ゆれを解説に持ち込まない/);
  const examples=['「offen」','“offen”','GM では Viertel を扱う．','「offen」の指示','「使用楽譜」','印刷 p. 17／pdf通算 p. 15','printed p. 17 / PDF p. 15','MarkdownやHTML','採用済み訳例','GM の用例','自筆譜・歴史資料','英語の本文は Mahler','出典見出しの [GM] は両言語でそのまま使う','《SYMPHONIE I》','別版のpdfに使用楽譜側の版名を付けない'];
  for(const example of examples){
    assert(directInput.format_rules.some(rule=>rule.includes(example)),example);
    assert(!normalInput.format_rules.some(rule=>rule.includes(example)),example);
  }
  assert.deepEqual(directInput.format_rules.slice(0,normalInput.format_rules.length),normalInput.format_rules);
  delete directInput.format_rules;delete normalInput.format_rules;
  assert.deepEqual(directInput,normalInput);
  assert.deepEqual(direct.text,normal.text);
  assert.equal(direct.store,false);
});
test('Einsatz: only translations and editorial prose receive typographical fixes',()=>{
  const de="Stimmen vom Einsatz bis zu 'Langsam' in gleichmässigem pp";
  const original="それぞれの入りから 'Langsam' まで，均一なppで";
  const gm=row('GM',{de});
  assert.equal(c.rowCompletionValidateText_(gm,'ja',original),'それぞれの入りから「Langsam」まで，均一な pp で');
  assert.equal(c.rowCompletionValidateText_(gm,'en',"The players' entries until 'Langsam'."),'The players\' entries until “Langsam”.');
  assert.equal(gm.snapshot.values.de,de);
  const examples='【音楽用語としての訳例】\n[GM]\n'+de+'\n'+original;
  const ja=examples+'\n\n【補足】\n[RW: Oper] の用例では均一なppで，GMの用例では「均一なppで」とある．';
  const expected=examples+'\n\n【補足】\nRW の用例では均一な pp で，GM の用例では「均一なppで」とある．';
  assert.equal(c.maintenanceNotesLayout_(ja,'ja'),expected);
  assert.equal(c.maintenanceNotesLayout_(expected,'ja'),expected);
  const existing=row('Notes',{ja:'【補足】\n[RW: Oper] の用例では出だし．'});
  const protectedTranslation='【Usage notes】\nIn the [RW: Oper] example, it means the entrance.';
  assert.equal(c.rowCompletionValidateText_(existing,'en',protectedTranslation),protectedTranslation);
  const en="【Usage notes】\nIn the [RW: Oper] example, 'Langsam' is quoted. In the [RS: Oper] example, it isn’t.";
  assert.equal(c.maintenanceNotesLayout_(en,'en'),'【Usage notes】\nIn Wagner’s example, “Langsam” is quoted. In Richard Strauss’s example, it isn’t.');
  for(const line of ['【補足】\n[GM]\n[RW: Oper]','【補足】\n「[GM] の用例」','【補足】\n[RW: Oper](https://example.test/a)','【参考資料】\n[RW: Oper] の用例','【補足】\n[[score:abc]]','【補足】\nB管クラリネットの低い Es','【補足】\n（参照譜での確認位置：練習C）']) {
    assert.equal(c.maintenanceNotesLayout_(line,'ja'),line);
  }
  for (const value of ['The clarinet’s entry in Wagner’s example.',"die 'E Saite' auf D herab zu stimmen: An instruction.",'(Verified location in the reference score: Symphonie "Die Harmonie der Welt")']) {
    const line='【Usage notes】\n'+value;
    assert.equal(c.maintenanceNotesLayout_(line,'en'),line);
  }
});
test('Notes catalogue examples are safe adopted first-paragraph excerpts',()=>{
  const examples=c.maintenanceStyleExamples_(adoptedBook('Notes'),'Notes',1000,'catalogue');assert.equal(examples[0].de,'AV');assert(examples[0].excerpt);assert(!/【英】|Italian:/.test(examples[0].ja+examples[0].en));
});
test('Notes dictionary learns current Bogen headings and labelled examples beyond the first 200 rows',()=>{
  const examples=c.maintenanceStyleExamples_(adoptedBook('Notes'),'Notes',1000,'dictionary');
  assert.equal(examples[0].de,'Bogen');assert(examples[0].ja.includes('【音楽用語としての訳例】'));
  assert(examples[0].en.includes('【General meanings】'));
  assert(examples[0].en.includes('【Examples in musical contexts】'));
  const musical=examples[0].en.split('【Examples in musical contexts】')[1].split(/\n【[^】]+】/)[0];
  const labels=[...musical.matchAll(/^(German|English):[ \t]+\S[^\n]*/gm)];
  assert(labels.length>=2 && labels.length%2===0,'Current adopted examples need original/translation labels');
  labels.forEach((label,index)=>assert.equal(label[1],index%2===0?'German':'English','Original and translation labels stay paired; multiline text is allowed'));
  assert(examples[0].purpose==='style_only');
});

test('legacy musical heading remains valid independently of the current adopted example',()=>{
  const legacy='Italian: arco\n\n【General meanings】\nA bow.\n\n【Musical translation examples】\nWith the bow.';
  assert.equal(c.maintenanceStyleValidate_(legacy,'en',opts({de:'Bogen',known:{english:'bow',italian:'arco'},newBody:true,requireMusicExamples:true})),legacy);
});
test('new Notes prompt separates adopted usage evidence from style examples and unverified lexical proposals',()=>{
  const r=row('Notes',{de:'Saite',source:'[GM], [RW: Oper], [RS: Oper]'}),context=c.rowCompletionNotes_(adoptedBook('Notes'),r);
  const request=c.rowCompletionRequest_({tab:'Notes'},{...r,targets:['ja','en']},'synthetic-model',context),input=JSON.parse(request.input);
  assert.equal(input.domain_context.new_dictionary,true);assert.equal(input.domain_context.source_document_fetched,false);
  assert(request.instructions.includes('語彙知識による未確認'));assert(request.instructions.includes('空欄であること自体は省略理由にしない'));
  assert(request.instructions.includes('模範')===false||input.format_rules.join('').includes('模範'));
  assert(request.text.format.schema.required.includes('notes_support'));
  const existing=row('Notes',{de:'Saite',ja:'【一般的な意味】\n弦．'});
  const old=c.rowCompletionRequest_({tab:'Notes'},{...existing,targets:['en']},'synthetic-model',c.rowCompletionNotes_(adoptedBook('Notes'),existing));
  assert(!old.text.format.schema.properties.notes_support);assert(!JSON.parse(old.input).domain_context.new_dictionary);
});
test('Notes has separate dictionary, annotation, and catalogue profiles',()=>{
  assert.equal(c.maintenanceStyleProfile_('Notes',{de:'AV'}),'catalogue');assert.equal(c.maintenanceStyleProfile_('Notes',{de:'abwärts'}),'dictionary');
  assert.equal(c.maintenanceStyleProfile_('Notes',{de:'a very long quoted instruction with many separate words'}),'annotation');
  assert.equal(c.maintenanceStyleProfile_('Notes',{de:'short',ja:'項目固有の解説．'}),'annotation');
});
test('catalogue abbreviations do not get correspondence or generic dictionary sections',()=>{
  for(const headword of ['AV','TrV']){
    assert.throws(()=>c.maintenanceStyleValidate_('【英】catalogue\n\n目録番号．','ja',opts({de:headword})),/作品目録/);
  }
});
test('new Japanese punctuation is formatted selectively, foreign quotation/URL/code/tokens preserved',()=>{
  const input='本文、説明。「Deutsch、Original。」 https://example.invalid/。 `code、。` [[score:example]] <span title="原文、。">';
  const expected='本文，説明．「Deutsch、Original。」 https://example.invalid/。 `code、。` [[score:example]] <span title="原文、。">';
  assert.equal(c.maintenanceStylePunctuation_(input),expected);
  assert.throws(()=>c.maintenanceStyleValidate_('意味, 解説.','ja',opts({profile:'annotation'})),/ASCII/);
});
test('foreign header prefaces, generic disclaimers and invented equivalents are rejected',()=>{
  for(const text of ['対応する表現：【英】side','Corresponding expressions: side','意味が近い表現を挙げている．','【英】unverified\n\n【一般的な意味】\n意味．'])assert.throws(()=>c.maintenanceStyleValidate_(text,'ja',opts()));
  assert.throws(()=>c.maintenanceStyleValidate_('【英】side，page\n\n意味．','ja',opts({known:{english:'side, page',italian:''}})),/ASCII/);
});
test('English Notes omits English equivalents, preserves known Italian only',()=>{
  const options=opts({known:{english:'side, page',italian:'lato, pagina'}});
  assert.equal(c.maintenanceStyleValidate_('Italian: lato, pagina\n\n【General meanings】\nSide.','en',options),'Italian: lato, pagina\n\n【General meanings】\nSide.');
  for(const bad of ['English: side\nItalian: lato, pagina','Corresponding expressions: lato','【伊】lato, pagina','Italian: lato，pagina\nMeaning.','Meaning without provided Italian.'])assert.throws(()=>c.maintenanceStyleValidate_(bad,'en',options));
});
test('multiple meaning groups retain all corresponding terms and item-specific annotations',()=>{
  const ja='【英】coordinated, adjusted／【伊】coordinato\n【英】tuned／【伊】accordato\n【英】balanced／【伊】bilanciato〔均衡の調整〕\n\n項目固有の説明．';
  const known=c.maintenanceStyleKnown_(ja,'');assert.equal(known.groups.length,3);assert.equal(known.italian,'coordinato, accordato, bilanciato');assert(known.groups[2].italian.includes('均衡の調整'));
  const en='Italian: coordinato, accordato, bilanciato\n\nHere bilanciato refers specifically to balance.';
  assert.equal(c.maintenanceStyleValidate_(en,'en',opts({known,basis:ja})),en);
  assert.throws(()=>c.maintenanceStyleValidate_('Italian: coordinato\n\nMeaning.','en',opts({known,basis:ja})),/Italian:|英伊対応/);
});
test('Shared punctuation preserves possessive proper names',()=>{
  assert.equal(c.maintenanceStylePunctuation_("Strauss's 作品、Bruckner's 作品。"),"Strauss's 作品，Bruckner's 作品．");
});
test('new dictionary needs proper meaning section; existing annotation is not forced into it',()=>{
  assert.throws(()=>c.maintenanceStyleValidate_('短い訳','ja',opts({newBody:true})),/見出し/);
  assert.equal(c.maintenanceStyleValidate_('項目固有の用法説明．','ja',opts({profile:'annotation',basis:'項目固有の用法説明．'})),'項目固有の用法説明．');
  assert.equal(c.maintenanceStyleValidate_('Specific usage note.','en',opts({profile:'annotation',basis:'項目固有の用法説明．'})),'Specific usage note.');
});
for(const tab of ['GM','RW','RS'])test(tab+' translations reject Notes boilerplate and verbose short-phrase expansions',()=>{
  const options={tab,de:'Leise',basis:'Leise'};assert.equal(c.maintenanceStyleValidate_('静かに','ja',options),'静かに');assert.equal(c.maintenanceStyleValidate_('Softly.','en',options),'Softly.');
  for(const bad of ['【一般的な意味】\n静かに','Italian: piano','訳：静かに','静かに\n独自の参考説明'])assert.throws(()=>c.maintenanceStyleValidate_(bad,'ja',options));
  assert.throws(()=>c.maintenanceStyleValidate_('静かに．','ja',options),/句点/);
});
test('proper names, spacing, work names and plate additions are checked without changing quotes',()=>{
  for(const text of ['ヒンデミット の作品．','Hindemithの作品．','作品Hindemith．','plate no. 123'])assert.throws(()=>c.maintenanceStyleValidate_(text,'ja',opts({profile:'annotation'})));
  assert.equal(c.maintenanceStyleValidate_('Hindemith の作品．「ブルックナー、引用。」','ja',opts({profile:'annotation'})),'Hindemith の作品．「ブルックナー、引用。」');
  const r=row('Notes',{de:'Original [[score:real]]',ja:'Hindemith《Kammermusik》 https://example.invalid/a#page=2 [[score:real]]'});
  assert.throws(()=>c.rowCompletionValidateText_(r,'en','Another title [[score:real]]'),/トークン/);
});
test('RW/RS preserve named recipients in de and never prepend an extra recipient heading',()=>{
  for(const tab of ['RW','RS']){
    const r=row(tab,{de:'Farzana und Zemina treten hervor.',whom:'Farzana, Zemina'});
    assert.equal(c.rowCompletionValidateText_(r,'en','Farzana and Zemina step forward.'),'Farzana and Zemina step forward.');
    assert.throws(()=>c.rowCompletionValidateText_(r,'en','Farzana steps forward.'),/固有名詞/);
    assert.throws(()=>c.rowCompletionValidateText_(row(tab),'en','Orchestra: Softly'),/指示対象/);
  }
});
function headingRow() {
  const r=row('Notes',{de:'Saite',source:'[GM], [RW: Oper], [RS: Oper]'});
  r.notesSupport={kind:'new_dictionary_proposal',english:'',italian:'',
    examples:['GM','RW','RS'].map(tab=>({tab,id:tab+':2'})),usageIds:['GM:2','RW:2','RS:2']};
  return r;
}
function headingBody(field,body) {
  return (field==='ja'?'【一般的な意味】\n弦．\n\n【音楽用語としての訳例】':'【General meanings】\nA string.\n\n【Musical translation examples】')+'\n'+body;
}
test('evidenced source group headings have bracketed formatting and safe comparison copies',()=>{
  const r=headingRow();
  for(const field of ['ja','en']){
    const draft=headingBody(field,'[GM]\nG-Saite\n\n[RW: Oper]\ndoppelte Saiten\n\n[RS: Oper]\nkeine leeren Saiten');
    assert.equal(c.rowCompletionValidateText_(r,field,draft),draft);
    const formatted=c.rowCompletionNotesFormatHeadings_(r,field,draft);
    assert.equal(formatted,draft);
    const plain=draft.replace(/^\[(GM|RW: Oper|RS: Oper)\]$/gm,'$1');
    assert.equal(c.rowCompletionNotesFormatHeadings_(r,field,plain),draft);
    assert.equal(c.rowCompletionNotesFormatHeadings_(r,field,formatted),formatted);
    assert.equal(c.rowCompletionValidateText_(r,field,formatted),formatted);
  }
  assert(c.maintenanceStyleRules_('Notes','dictionary').join('\n').includes('独立した見出しは[GM]'));
});
test('heading formatting requires the source marker and a selected adopted example with the same tab',()=>{
  for(const mode of ['source','usage','example','tab','id','kind','missing']){
    const r=headingRow();
    if(mode==='source')r.snapshot.values.source='[RW: Oper], [RS: Oper]';
    if(mode==='usage')r.notesSupport.usageIds=['RW:2','RS:2'];
    if(mode==='example')r.notesSupport.examples=[];
    if(mode==='tab')r.notesSupport.examples[0].tab='RW';
    if(mode==='id')r.notesSupport.examples[0].id='GM:unverified';
    if(mode==='kind')r.notesSupport.kind='other';
    if(mode==='missing')delete r.notesSupport;
    const draft=headingBody('ja','[GM]\nG-Saite');
    assert.equal(c.rowCompletionNotesFormatHeadings_(r,'ja',draft),draft,mode);
    assert.throws(()=>c.rowCompletionValidateText_(r,'ja',draft),/トークン/);
  }
});
test('formatting never rewrites existing bodies, other tabs, annotations, catalogue entries, or original markers',()=>{
  for(const mode of ['ja','en','GM','RW','RS','annotation','catalogue','original']){
    const r=headingRow();
    if(mode==='ja')r.snapshot.values.ja='【一般的な意味】\n既存の本文．';
    if(mode==='en')r.snapshot.values.en='Existing body.';
    if(['GM','RW','RS'].includes(mode))r.tab=mode;
    if(mode==='annotation')r.snapshot.values.de='one two three four five six seven';
    if(mode==='catalogue')r.snapshot.values.de='AV';
    if(mode==='original')r.snapshot.values.de='Saite [GM]';
    const draft=headingBody('ja','[GM]\nG-Saite');
    assert.equal(c.rowCompletionNotesFormatHeadings_(r,'ja',draft),draft,mode);
  }
});
test('inline, detailed, unknown, misplaced, duplicated, and code-quoted source markers stay protected',()=>{
  const r=headingRow();
  for(const body of ['Text [GM]','[GM: symphony-1]','[H: KM1-1]','[GM]\nG-Saite\n[GM]\nMore',
    '```text\n[GM]\n```','~~~text\n[GM]\n~~~','【別の説明】\n[GM]\nG-Saite']){
    const draft=headingBody('ja',body),formatted=c.rowCompletionNotesFormatHeadings_(r,'ja',draft);
    assert.throws(()=>c.rowCompletionValidateText_(r,'ja',formatted),/トークン/,body);
  }
  const misplaced='【一般的な意味】\n[GM]\n弦．\n\n【音楽用語としての訳例】\nG-Saite';
  assert.equal(c.rowCompletionNotesFormatHeadings_(r,'ja',misplaced),misplaced);
  const wrongLanguage=headingBody('ja','[GM]\nG-Saite');
  assert.equal(c.rowCompletionNotesFormatHeadings_(r,'en',wrongLanguage),wrongLanguage);
});
test('canonical group labels do not weaken exact score, URL, HTML, title, or detailed-reference protection',()=>{
  for(const token of ['[[score:kept]]','https://example.invalid/ref#page=7','<em>','《Original title》','[RW: Tristan-1-2]']){
    const r=headingRow();r.snapshot.values.de='Saite '+token;
    for(const field of ['ja','en']){
      const draft=headingBody(field,'[GM]\nG-Saite\n'+token),formatted=c.rowCompletionNotesFormatHeadings_(r,field,draft);
      assert(formatted.includes(token));assert.equal(c.rowCompletionValidateText_(r,field,formatted),formatted);
      assert.throws(()=>c.rowCompletionValidateText_(r,field,formatted.replace(token,'')),/トークン/);
      assert.throws(()=>c.rowCompletionValidateText_(r,field,formatted.replace(token,token+' '+token)),/トークン/);
      assert.throws(()=>c.rowCompletionValidateText_(r,field,formatted+'\n[RS: Invented]'),/トークン/);
    }
  }
});
test('English example pairs cannot cross source boundaries or leave incomplete/extra labels',()=>{
 for(const heading of ['【Musical translation examples】','【Examples in musical contexts】']){
  const prefix='【General meanings】\nA string.\n\n'+heading+'\n';
  const valid='[GM]\nGerman: One\nEnglish: Translation one.\n\nGerman: Two\nEnglish: Translation two.\n\n[RW: Oper]\nGerman: Three\nEnglish: Translation three.';
  assert.equal(c.rowCompletionValidateText_(headingRow(),'en',prefix+valid),prefix+valid);
  for(const invalid of ['[GM]\nGerman: Original one\n[RW: Oper]\nEnglish: Translation two.',
   '[GM]\nGerman: One\nRW: Oper\nEnglish: Two.',
   '[GM]\nGerman: One\nEnglish: One.\n[RW: Oper]\nEnglish: Two.',
   '[GM]\nGerman: One\nEnglish: One.\n[RW: Oper]\nGerman: Two',
   '[GM]\nGerman: One\nGerman: Two\nEnglish: Two.',
   '[GM]\nGerman: One\nEnglish: One.\nEnglish: Two.'])assert.throws(()=>c.rowCompletionValidateText_(headingRow(),'en',prefix+invalid),/German:|English:/);
 }
});
test('multiline quoted transcription labels are content, not layout commands',()=>{
 const r=row('Notes',{de:'term',ja:'既存の注記．'});
 for(const [open,close]of [['“','”'],['„','“'],['«','»'],['「','」'],['"','"'],["'","'"],['‘','’']]){
  const text='【Usage notes】\n'+open+'Source transcription:\nGerman: Original quoted wording\nEnglish: Quoted wording\n'+close;
  assert.equal(c.rowCompletionValidateText_(r,'en',text),text);
 }
 const text='【General meanings】\nA string.\n\n【Examples in musical contexts】\n[GM]\nGerman: “Quoted original”\nEnglish: “Quoted translation.”';
 assert.equal(c.rowCompletionValidateText_(headingRow(),'en',text),text);
});
test('Italian glosses containing only spaces or tabs are rejected',()=>{
 for(const blank of ['   ','\t',' \u3000 '])assert.throws(()=>c.maintenanceStyleValidate_('Italian:\nlato — '+blank+'\n\n【General meanings】\nSide.','en',opts({known:{english:'side',italian:'lato'}})),/Italian:/);
});
test('multiline originals and translations retain every line without a repeated label',()=>{
 const prefix='【General meanings】\nA string.\n\n【Examples in musical contexts】\n';
 const example='[GM]\nGerman: Original line one\nOriginal line two\nEnglish: Translation line one\nTranslation line two';
 assert.equal(c.rowCompletionValidateText_(headingRow(),'en',prefix+example),prefix+example);
 const after=prefix+example+'\n\n[RW: Oper]\nGerman: Second original\nEnglish: Second translation\nSecond translation continuation.\n\n【Usage notes】\nNecessary condition.';
 assert.equal(c.rowCompletionValidateText_(headingRow(),'en',after),after);
});
test('new example paragraphs need labels; same-paragraph ambiguity is accepted as continuation',()=>{
 const prefix='【General meanings】\nA string.\n\n【Examples in musical contexts】\n';
 const pair='[GM]\nGerman: Original one\nEnglish: Translation one.';
 for(const missing of ['\n\n[RW: Oper]\nOriginal two\nTranslation two.',
   '\n\nRW: Oper\nOriginal two\nTranslation two.',
   '\n\nOriginal two\nTranslation two.',
   '\n\n[RW: Oper]\n“Original two”\n“Translation two.”',
   '\n\n[RW: Oper]\nOriginal two\nEnglish: Translation two.']){
  assert.throws(()=>c.rowCompletionValidateText_(headingRow(),'en',prefix+pair+missing),/German:|English:/);
  const old=(prefix+pair+missing).replace('【Examples in musical contexts】','【Musical translation examples】');
  // An orphan English label was already invalid in the legacy format.
  if(!missing.includes('English:'))assert.equal(c.rowCompletionValidateText_(headingRow(),'en',old),old);
 }
 // The same bytes can be an English continuation or an unlabelled extra example.
 // Without a boundary there is no reliable syntactic distinction: preserve them as continuation.
 const ambiguous=prefix+pair+'\nOriginal two\nTranslation two.';
 assert.equal(c.rowCompletionValidateText_(headingRow(),'en',ambiguous),ambiguous);
 const valid=prefix+pair+'\n\n[RW: Oper]\nGerman: First original line\nSecond original line\nEnglish: Translation two.\n\n【Usage notes】\nA necessary playing condition.';
 assert.equal(c.rowCompletionValidateText_(headingRow(),'en',valid),valid);
});
test('quoted translation continuations remain literal within fully labelled new examples',()=>{
 const text="【General meanings】\nA string.\n\n【Examples in musical contexts】\n[GM]\nGerman: Original\nEnglish: 'Source transcription:\n\nGerman: Quoted wording\n【Usage notes】\nEnglish: Quoted wording\n'\n\n[RW: Oper]\nGerman: Second original\nEnglish: Second translation.";
 assert.equal(c.rowCompletionValidateText_(headingRow(),'en',text),text);
});
test('Notes use one external score label, preserve literal PDF URLs, and separate independent sources',()=>{
 const url='https://example.test/score_(print).pdf#page=17';
 const before='【一般的な意味】\n\n①意味．\n【参考資料】\n・[Duden：x](https://example.test/a)／[PONS：x](https://example.test/b)\n[参照譜：曲名]('+url+')（印刷 p. 15／pdf通算 p. 17．別版）';
 const formatted='【一般的な意味】\n① 意味．\n\n【参考資料】\n[Duden: x](https://example.test/a)\n[PONS: x](https://example.test/b)\n\n参照譜：[曲名：印刷 p. 15／pdf通算 p. 17]('+url+')（別版）';
 assert.equal(c.maintenanceNotesLayout_(before,'ja'),formatted);
 assert.equal(c.maintenanceNotesLayout_(formatted,'ja'),formatted);
 assert.equal(c.maintenanceNotesLayout_('（参照譜での確認位置：冒頭）\n\n[（参照譜：印刷 p. 15）]('+url+')','ja'),'（参照譜での確認位置：冒頭）\n参照譜：[印刷 p. 15]('+url+')');
 assert.equal(c.maintenanceNotesLayout_('[Reference score: Work]('+url+') (printed p. 15 / PDF p. 17; different edition).','en'),'Reference score: [Work: printed p. 15 / PDF p. 17]('+url+') (different edition).');
 const pair='[p. 1]('+url+'); [p. 2]('+url+')';
 assert.equal(c.maintenanceNotesLayout_('(Reference score: '+pair+').','en'),'Reference score: '+pair+'.');
 for (const line of ['[参照譜：X](https://example.test/unclosed','[参照譜：X](invalid)','[[score:foo]]','（参照譜：書誌だけ）'])assert.equal(c.maintenanceNotesLayout_(line,'ja'),line);
});
test('Notes keep quoted examples and fenced text intact and order only the main source tags',()=>{
 const text='【Examples in musical contexts】\n[GM]\nGerman: “test\n\n【Usage notes】\nquote”\nEnglish: Original.\n[RW: Oper]\nGerman: next\nEnglish: More.';
 assert.equal(c.maintenanceNotesLayout_(text,'en'),text.replace('\n[RW:', '\n\n[RW:'));
 const fenced='~~~\n【一般的な意味】\n\n①文字\n~~~';
 assert.equal(c.maintenanceNotesLayout_(fenced,'ja'),fenced);
 assert.equal(c.maintenanceNotesTags_('[RS: Oper],  [B: 5], [GM], [RW: Oper], [GM]'),'[GM], [B: 5], [RW: Oper], [RS: Oper]');
 assert.equal(c.maintenanceNotesTags_('資料 [GM]'),'資料 [GM]');
});
console.log('Maintenance current style: '+passed+' scenarios passed; tab-specific prompts/validators, real adopted ja/en examples, Notes shared formatting, optional equivalents, catalogue exceptions, protected quotations and contextual short translations. No API or Sheet writes.');
