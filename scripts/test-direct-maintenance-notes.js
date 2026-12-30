'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
function richBuilder(){let text='';return {setText(v){text=v;return this;},setTextStyle(){return this;},setLinkUrl(){return this;},build(){return {getText:()=>text};}};}
function styleBuilder(){return {setFontFamily(){return this;},setFontSize(){return this;},setItalic(){return this;},build(){return {};}};}
function fixture() {
  const rows = [['source','en','de','ja'], ['[GM]','old EN','alt','旧本文']];
  let calls = 0, writes = 0, released = 0, fail = false;
  const sheet = {
    getDataRange: () => ({getValues: () => rows}), getLastRow: () => rows.length,
    getLastColumn: () => 4, getMaxRows: () => 100,
    getRange: (r,c,n,w) => ({canEdit:()=>true,isPartOfMerge:()=>false,
      setRichTextValues: values => {writes++;rows[r-1]=values[0].map(v=>v.getText());}})
  };
  const context = {JSON,Array,Object,String,Set,Error,
    directMaintenanceTerm_: t => {if(typeof t!=='string'||!t.trim())throw Error('term');return t.trim();},
    normalizeObservedTerm: t=>String(t).toLowerCase(),
    rowCompletionBook_:()=>({getSheetByName:()=>sheet}),
    maintenanceNotesSource_: (book,term)=>({de:term,source:'[GM]',proof:[]}),
    namedSheetColumns_:()=>({positions:[2,3,1,0]}),
    PropertiesService:{getScriptProperties:()=>({getProperty:()=> 'configured'})},
    rowCompletionNotes_:()=>({}), rowCompletionRequest_:()=>({}),
    rowCompletionNewNotes_:()=>false, rowCompletionNotesFormatHeadings_:(r,f,t)=>t,
    rowCompletionValidateText_:()=>{}, maintenanceNotesLinkAdvisory_:()=>({status:'ready',candidates:[]}),
    LockService:{getScriptLock:()=>({tryLock:()=>true,releaseLock:()=>released++})},
    SpreadsheetApp:{flush:()=>{},newRichTextValue:richBuilder,newTextStyle:styleBuilder},
    UrlFetchApp:{fetch:()=>{calls++;if(fail)throw Error('offline');return {
      getResponseCode:()=>200,getContentText:()=>JSON.stringify({status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify({ja:'新しい本文',en:'New text'})}]}]})};}}
  };
  vm.createContext(context);
  for(const file of ['maintenance_text_style.js','notes_registration.js','notes_example_provenance.js','direct_maintenance_notes.js']) vm.runInContext(fs.readFileSync(path.join(root,'src',file),'utf8'),context);
  return {context,rows,get calls(){return calls;},get writes(){return writes;},get released(){return released;},set fail(v){fail=v;}};
}
let f=fixture();
let draft=f.context.directMaintenanceDraft('neu');
assert.equal(draft.ja,'新しい本文');assert.equal(draft.en,'New text');assert.equal(draft.linkAdvisory.status,'ready');
assert.equal(f.calls,1);assert.equal(f.writes,0);
let saved=f.context.directMaintenanceNotesSave('neu',{ja:draft.ja,en:'Edited text'});
assert.equal(saved.status,'saved');assert.equal(saved.row,3);assert.equal(f.rows[2][1],'Edited text');assert.equal(f.writes,1);
saved=f.context.directMaintenanceNotesSave('neu',{ja:'overwrite',en:'overwrite'});
assert.equal(saved.status,'existing');assert.equal(f.writes,1);assert.equal(f.rows[2][1],'Edited text');
assert.throws(()=>f.context.directMaintenanceDraft('alt'),/登録済み/);assert.equal(f.calls,1);
assert.throws(()=>f.context.directMaintenanceNotesSave('other',{ja:'=IMPORTXML(1)',en:'valid'}));assert.equal(f.writes,1);
assert.throws(()=>f.context.directMaintenanceNotesSave('other',{ja:'',en:'valid'}));
f=fixture();f.fail=true;assert.throws(()=>f.context.directMaintenanceDraft('neu'),/Notesは変更していません/);
f.fail=false;assert.equal(f.context.directMaintenanceDraft('neu').en,'New text');assert.equal(f.calls,2);assert.equal(f.writes,0);
console.log('direct Notes: draft, editable save, duplicate retry, failure retry and validation passed');

