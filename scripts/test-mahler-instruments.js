'use strict';
// Run before English staging too: the English page uses this same localized template.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { localizeHtml } = require('./english-locale');
const read = file => fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8').replace(/\r\n/g, '\n');
const base = 'mahler-search-app/';
const template = read(base + 'mahler.html');
const groups = ['woodwinds', 'brass', 'strings', 'percussions', 'vocal'];
const instruments = {
    obd: ['woodwinds', 'Oboe d’amore'], cfg: ['woodwinds', 'Kontrafagott'],
    tbr: ['percussions', 'Tambourin'], ksop: ['vocal', 'Knabe(Sopran)'], sop3: ['vocal', 'Sopran3']
};

async function check(language) {
    const en = language === 'en';
    const page = en ? localizeHtml(template) : template;
    const rows = JSON.parse(read((en ? 'en/' : '') + base + 'data/mahler.json'));
    const window = { __SITE_LANGUAGE__: language, appData: { mahler: rows } };
    const context = vm.createContext({
        window, console: { log() {}, error: console.error },
        linkTermsInTranslation: s => s, formatGmTranslation: s => s, escapeHtml: s => s
    });
    vm.runInContext(read('frontend/search.js'), context);
    const fallback = window.searchMahlerDataLocal;
    const start = page.indexOf('window.searchMahlerDataLocal = async function');
    const end = page.indexOf('\n    };', start);
    assert(start >= 0 && end > start);
    vm.runInContext('const aMapping = window.aMapping, aReverseMap = window.aReverseMap;\n' +
        page.slice(start, end + 7), context);

    const seen = new Map();
    for (const group of ['conductor', ...groups]) {
        const part = page.split('<fieldset id="' + group + '">')[1].split('</fieldset>')[0];
        for (const [, code, name] of part.matchAll(/<input\b[^>]*value="([^"]+)"[^>]*>([^<]*)<\/label>/g)) {
            if (code === 'ALL') continue;
            assert(!seen.has(code), 'Duplicate instrument: ' + code);
            seen.set(code, group);
            assert.equal(name.replace(/\s+/g, ' ').trim(), window.dMapping[code], language + ': ' + code);
        }
    }
    assert.deepEqual([...seen.keys()].sort(), Object.keys(window.dMapping).filter(k => k !== 'all').sort());
    for (const group of groups) {
        const accepts = context.createMahlerInstrumentMatcher(['ALL_' + group.toUpperCase()], false);
        for (const [code, family] of seen) assert.equal(accepts(code), family === group, group + ': ' + code);
    }

    const locations = rows.flatMap(row => row.data.split('&').filter(Boolean).map(segment => {
        const codes = segment.split('-')[4].split(',').map(c => c.trim().toLowerCase());
        for (const code of codes) assert(Object.hasOwn(window.dMapping, code), 'Unregistered GM code: ' + segment);
        return codes;
    }));
    const search = (choices, all = false) => window.searchMahlerDataLocal(['ALL'], choices, all);
    const count = results => results.reduce((n, item) => n + item.locs.length, 0);
    assert.equal(count(await search(['ALL_GLOBAL'], true)), locations.length);
    for (const [code, [family, name]] of Object.entries(instruments)) {
        assert.equal(seen.get(code), family);
        const matches = await search([code]);
        assert.equal(count(matches), locations.filter(codes => codes.includes(code)).length);
        assert.equal(window.dMapping[code], name);
        assert(matches.every(row => row.locs.every(text => text.includes(name))), name);
    }

    window.appData.mahler = [{ de: 'Sample', ja: 'Sample', data: 'M-f-f4-17-obd,cl&M-3-1-1-newcode&M-3-1-2-all&' }];
    for (const [choices, all, expected] of [
        [['cl', 'obd'], false, 1], [['ALL_WOODWINDS'], false, 1], [['ob'], false, 0],
        [['ALL_GLOBAL'], true, 3], [['ALL_GLOBAL'], false, 2], [[], true, 1], [[], false, 0]
    ]) {
        assert.equal(count(await search(choices, all)), expected);
        const html = fallback(['ALL'], choices, all);
        assert.equal((html.match(/class="result-loc">[^<]*（/g) || []).length, expected);
    }
    assert((await search(['ALL_GLOBAL']))[0].locs.some(loc => loc.includes('newcode')));
    console.log(language, 'GM instrument filters:', seen.size, 'choices,', locations.length, 'locations');
}

(async () => {
    for (const language of ['ja', 'en']) await check(language);
})().catch(error => { console.error(error); process.exitCode = 1; });
