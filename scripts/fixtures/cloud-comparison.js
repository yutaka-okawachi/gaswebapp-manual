'use strict';
// Invoked only inside an empty disposable copy, never against a checkout.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { root, sha256, normalizeText, gasSourceFingerprint } = require('../sync/core');
assert(process.permission && root === process.cwd() && path.basename(root).startsWith('gmt-compare-'));
for (const name of ['.git', '.env', '.sync-state', '.clasp.json', 'en', 'mahler-search-app/data',
    'mahler-search-app/dic.html', 'mahler-search-app/release.json']) assert(!fs.existsSync(name));

const bilingual = require('../sync/bilingual');
const artifacts = require('../sync/artifacts');
const { build } = require('../build-site');
const pages = require('../verify-pages-artifact');
const requestId = 'cloud-synthetic-1';
// Fix the simulated acquisition clock, including the English readAt field.
const date = '2026-12-30';
class CaptureDate extends Date {
    constructor(...args) { super(...(args.length ? args : [date + 'T00:00:00Z'])); }
}
const dictionary = 'mahler-search-app/dic.html';
const hidden = 'DO_NOT_PUBLISH_CLOUD_FIXTURE';
const header = ['Oper','Aufzug','Szene','page','whom','de','de_normalized','ja','en','whom_en','ja_old'];
const tables = {
    GM: [['de','de_normalized','ja','en','data','ja_old'],
        ['langsam','langsam','ゆっくり','Slowly','M-1-1-10-v1&',hidden],
        ['kräftig','kräftig','力強く','Strongly','M-1-1-11-v1&',hidden]],
    RW: [header, ['work',1,1,0,'歌手','langsam','langsam','ゆっくり','Slowly','Singer',hidden]],
    RS: [header, ['work',1,1,210,'','kräftig','kräftig','力強く','Strongly','',hidden]],
    Notes: [['de','ja','en','source','ja_old'],
        ['langsam','ゆっくり','Slowly','[GM], [RW]',hidden],
        ['kräftig','力強く','Strongly','[GM], [RS]',hidden]],
    '語形対応': [['見出し','関連語形','語形区分','用語検索','実例検索','補足'],
        ['langsam','langsamer','比較級','対象','対象','']],
    '略記一覧': [['','',''],['','N.B.','Note']],
    'RW幕構成': [['Oper','Aufzug','Szene','日本語'],['work',1,1,'第1幕']],
    'RS幕構成': [['Oper','Aufzug','Szene','日本語'],['work',1,1,'第1幕']],
    '楽譜情報': [['Oper','Publisher'],['work','Test']],
    synopsis: [['work','ja','en'], ['hollaender','https://drive.google.com/file/d/fixture_ja/view',
        'https://drive.google.com/file/d/fixture_en/view']]
};

function capture() {
    const reads = new Set();
    const spreadsheet = {
        getSheetByName(name) {
            assert(Object.hasOwn(tables, name));
            return { getDataRange: () => ({ getValues() {
                assert(!reads.has(name));
                reads.add(name);
                return structuredClone(tables[name]);
            } }) };
        }
    };
    const gas = vm.createContext({
        Date: CaptureDate,
        SPREADSHEET_ID: 'fixture', Logger: { log() {} },
        SpreadsheetApp: { openById(id) { assert.equal(id, 'fixture'); return spreadsheet; } },
        CacheService: { getScriptCache: () => ({ removeAll() {} }) },
        LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) }
    });
    for (const file of ['sync_build','notes_registration','dictionary_notation','dictionary_example_shards',
        'generate_dic_html','export_json']) {
        vm.runInContext(fs.readFileSync('src/' + file + '.js', 'utf8'), gas, { filename: file });
    }
    const snapshot = JSON.parse(JSON.stringify(gas.exportAllDataToJson({ requestId, includeEnglish: true })));
    assert.equal(reads.size, Object.keys(tables).length);
    assert.equal(snapshot.sourceHash, gasSourceFingerprint());
    assert(!JSON.stringify(snapshot).includes(hidden));
    return snapshot;
}