// Full save-path integration: provenance is generated without an API call and retried idempotently.
f=fixture();{
 const sheet=f.context.rowCompletionBook_().getSheetByName('Notes');
 const metadata={getDataRange:()=>({getValues:()=>[['Oper','Composer','Opera_Title','Work_Number'],['liebes','Richard Wagner','恋愛禁制 (Das Liebesverbot)','WWV 38']]})};
 const corpus={getLastRow:()=>2};
 f.context.rowCompletionBook_=()=>({getSheetByName:n=>n==='Notes'?sheet:n==='楽譜情報'?metadata:n==='RW'?corpus:null});
 f.context.namedSheetRead_=()=>({values:[['Sie eilen ab.','急いで退場する．','They hurry off.','liebes']]});
 const fields={ja:'[RW: Oper]\nSie eilen ab.\n急いで退場する．',en:'[RW: Oper]\nGerman: Sie eilen ab.\nEnglish: They hurry off.'};
 f.context.directMaintenanceNotesSave('neu',fields);
 assert.ok(f.rows[2][3].endsWith('《Das Liebesverbot》 WWV 38'));assert.ok(f.rows[2][1].endsWith('Das Liebesverbot, WWV 38'));
 assert.equal(f.calls,0);assert.equal(f.rows[2][0],'[GM]');assert.equal(f.writes,1);
 f.context.directMaintenanceNotesSave('neu',fields);assert.equal(f.writes,1);
}

// A legacy translation must be flagged at its source, never silently rewritten in a draft.
f=fixture();{
 const example={id:'GM:366',tab:'GM',de:"Einsatz bis zu 'Langsam'",ja:"入りから 'Langsam' まで均一なppで",en:"Entry until 'Langsam'."};
 f.context.rowCompletionNotes_=()=>({domain:{usage_examples:[example]}});
 const ja='【一般的な意味】\n①投入．\n【補足】\n[GM] の用例では入りを指す．';
 const en='【General meanings】\n① Deployment.\n【Usage notes】\nIn the [GM] example, the part enters.';
 f.context.UrlFetchApp.fetch=()=>({getResponseCode:()=>200,getContentText:()=>JSON.stringify({status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify({ja,en})}]}]})});
 const draft=f.context.directMaintenanceDraft('Einsatz');
 assert.equal(f.writes,0);
 assert.match(draft.warnings.join('\n'),/GM 366行（ja・en）/);
 assert.ok(draft.ja.includes('[GM]\n'+example.de+'\n'+example.ja));
 assert.ok(draft.en.includes('German: '+example.de+'\nEnglish: '+example.en));
 assert.ok(draft.ja.includes('① 投入．\n\n【音楽用語としての訳例】'));
 assert.ok(draft.ja.endsWith('GM の用例では入りを指す．'));
 assert.ok(draft.en.endsWith('In Mahler’s example, the part enters.'));
 f.context.directMaintenanceNotesSave('Einsatz',{ja:draft.ja.replace('GM の用例','[GM] の用例'),en:draft.en.replace('Mahler’s','the [GM]')});
 assert.equal(f.rows[2][3],draft.ja);
 assert.equal(f.rows[2][1],draft.en);
}

// Reproduce the Teller draft without ever touching the live Notes sheet.
f=fixture();{
 const sheet=f.context.rowCompletionBook_().getSheetByName('Notes');
 const corpus={getLastRow:()=>3};
 const rows=[
   ['Teller','シンバルを打ち合わせて','With clash cymbals.','M-7-1-495-bec'],
   ['mit Tellern (klingen lassen)','シンバルを打ち合わせて（響かせたままにする）','With clash cymbals (let them ring).','M-5-3-791-bec']
 ];
 f.context.rowCompletionBook_=()=>({getSheetByName:n=>n==='Notes'?sheet:n==='GM'?corpus:null});
 f.context.namedSheetRead_=()=>({values:rows});
 f.context.rowCompletionNotes_=()=>({domain:{usage_examples:rows.map(([de,ja,en,location])=>({tab:'GM',de,ja,en,location}))}});
 const ja='【一般的な意味】\n皿，平皿．\n【音楽用語としての訳例】\n[GM]\nTeller\n誤った訳\nM-7-1-495-bec\n【補足】\nこの用例では打ち合わせシンバルを指す．\n【参考資料】\nhttps://example.test/invented.pdf#page=55';
 const en='【General meanings】\nA plate or dish.\n【Usage notes】\nIn these directions, the word refers to clash cymbals.';
 f.context.UrlFetchApp.fetch=()=>({getResponseCode:()=>200,getContentText:()=>JSON.stringify({status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify({ja,en})}]}]})});
 const draft=f.context.directMaintenanceDraft('Teller');
 assert.match(draft.ja,/Teller\nシンバルを打ち合わせて\n《SYMPHONIE VII \(Revidierte Fassung\)》/);
 assert.match(draft.en,/German: mit Tellern \(klingen lassen\)\nEnglish: With clash cymbals \(let them ring\)\.\nSYMPHONIE V \(Revidierte Fassung\)/);
 assert.ok(draft.en.indexOf('【Examples in musical contexts】')<draft.en.indexOf('【Usage notes】'));
 assert.doesNotMatch(draft.ja,/M-[57]-|誤った訳|example\.test|【参考資料】/);
 assert.equal(draft.warnings.length,0);
 assert.equal(f.writes,0);
 const manual=draft.ja+'\n【参考資料】\nhttps://imslp.eu/files/verified.pdf#page=4';
 f.context.directMaintenanceNotesSave('Teller',{ja:manual,en:draft.en});
 assert.equal(f.rows[2][3],manual.replace('\n【参考資料】','\n\n【参考資料】'));
 assert.equal(f.writes,1);
}
