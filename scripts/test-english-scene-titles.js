'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { sceneKey, translateSceneTitle, createSceneTitles } = require('./english-scene-titles');
const section = (Oper, Aufzug, Szene, title) => ({ Oper, Aufzug, Szene, '日本語': title });
const fixtures = [
    [section('ariadne', '', 'Vorspiel', 'プロローグ'), 'Prologue'],
    [section('ariadne', 'Oper', '', 'オペラ'), 'Opera'],
    [section('helena', 'einleitung', '', '導入部'), 'Introduction'],
    [section('helena', 1, 'finale', '第1幕フィナーレ'), 'Act 1 Finale'],
    [section('guntram', 3, 'vorspiel', '第3幕前奏曲'), 'Act 3 Prelude'],
    [section('schweigsame', 1, 4, '第1幕最終場'), 'Act 1, Final Scene'],
    [section('schweigsame', 3, 'einleitung', '第3幕導入部'), 'Act 3 Introduction'],
    [section('cap', '', 'einleitung', '導入部'), 'Introduction'],
    [section('feuersnot', '', '', '全1幕'), 'Entire work'],
    [section('daphne', 1, '', '全1幕'), 'Entire work'],
    [section('salome', '', 3, '第3場'), 'Scene 3'],
    [section('rosenkavalier', 1, '', '第1幕'), 'Act 1'],
    [section('schatten', 2, 3, '第2幕第3場'), 'Act 2, Scene 3'],
    [section('holländer', 'Anhang', '', '補遺'), 'Appendix'],
    [section('tann_dresden', 'I zu Seite 28', '', 'Paris version への p.28 からの接続部分'), 'Transition to the Paris version from p. 28'],
    [section('tann_paris', '', 'vorspiel', '第1幕前奏曲'), 'Act 1 Prelude'],
    [section('götter', '', 'vorspiel', '前奏曲'), 'Prelude'],
    [section('parsifal', 'vorspiel', '', '前奏曲'), 'Prelude']
];
const input = fixtures.map(([row]) => row), before = JSON.stringify(input), warnings = [];
const resolve = createSceneTitles(input, 'RS', warnings);
for (const [row, expected] of fixtures) {
    assert.equal(translateSceneTitle(row['日本語']), expected);
    assert.equal(resolve(row), expected);
}
assert.equal(resolve(section(' ARIADNE ', null, 'vorspiel')), 'Prologue');
assert.equal(JSON.stringify(input), before, 'Metadata must not be mutated');
assert.deepEqual(warnings, []);
assert.equal(resolve(section('unknown', 'Anhang', '')), 'Section title unavailable');
assert.equal(resolve(section('unknown', 'Anhang', '')), 'Section title unavailable');
assert.equal(warnings.length, 1, 'Report an unknown key only once');
assert.equal(resolve(section('numeric', 0, 2)), 'Act 0, Scene 2');
const rwWarnings = [], rw = createSceneTitles([], 'RW', rwWarnings);
assert.equal(rw(section('tristan', 2, 'Einleitung')), 'Act 2 Introduction');
assert.equal(rwWarnings.length, 1);
const unknownWarnings = [], unknown = createSceneTitles([section('new', 1, 2, '未確認')], 'RW', unknownWarnings);
assert.equal(unknown(section('new', 1, 2)), 'Section title unavailable');
assert.equal(unknownWarnings.length, 1);
assert.throws(() => createSceneTitles([section('new', 1, '', '第1幕'), section('NEW', '1', '', '補遺')], 'RW'), /conflicting/);

// Every committed Japanese scene label must have an explicit translation. Verify all
// current visible search rows resolve, except the known RW orphan, without editing data.
const base = path.resolve(__dirname, '../mahler-search-app/data');
for (const [corpus, name] of [['RS', 'richard_strauss'], ['RW', 'richard_wagner']]) {
    const read = file => JSON.parse(fs.readFileSync(path.join(base, file + '.json'), 'utf8'));
    const metadata = read(corpus.toLowerCase() + '_scenes');
    const notices = [], lookup = createSceneTitles(metadata, corpus, notices);
    const keys = new Set(metadata.map(sceneKey));
    for (const row of metadata) assert.notEqual(translateSceneTitle(row['日本語']), null, JSON.stringify(row));
    assert.deepEqual(notices, []);
    for (const row of read(name).filter(row => String(row.page ?? '').trim() !== '')) {
        const expected = lookup(row);
        assert.notEqual(expected, 'Section title unavailable', sceneKey(row));
        if (!keys.has(sceneKey(row))) assert.equal(corpus + ':' + sceneKey(row), 'RW:["tristan","2","einleitung"]');
    }
    assert(notices.length <= (corpus === 'RW' ? 1 : 0));
}
console.log('English scene titles: special sections, source preservation, fallback warnings and full Japanese metadata coverage passed.');