function inventory(directory) {
    const entries = [];
    function walk(prefix) {
        for (const item of fs.readdirSync(path.join(directory, prefix), { withFileTypes: true })) {
            const file = prefix + item.name;
            if (item.isDirectory()) walk(file + '/');
            else {
                assert(item.isFile());
                const bytes = fs.readFileSync(path.join(directory, file));
                assert(!bytes.includes(hidden));
                const hash = sha256(file.endsWith('.png') ? bytes : normalizeText(bytes.toString('utf8')));
                entries.push([file, hash]);
            }
        }
    }
    walk('');
    entries.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
    return entries;
}

function generate() {
    const ticket = bilingual.publicationTicket();
    assert(ticket.enabled);
    build();
    const snapshot = capture();
    const inputHash = sha256(JSON.stringify(snapshot));
    assert.equal(snapshot.englishSource.readAt, date + 'T00:00:00.000Z');
    assert.throws(() => artifacts.validateSnapshot(snapshot, 'other-request'));
    assert.throws(() => bilingual.validateEnglishSource({ ...snapshot, sourceHash: '0'.repeat(64) }));
    const gm = 'mahler-search-app/data/mahler.json';
    assert.throws(() => artifacts.validateSnapshot(snapshot, requestId, { [gm]: Array(3).fill(null) }));
    const incomplete = structuredClone(snapshot);
    delete incomplete.files[artifacts.expectedPaths.find(file => file.includes('/dictionary-examples/'))];
    assert.throws(() => artifacts.validateSnapshot(incomplete, requestId));
    const prepared = bilingual.prepare(snapshot, requestId);
    const { [dictionary]: dictionaryHtml, ...data } = prepared.japanese;
    assert(!JSON.stringify(data).includes('fixture_en'));
    assert(prepared.english['en/mahler-search-app/js/score_metadata.js'].includes('fixture_en'));
    assert(bilingual.stage(prepared).publishedEnglish);
    artifacts.installSnapshot(data);
    // build-site enumerates existing templates. Seed the dictionary with the synthetic export only.
    fs.writeFileSync(dictionary, dictionaryHtml, { flag: 'wx' });
    build({ includeDictionary: true, bilingualSource: snapshot.englishSource, dictionaryHtml });
    artifacts.updateSitemap([...Object.keys(prepared.japanese), ...Object.keys(prepared.english)], date);
    const manifest = artifacts.releaseManifest();
    bilingual.assertPolicyUnchanged(ticket);

    // Feed precisely the validated release tree to the existing Pages packager, without Jekyll or upload.
    const files = [...Object.keys(manifest.hashes), pages.releasePath, ...pages.legacyAssets];
    const stage = path.join(root, '_site');
    for (const file of files) {
        const target = path.join(stage, file);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.copyFileSync(file, target, fs.constants.COPYFILE_EXCL);
    }
    const expected = pages.packagePages(stage);
    const output = inventory(stage);
    assert.equal(output.length, expected);
    const count = re => output.filter(([file]) => re.test(file)).length;
    const shards = count(/\/dictionary-examples\/.*\.json$/);
    assert.equal(shards, artifacts.expectedPaths.filter(f => f.includes('/dictionary-examples/')).length * 2);
    assert.equal(count(/\/terms\/.*\.html$/), manifest.terms.count);
    assert.equal(count(/\/terms\/details-.*\.json$/), manifest.terms.detailCount);
    const privateFiles = inventory(path.join(root, '.sync-state'));
    return {
        inputHash, gasHash: snapshot.sourceHash, policyHash: ticket.hash, releaseId: manifest.releaseId,
        publicHash: sha256(JSON.stringify(output)), stagingHash: sha256(JSON.stringify(privateFiles)),
        counts: { public: output.length, staging: privateFiles.length, japaneseExport: Object.keys(prepared.japanese).length,
            english: Object.keys(prepared.english).length, shards, images: count(/\.png$/),
            termPages: manifest.terms.count, details: manifest.terms.detailCount }
    };
}

process.stdout.write(JSON.stringify(generate()));
