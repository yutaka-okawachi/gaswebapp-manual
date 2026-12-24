'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { dictionaries, filename } = require('./term-pages');
const root = path.resolve(__dirname, '..');
let checked = 0;
for (const source of dictionaries()) {
    const window = { addEventListener() {}, appData: {}, location: { pathname: '/' + source.prefix + 'terms_search.html', search: '' } };
    const ctx = vm.createContext({ window, document: {}, console, URL, URLSearchParams, navigator: { userAgent:'test' }, setTimeout, clearTimeout });
    // Check uses the newly built shared bundle for both language contexts. Normal sync mirrors this exact bundle to en/.
    vm.runInContext(fs.readFileSync(path.join(root, 'mahler-search-app/js/app.js'), 'utf8'), ctx);
    for (const [id, entry] of source.entries) {
        assert.equal(ctx.termPageHref(id), 'terms/' + entry.file, source.lang + ': ' + id);
        checked++;
    }
    for (const item of Object.values(source.forms)) {
        const id = typeof item === 'string' ? item : item.id;
        assert(source.entries.has(id));
        assert.equal(ctx.termPageHref(id), 'terms/' + filename(id));
    }
    for (const id of ['term-index','term-con','term-aux','term-com1','term-lpt9','term-'+'a'.repeat(90),'term-'+'a'.repeat(91),'term-'+'a'.repeat(2048)]) {
        assert.equal(ctx.termPageHref(id), 'terms/' + filename(id));
    }
    for (const id of ['term-','term-../x','javascript:alert(1)','term-x" onclick="evil','term-'+'a'.repeat(2049),null]) {
        assert.equal(ctx.termPageHref(id),null);
    }
    assert.equal(window.linkTermsInTranslation('langsam', { langsam:'term-langsam' }), '<a href="terms/langsam.html" class="term-link">langsam</a>');
    assert.equal(window.linkTermsInTranslation('rasch', { rasch:{id:'term-langsam',original:'rasch'} }), '<a href="terms/langsam.html" class="term-link">rasch</a>');
    assert.equal(window.linkTermsInTranslation('langsam', { langsam:'term-x" onclick="evil' }), 'langsam');
    assert.equal(window.linkTermsInTranslation('m.d.', { 'm-d':{id:'term-m-d',original:'m.d.'} }), '<a href="terms/m-d.html" class="term-link">m.d.</a>');
    const href = ctx.termPageHref('term-langsam');
    for (const page of ['mahler.html','terms_search.html','richard_wagner.html','rw_terms_search.html','richard_strauss.html','rs_terms_search.html']) {
        const current = 'https://example.test/gaswebapp-manual/' + source.prefix + page;
        assert.equal(new URL(href,current).pathname, '/gaswebapp-manual/' + source.prefix +'terms/langsam.html');
    }
}
console.log('Search result term URLs: ' + checked + ' existing JA/EN paths, aliases, long/reserved IDs, bad input and all six search entry points passed.');