// Exercise the real English build using same-snapshot metadata, not a second local read.
const { buildEnglishSite } = require('./english-site');
const root = path.resolve(__dirname, '..'), prefix = 'mahler-search-app/data/';
const rsMetadata = fixtures.slice(0, 4).map(([row]) => row);
const rwMetadata = [section('parsifal', 'vorspiel', '', '前奏曲')];
const inputRow = (metadata, page) => ({ ...metadata, page, de: 'langsam', ja: 'PRIVATE_JA', en: 'Slowly', whom: 'PRIVATE_TARGET', whom_en: 'Orchestra', ja_old: 'PRIVATE_OLD', 準備状態: '保留' });
const source = { schema: 1, termMappings: [], tabs: {
    GM: [{ de: 'langsam', ja: 'PRIVATE_JA', en: 'Slowly', data: 'M-1-1-10-v1&' }],
    Notes: [{ de: 'langsam', ja: 'PRIVATE_JA', en: 'Slowly', source: 'GM' }],
    RS: [...rsMetadata.map((row, i) => inputRow(row, i)), inputRow(rsMetadata[0], ' ')],
    RW: [inputRow(rwMetadata[0], 2), inputRow(section('tristan', 2, 'Einleitung'), 213)]
} };
const baseFiles = Object.fromEntries(Object.entries({
    mahler: [], richard_strauss: [{ Oper: 'ariadne', '楽譜情報': 'Adolph Fürstner' }],
    richard_wagner: [], dic_terms_index: {}, abbr_list: [], rs_scenes: rsMetadata, rw_scenes: rwMetadata
}).map(([name, value]) => [prefix + name + '.json', value]));
const inputBefore = JSON.stringify({ source, baseFiles });
const built = buildEnglishSite(root, source, { baseFiles });
const rs = built.files[prefix + 'richard_strauss.json'], rwRows = built.files[prefix + 'richard_wagner.json'];
assert.deepEqual(rs.map(row => row['場面タイトル']), ['Prologue', 'Opera', 'Introduction', 'Act 1 Finale']);
assert.deepEqual(rwRows.map(row => row['場面タイトル']), ['Prelude', 'Act 2 Introduction']);
assert.deepEqual(built.files[prefix + 'rs_scenes.json'].map(row => row['日本語']), rs.map(row => row['場面タイトル']));
assert.equal(built.files[prefix + 'rw_scenes.json'][0]['日本語'], 'Prelude');
assert.equal(built.stats.RS.blankPageRows, 1);
assert.equal(rs[0].page, 0);
assert.equal(rs[0]['楽譜情報'], 'Adolph Fürstner');
assert.equal(rs[0].de, 'langsam');
assert.equal(rs[0].en, 'Slowly');
assert.equal(rs[0].whom_en, 'Orchestra');
assert.equal(built.warnings.length, 1);
assert(!JSON.stringify(built.files).includes('PRIVATE_'));
assert.equal(JSON.stringify({ source, baseFiles }), inputBefore);
for (const [corpus, rows] of [['rs', rs], ['rw', rwRows]]) {
    const shards = Object.entries(built.files).filter(([name]) => name.startsWith(prefix + 'dictionary-examples/' + corpus + '-'));
    const examples = shards.flatMap(([, value]) => value);
    assert.equal(examples.length, rows.length);
    for (const { __exampleOrder, ...row } of examples) assert.equal(JSON.stringify(row), JSON.stringify(rows[__exampleOrder]));
}
const alternative = JSON.parse(JSON.stringify(baseFiles));
alternative[prefix + 'rs_scenes.json'][0]['日本語'] = '前奏曲';
const second = buildEnglishSite(root, source, { baseFiles: alternative });
assert.equal(second.files[prefix + 'richard_strauss.json'][0]['場面タイトル'], 'Prelude');
const stripDisplay = row => { const { '場面タイトル': unused, ...rest } = row; return rest; };
assert.deepEqual(second.files[prefix + 'richard_strauss.json'].map(stripDisplay), rs.map(stripDisplay));
for (const name of ['mahler.json', 'dic_notes.json', 'dic_terms_index.json', 'whom_list.json', 'richard_wagner.json']) {
    assert.equal(JSON.stringify(second.files[prefix + name]), JSON.stringify(built.files[prefix + name]), name);
}
console.log('English scene build: same-snapshot metadata, full rows, scene options, example shards and protected fields passed.');
