'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { root, normalizeText } = require('./sync/core');
const { dictionaries, shell, filename, parseEntries, termSitemap, buildTerms } = require('./term-pages');
const { siteUrl, pagePaths } = require('./site-seo');
const { assertReleaseManifest } = require('./sync/bilingual');
const path = require('node:path');

const sources = dictionaries();
const xml = normalizeText(fs.readFileSync(path.join(root, 'sitemap.xml'), 'utf8'));
const urls = Array.from(xml.matchAll(/<loc>([^<]+)<\/loc>/g), m => m[1]);
assert.equal(new Set(urls).size, urls.length);
assert.equal(termSitemap(xml, sources), xml);
assert(!termSitemap(xml, []).includes('/terms/'));
assert.throws(() => filename('term-../private'));
assert.throws(() => filename('term-foo%2fbar'));
assert.notEqual(filename('term-index'), 'index.html');
assert.notEqual(filename('term-' + 'a'.repeat(400)), filename('term-' + 'a'.repeat(401)));
assert(filename('term-' + 'a'.repeat(400)).length < 100);
assert.throws(() => parseEntries(sources[0].html.replace('class="row"', 'class="missing"')), /Missing term heading or group|Incomplete/);
const summary = buildTerms(sources);
assert.equal(summary.count, sources.reduce((sum, s) => sum + s.entries.size + 1, 0));
assert.equal(summary.count, urls.filter(url => url.includes('/terms/')).length);
assert.throws(() => assertReleaseManifest({ hashes: { 'index.html': 'b'.repeat(64) },
    terms: { ...summary, samples: { ...summary.samples, '../bad': 'a'.repeat(64) } } }), /検証対象/);
for (const source of sources) {
    const { prefix, entries, lang, html } = source;
    for (const page of pagePaths) {
        const text = fs.readFileSync(path.join(root, lang === 'en' ? 'en' : '', page || 'index.html'), 'utf8');
        assert(text.includes('<html lang="' + lang + '">'), page);
    }
    assert(html.indexOf('href="terms/index.html"') < html.indexOf('id="listContainer"'));
    const view = shell(source);
    const directory = siteUrl + prefix + 'terms/';
    const list = view.indexPage();
    assert.equal((list.match(/<li><a lang="de" href=/g) || []).length, entries.size);
    const links = new Set(Array.from(list.matchAll(/<li><a lang="de" href="([^"]+)"/g), m => m[1]));
    const paths = new Set(urls);
    for (const entry of entries.values()) {
        assert(links.has(entry.file) && paths.has(directory + entry.file));
        const output = view.entryPage(entry);
        assert(output.includes('<div class="row accordion-open" id="' + entry.id + '"'));
        assert(output.includes('href="../dic.html#' + entry.id + '"'));
        assert(output.includes('rel="canonical" href="' + directory + entry.file + '"'));
        assert(output.includes('src="../js/analytics.js'));
        assert.equal(output.match(/<h1\b/g).length, 1);
        assert.equal(output.match(/<dd class="translation">/g).length, 1);
        const schema = JSON.parse(output.match(/<script type="application\/ld\+json">(.*?)<\/script>/)[1]);
        assert.equal(schema.name, entry.heading);
        assert.equal(schema.url, directory + entry.file);
        assert.equal(schema.inLanguage, lang);
        assert(!schema.name.includes('[[score:'));
        assert.deepEqual(Array.from(output.matchAll(/<img [^>]+>/g), m => m[0]), Array.from(entry.row.matchAll(/<img [^>]+>/g), m => m[0]));
        for (const [, dest] of output.matchAll(/href="([^"]+)" class="composer-link"/g)) assert(dest.startsWith('../'));
        for (const [, dest] of output.matchAll(/href="([^"]+)" class="term-link"/g))
            assert(dest === '#' + entry.id || links.has(dest), 'Missing term ' + dest);
    }
    const sample = entries.get('term-schleppen');
    if (sample) {
        const output = view.entryPage(sample);
        assert(output.includes('schleppend'));
        assert(output.includes('href="../terms_search.html?q=schleppen'));
        assert(!output.includes('hasDefinedTerm'));
    }
}
console.log('Verified both term indices, content, alternate links, scores, slugs, public links and manifest samples.');
