'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { root, normalizeText, sha256 } = require('./sync/core');
const vm = require('node:vm');
const { dictionaries, shell, filename, parseEntries, termSitemap, linkedDictionary, buildTerms } = require('./term-pages');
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
assert.equal(summary.detailCount, sources.reduce((sum, s) => sum + Math.ceil(s.entries.size / 64), 0));
assert.equal(summary.count, sources.reduce((sum, s) => sum + s.entries.size + 1, 0));
// One redirect per language is verified at publish time but is not a sitemap entry.
assert.equal(summary.count - sources.length, urls.filter(url => url.includes('/terms/')).length);
assert(!urls.some(url => url.endsWith('/terms/index.html')));
const inputHashes = Object.fromEntries(sources.map(s => [s.prefix + 'dic.html', 'b'.repeat(64)]));
assertReleaseManifest({ hashes: inputHashes, terms: summary });
assert.throws(() => assertReleaseManifest({ hashes: inputHashes,
    terms: { ...summary, dictionaryHashes: { ...summary.dictionaryHashes, 'index.html': 'a'.repeat(64) } } }), /公開用ハッシュ/);
assert.throws(() => assertReleaseManifest({ hashes: inputHashes,
    terms: { ...summary, samples: { ...summary.samples, '../bad': 'a'.repeat(64) } } }), /検証対象/);
