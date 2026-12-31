'use strict';
// A separate, synthetic-only entry point. Never call the publishing CLI here.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { root, normalizeText, gasSourceFingerprint, git } = require('../sync/core');

const fixture = 'scripts/cloud/rehearsal.js';
const generators = new Set([
    'cloud/dataonly.js', 'cloud/generate.js', 'sync/git.js', 'build-site.js', 'english-site.js', 'english-scene-titles.js',
    'english-locale.js', 'english-phrases.json', 'english-approved-citations.json',
    'english-publication.json', 'gm-original-validation.js', 'notes-score-build.js',
    'notes-score-rights.json', 'prepare-notes-score-views.js', 'site-languages.js',
    'site-seo.js', 'site-legal.js', 'synopsis-links.js', 'term-pages.js', 'verify-pages-artifact.js',
    'sync/core.js', 'sync/artifacts.js', 'sync/bilingual.js'
].map(name => 'scripts/' + name));
const assets = new Set([
    'index.html', 'license.html', 'privacy.html', 'sitemap.xml', 'robots.txt',
    ...require('../verify-pages-artifact').legacyAssets
]);

function isInput(file) {
    // No environment, credentials, previous exports, release, or English mirror.
    return assets.has(file) || file === fixture || file === '.gitignore' ||
        /^(frontend|src)\/[\w.-]+\.(?:js|json|html)$/.test(file) ||
        generators.has(file) ||
        /^mahler-search-app\/(?!dic\.html$)[\w-]+\.html$/.test(file) ||
        /^mahler-search-app\/(?:js|css)\/[\w.-]+\.(?:js|css)$/.test(file) ||
        /^mahler-search-app\/images\/score-pages\/[\w-]+\/[\w.-]+\.png$/.test(file);
}

const vm = require('node:vm');
const bilingual = require('../sync/bilingual');
const artifacts = require('../sync/artifacts');
const { build } = require('../build-site');
const requestId = '12345678-1111-2222-3333-abcdef000000';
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

function exercise() {
    assert(root === process.cwd() && path.basename(root).startsWith('gmt-rehearsal-'));
    for (const key of ['.git','.env','.sync-state','en',dictionary,'mahler-search-app/data']) assert(!fs.existsSync(key));
    build();
    const snapshot = capture();
    const prepared = bilingual.prepare(snapshot, requestId);
    const { [dictionary]: html, ...data } = prepared.japanese;
    bilingual.stage(prepared);
    artifacts.installSnapshot(data);
    fs.writeFileSync(dictionary, html, { flag: 'wx' });
    build({ includeDictionary: true, bilingualSource: snapshot.englishSource, dictionaryHtml: html });
    artifacts.updateSitemap([...Object.keys(prepared.japanese), ...Object.keys(prepared.english)], date);
    artifacts.releaseManifest();
    git('init', '--quiet');
    assert.equal(git('remote'), '');
    function baseline() {
        git('add', '--', '.');
        git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Synthetic baseline');
    }
    baseline();
    const { generate } = require('./generate');
    const original = generate(snapshot, requestId, Date.parse(date));
    assert.equal(git('status','--porcelain'), '');
    tables.Notes[1][2] = 'In a slow tempo';
    const next = capture();
    const updated = generate(next, requestId, Date.parse(date));
    assert.notEqual(original.releaseId, updated.releaseId);
    const files = git('diff', '--cached', '--name-only').split('\n');
    assert(files.includes('en/mahler-search-app/data/dic_notes.json'));
    assert(files.includes('mahler-search-app/release.json'));
    assert(!files.some(p => p.startsWith('.sync-state/') || p.startsWith('src/')));
    for (const file of files) assert(!fs.readFileSync(file).includes(hidden));
    baseline();
    assert.equal(generate(next, requestId, Date.parse(date)).releaseId, updated.releaseId);
    assert.equal(git('status','--porcelain'), '');
    console.log('Synthetic bilingual build: unchanged, changed, unchanged. Modified paths: ' + files.length);

    tables.synopsis[1][1] = tables.synopsis[1][1].replace('/view', '_revised/view');
    const synopsis = capture();
    const revised = generate(synopsis, requestId, Date.parse(date));
    const pages = ['richard_wagner', 'richard_strauss'].map(name => 'mahler-search-app/' + name + '.html');
    const metadata = 'mahler-search-app/js/score_metadata.js';
    const diff = git('diff', '--cached', '--name-only').split('\n');
    assert(diff.includes(metadata));
    for (const page of pages) {
        assert(diff.includes(page));
        assert(fs.readFileSync(page, 'utf8').includes('score_metadata.js?v=' + revised.hashes[metadata].slice(0, 12)));
    }
    baseline();
    assert.equal(generate(synopsis, requestId, Date.parse(date)).releaseId, revised.releaseId);
    assert.equal(git('status','--porcelain'), '');

    // A second legitimate PDF edit must not carry unrelated HTML along with it.
    tables.synopsis[1][1] = tables.synopsis[1][1].replace('_revised/view', '_another/view');
    fs.appendFileSync(pages[0], '\n<!-- unrelated fixture change -->\n');
    assert.throws(() => generate(capture(), requestId, Date.parse(date)), /cloud check failed/);
    assert.equal(git('diff', '--cached', '--name-only'), '');
    console.log('Synopsis metadata refreshed, repeat unchanged, unrelated edit rejected.');
}

function run() {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gmt-rehearsal-')));
    try {
        const files = new Set([...git('ls-files', '-z').split('\0').filter(isInput), ...generators, fixture]);
        for (const file of files) {
            const dest = path.join(dir, file);
            assert(dest.startsWith(dir + path.sep) && fs.lstatSync(file).isFile());
            fs.mkdirSync(path.dirname(dest), { recursive: true });
            const bytes = fs.readFileSync(file);
            fs.writeFileSync(dest, file.endsWith('.png') ? bytes : normalizeText(bytes.toString()), { flag: 'wx' });
        }
        const env = { PATH: process.env.PATH, HOME: dir, GIT_CONFIG_NOSYSTEM: '1', TZ: 'UTC',
            TEMP: dir, TMP: dir, TMPDIR: dir, LANG: 'C.UTF-8', SYNTHETIC_BUILD: '1' };
        if (process.platform === 'win32') env.SystemRoot = process.env.SystemRoot;
        const child = spawnSync(process.execPath, [fixture], { env, cwd: dir, encoding: 'utf8', windowsHide: true });
        assert.equal(child.status, 0, child.stderr?.slice(0, 1000));
        process.stdout.write(child.stdout);
    } finally {
        assert(path.dirname(dir) === fs.realpathSync(os.tmpdir()) && path.basename(dir).startsWith('gmt-rehearsal-'));
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    }
}
if (process.env.SYNTHETIC_BUILD === '1') exercise();
else run();