for (const source of sources) {
    const { prefix, entries, lang, html } = source;
    for (const page of pagePaths) {
        const text = fs.readFileSync(path.join(root, lang === 'en' ? 'en' : '', page || 'index.html'), 'utf8');
        assert(text.includes('<html lang="' + lang + '">'), page);
    }
    assert(!html.includes('href="terms/'), 'No additional links in the full dictionary');
    const view = shell(source);
    const directory = siteUrl + prefix + 'terms/';
    const redirect = view.legacyRedirect();
    assert(redirect.includes('http-equiv="refresh" content="0;url=../dic.html"'));
    assert(redirect.includes('rel="canonical" href="' + siteUrl + prefix + 'dic.html"'));
    assert(!redirect.includes('term-index') && !redirect.includes('<li>'));
    const ordered = [...entries.values()];
    const chunks = new Map();
    const published = linkedDictionary(source, (name, json) => {
        assert.equal(name, 'details-' + sha256(json).slice(0, 16) + '.json');
        assert(!chunks.has(name));
        chunks.set(name, JSON.parse(json));
    });
    assert.equal((published.match(/gtag\('config'/g) || []).length, 1);
    assert(published.includes("content_group: 'dictionary_list_" + lang + "'"));
    assert(!published.includes('dictionary_term_open'));
    assert(Buffer.byteLength(published) < 1900000);
    assert(!published.includes('<template id="entry-details">'));
    assert(!published.includes('<div class="dt-details">'));
    const anchors = [...published.matchAll(/<a class="term-page" href="terms\/([^"]+)">([\s\S]*?)<\/a>/g)];
    assert.equal(anchors.length, ordered.length);
    const groups = [...published.matchAll(/<div class="row" data-details="([^"]+)" id="([^"]+)"/g)];
    const excerpts = [...published.matchAll(/<dd class="translation preview">([^<]+) <a href="terms\/([^"]+)">/g)];
    assert.equal(groups.length, ordered.length);
    assert.equal(excerpts.length, ordered.length);
    const content = [...chunks.values()].flatMap(Object.values);
    assert.equal(content.length, ordered.length);
    assert.deepEqual((published + content.join('')).match(/<img [^>]+>/g)?.sort(), html.match(/<img [^>]+>/g)?.sort());
    const set = JSON.parse(published.match(/<script type="application\/ld\+json">(.*?)<\/script>/)[1]);
    checkLoad(published, chunks, groups, directory).catch(error => {
        console.error(error);
        process.exitCode = 1;
    });
    assert.equal(set.hasDefinedTerm.length, ordered.length);
    assert(published.includes('e.preventDefault()') && published.includes('e.ctrlKey') && published.includes('e.metaKey'));
    const links = new Set(ordered.map(entry => entry.file));
    const paths = new Set(urls);
    for (const [i, entry] of ordered.entries()) {
        assert(paths.has(directory + entry.file));
        const output = view.entryPage(entry);
        assert(!/index\.html#letter-|見出し語索引|Alphabetical index/.test(output));
        assert(output.includes('href="../dic.html#letter-' + entry.letter + '"'));
        assert(!/rel="(?:prev|next)"|前の用語|次の用語|Previous entry|Next entry|class="term-page"/.test(output));
        assert.equal(anchors[i][1], entry.file);
        assert.equal(anchors[i][2], entry.row.match(/<dfn class="german">([\s\S]*?)<\/dfn>/)[1]);
        assert.equal(groups[i][2], entry.id);
        assert.equal(excerpts[i][2], entry.file);
        assert.equal(set.hasDefinedTerm[i].url, directory + entry.file);
        assert.equal(set.hasDefinedTerm[i].termCode, entry.id.slice(5));
        const sources = entry.row.match(/<div class="dt-details">[\s\S]*?<\/div>(?=\s*<\/dt>)/)[0];
        const translation = entry.row.match(/<dd class="translation">[\s\S]*?<\/dd>/)[0];
        assert.equal(chunks.get(groups[i][1])[entry.id], sources + translation);
        const head = output.slice(0, output.indexOf('</head>'));
        const image = entry.row.split('</dfn>')[0].match(/<img\b[^>]*\balt="([^"]+)"/);
        if (image) {
            assert(head.includes('[…]') && !head.includes(image[1]), 'Image alt leaked into metadata: ' + entry.id);
            assert(output.includes(image[0]), 'Missing notation or alt: ' + entry.id);
        }
        assert(output.includes('<div class="row accordion-open" id="' + entry.id + '"'));
        assert(output.includes('href="../dic.html#' + entry.id + '"'));
        assert(output.includes('rel="canonical" href="' + directory + entry.file + '"'));
        assert(output.includes('src="../js/analytics.js'));
        assert.equal((output.match(/gtag\('config'/g) || []).length, 1);
        assert(output.indexOf('<title>') < output.indexOf("gtag('config'"));
        assert(output.includes("content_group: 'dictionary_term_" + lang + "'"));
        assert.equal((output.match(/'dictionary_term_open'/g) || []).length, 1);
        assert(!output.includes("'event', 'page_view'"));
        assert(output.includes("new URL('../dic.html', location.href)"));
        assert(output.includes('list.replaceChildren(...rows)'));
        assert(output.includes('rows[index] = target;'));
        assert(output.includes('<h1 class="entry-name">'));
        assert(!output.includes("document.querySelector('h1').replaceWith"));
        assert(!output.includes('location.replace('));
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
    const home = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    if (home.includes('href="mahler-search-app/terms/bestimmt.html"')) {
        const page = view.entryPage(entries.get('term-bestimmt'));
        assert(page.includes('<h1 class="entry-name"><dfn lang="de" class="german">bestimmt</dfn></h1>'));
        assert(page.includes('Das klagende Lied') && page.includes('1880'));
        const excerpt = excerpts.find(match => match[2] === 'bestimmt.html')[1];
        assert(excerpt.includes('Das klagende Lied') && excerpt.includes(lang === 'en' ? 'Resolutely' : '決然と'));
        assert(page.includes('.html" class="term-link"'));
    }
    if (sample) {
        const output = view.entryPage(sample);
        assert(output.includes('schleppend'));
        assert(output.includes('href="../terms_search.html?q=schleppen'));
        assert(!output.includes('hasDefinedTerm'));
    }
}
console.log('Verified bilingual redirects, entry navigation, metadata, scores, slugs, public links and manifest samples.');

// Execute the published loader with just the DOM surface it needs.
async function checkLoad(html, chunks, groups, directory) {
    const script = html.match(/<script>(\(function installDetails[\s\S]*?)<\/script>/)[1];
    const list = { dataset: {}, addEventListener() {} };
    let notify, fail = true;
    const requests = [];
    const rows = groups.map(([, details, id]) => ({
        id, dataset: { details }, opened: false,
        classList: { contains: name => name === 'accordion-open' && rowsById.get(id).opened },
        querySelector: tag => tag === 'dt' ? { appendChild() {} } : {
            replaceWith(node) { rowsById.get(id).loaded = node.html; }
        }
    }));
    const rowsById = new Map(rows.map(row => [row.id, row]));
    vm.runInNewContext(script, {
        URL, location: { href: new URL('../dic.html', directory).href },
        document: {
            getElementById: () => list,
            createElement: () => ({
                set innerHTML(html) {
                    this.content = { children: [
                        { matches: () => html.startsWith('<div class="dt-details">') },
                        { matches: () => html.endsWith('</dd>'), html }
                    ], querySelectorAll: () => [] };
                }
            })
        },
        MutationObserver: class { constructor(fn) { notify = fn; } observe() {} },
        fetch: async url => {
            requests.push(url.href);
            return { ok: !fail, json: () => chunks.get(url.href.slice(directory.length)) };
        }
    });
    const change = async (targets, opened) => {
        for (const row of targets) row.opened = opened;
        notify(targets.map(target => ({ target })));
        await new Promise(resolve => setImmediate(resolve));
    };
    assert.equal(requests.length, 0);
    const first = rows[0];
    await change([first], true);
    assert.deepEqual(requests, [directory + groups[0][1]]);
    assert(!first.loaded && first.dataset.details);
    await change([first], false);
    fail = false;
    await change([first], true);
    assert(first.loaded && !rows[1].loaded);
    await change(rows, true);
    assert.equal(requests.length, chunks.size + 1, 'Opening all must reuse groups');
    for (const [i, row] of rows.entries()) assert.equal(row.loaded, chunks.get(groups[i][1])[row.id]);
    await change(rows, false);
    await change(rows, true);
    assert.equal(requests.length, chunks.size + 1);
}
