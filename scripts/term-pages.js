'use strict';
// Derive all entry URLs from the final, public dictionary (including its disambiguated IDs).
// DataOnly continues to send only tracked artifacts. Pages materializes the individual HTML.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { root, sha256, normalizeText } = require('./sync/core');
const { siteUrl } = require('./site-seo');
const base = 'mahler-search-app/';
const index = 'terms/index.html';
const escape = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;').replaceAll('"', '&quot;');
function plain(html) {
    const entities = { amp: '&', quot: '"', lt: '<', gt: '>', '#39': "'", nbsp: ' ' };
    return html.replace(/<img\b[^>]*?\balt="([^"]*)"[^>]*>/gi, ' $1 ')
        .replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '')
        .replace(/&(amp|quot|lt|gt|#39|nbsp);/g, (_, key) => entities[key]).replace(/\s+/g, ' ').trim();
}
function shorten(text, length) {
    const chars = Array.from(text);
    return chars.length > length ? chars.slice(0, length - 1).join('').trimEnd() + '…' : text;
}
function filename(id) {
    assert(/^term-[a-z0-9][a-z0-9-]{0,2047}$/.test(id), 'Unsafe term ID');
    const slug = id.slice(5);
    // Bound the segment length even for whole sentences. Reserve the index and Windows devices.
    const short = slug.length > 90 || /^(index|con|aux|prn|nul|com\d|lpt\d)$/.test(slug)
        ? slug.slice(0, 60) + '-' + sha256(id).slice(0, 16) : slug;
    return short + '.html';
}
function parseEntries(html) {
    const rows = new Map();
    const files = new Set();
    let letter;
    const pattern = /<div class="row" id="([^"]+)" data-notes-heading="[^"]*"[^>]*>[\s\S]*?<\/dd>\s*<\/div>/g;
    for (const [row, id] of html.matchAll(pattern)) {
        const file = filename(id);
        assert(!files.has(file), 'Duplicate term URL: ' + file);
        files.add(file);
        letter = row.match(/<dt id="letter-([A-Z]|OTHER)">/)?.[1] || letter;
        const heading = plain(row.match(/<dfn class="german">([\s\S]+?)<\/dfn>/)[1]);
        const body = plain(row.match(/<dd class="translation">([\s\S]*?)<\/dd>/)[1]);
        assert(heading && letter && body, 'Missing term heading or group: ' + id);
        rows.set(id, { id, file, row, heading, letter, body });
    }
    const count = html.match(/class="dictionary-entry-count">[^<]*<strong>([\d,]+)<\/strong>/);
    assert(rows.size && count && rows.size === Number(count[1].replaceAll(',', '')), 'Incomplete dictionary');
    return rows;
}
function dictionaries(directory = root) {
    const bilingual = require('./sync/bilingual').englishEnabled(directory);
    const sources = [];
    for (const lang of bilingual ? ['ja', 'en'] : ['ja']) {
        const prefix = (lang === 'ja' ? '' : 'en/') + base;
        const read = file => normalizeText(fs.readFileSync(path.join(directory, prefix, file), 'utf8'));
        const html = read('dic.html');
        assert(html.includes('href="' + index + '"') && html.includes('<html lang="' + lang + '">'), 'Missing dictionary navigation or lang: ' + lang);
        const entries = parseEntries(html);
        if (sources.length) assert.deepEqual([...entries.keys()], [...sources[0].entries.keys()], 'Bilingual dictionary IDs differ');
        const forms = JSON.parse(read('data/dic_terms_index.json'));
        sources.push({ lang, prefix, html, entries, forms, bilingual });
    }
    return sources;
}
function termSitemap(xml, sources) {
    const start = '  <!-- term-pages:start -->', end = '  <!-- term-pages:end -->';
    const clean = xml.replace(/  <!-- term-pages:start -->[\s\S]*?  <!-- term-pages:end -->\r?\n/g, '');
    const urls = sources.flatMap(({ prefix, entries }) =>
        ['index.html', ...Array.from(entries.values(), e => e.file)].map(file =>
            '  <url><loc>' + siteUrl + prefix + 'terms/' + file + '</loc></url>'));
    const next = clean.replace('</urlset>', () => [start, ...urls, end, '</urlset>'].join('\n'));
    assert(next.includes(start) && (next.match(/<loc>/g) || []).length <= 50000 && Buffer.byteLength(next) <= 50000000);
    return next;
}
// Move the original shell one directory deeper, retaining local fragments, external URLs and data images.
function rebase(text) {
    return text.replace(/\b(href|src)="(?![a-z]+:|\/|#)([^"]+)"/gi, '$1="../$2"');
}
function shell(source) {
    const { lang, html, prefix, entries, bilingual } = source;
    const en = lang === 'en', dictionary = en ? 'German Music Terms Dictionary' : 'ドイツ語の音楽用語集';
    const label = en ? 'Alphabetical index' : '見出し語索引';
    const begin = html.indexOf('<nav class="breadcrumb"');
    const end = html.indexOf('<!-- Floating Alphabet Bar -->');
    const abbrStart = html.indexOf('<div id="abbrListContainer">');
    assert(begin > 0 && end > abbrStart && abbrStart > begin, 'Dictionary shell changed');
    const before = rebase(html.slice(0, begin)
        .replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/g, '')
        .replace(/<meta (?:property="og:(?:url|title|description)"|name="description")[^>]*>/g, '')
        .replace(/<title>[^<]*<\/title>/, ''));
    const groups = new Map();
    for (const entry of entries.values()) {
        if (!groups.has(entry.letter)) groups.set(entry.letter, []);
        groups.get(entry.letter).push(entry);
    }
    const letters = Array.from(groups.keys(), letter => '<a href="#letter-' + letter + '">' +
        (letter === 'OTHER' ? (en ? 'Other' : '数字・記号') : letter) + '</a>').join(' ');
    const after = rebase(html.slice(end))
        .replace(/<div id="alpha-floating-bar">[\s\S]*?<\/div>/,
            '<div id="alpha-floating-bar">' + letters + '</div>');
    const abbr = html.slice(abbrStart, html.indexOf('<div id="abbrContent">', abbrStart));
    const abbreviations = [...html.slice(abbrStart, end).matchAll(/<div class="abbr-(?:row|title)"[^>]*data-abbr-id="([^"]+)"[^>]*>[\s\S]*?<\/div>/g)];
    const style = '<style>.entry-name{font:inherit;margin:0;padding:0;border:0;text-align:left;overflow-wrap:anywhere}' +
        '.term-index{columns:15rem;list-style:none;padding:0 1.25rem 0 0}.term-index li{break-inside:avoid;padding:.25rem 0;overflow-wrap:anywhere}' +
        '.term-index a,.entry-nav a{color:#174a8b}.entry-nav{font-size:.95rem;margin:1em 0}h2[id^="letter-"]{scroll-margin-top:70px}</style>';
    function render(file, name, description, content, schema, entry) {
        const url = siteUrl + prefix + 'terms/' + file;
        const title = name + ' | ' + dictionary;
        const json = JSON.stringify({ '@context': 'https://schema.org', ...schema, url, inLanguage: lang })
            .replaceAll('<', '\\u003c');
        const meta = '<title>' + escape(title) + '</title>\n' +
            '<meta name="description" content="' + escape(description) + '">\n' +
            '<meta property="og:title" content="' + escape(title) + '">\n' +
            '<meta property="og:description" content="' + escape(description) + '">\n' +
            '<meta property="og:url" content="' + url + '">\n' +
            '<script type="application/ld+json">' + json + '</script>\n';
        const head = before.replaceAll('/mahler-search-app/dic.html"', '/mahler-search-app/terms/' + file + '"')
            .replace('</head>', () => meta + style + '</head>');
        const nav = '<nav class="breadcrumb" aria-label="' + (en ? 'Breadcrumb' : 'パンくずリスト') + '">' +
            '<ol><li><a href="../../index.html">HOME</a></li><li><a href="../dic.html' + (entry ? '#' + entry.id : '') +
            '">' + dictionary + '</a></li><li>' + (entry ? '<a href="index.html#letter-' + entry.letter + '">' + label + '</a>' : label) + '</li></ol></nav>';
        const tail = entry ? after.replaceAll('href="#letter-', 'href="index.html#letter-') : after;
        const page = head + nav + '\n' + content + '\n</div></div>\n' + tail;
        assert(page.includes('rel="canonical" href="' + url + '"') &&
            (!bilingual || ['ja','en'].every(l => page.includes('hreflang="' + l + '" href="' +
                siteUrl + (l === 'en' ? 'en/' : '') + base + 'terms/' + file + '"'))), 'Broken language pair: ' + file);
        assert(Buffer.byteLength(page) < 1900000, 'Oversized entry: ' + file);
        return page;
    }
    function indexPage() {
        const content = '<h1>' + label + '</h1>' + Array.from(groups, ([letter, rows]) =>
            '<h2 id="letter-' + letter + '">' + (letter === 'OTHER' ? (en ? 'Other' : '数字・記号') : letter) +
            '</h2><ul class="term-index">' + rows.map(e => '<li><a lang="de" href="' + e.file + '">' +
                escape(e.heading) + '</a></li>').join('\n') + '</ul>').join('\n');
        return render('index.html', label, en ? 'Browse German musical directions by headword, with translations and examples from scores.' :
            'ドイツ語の演奏・歌唱・舞台指示を見出し語から探し，意味や楽譜での使用例を確認できます．',
            content, { '@type': 'CollectionPage', name: label });
    }
    function entryPage(entry) {
        const { id, row, file, heading, letter, body } = entry;
        const item = source.forms[id.slice(5)];
        const variants = item?.id === id && Array.isArray(item.exampleVariants)
            ? [...new Set(item.exampleVariants.filter(v => typeof v === 'string' && v && v !== heading && v.length < 80))] : [];
        const forms = variants.length ? '<div class="source" lang="de">' + variants.map(escape).join(' · ') + '</div>' : '';
        const lead = shorten(heading, 84);
        const title = en ? lead + ' – Meaning and examples' : lead + ' の意味・訳例';
        // Prefer a cited musical example to the general-language senses in search previews.
        const example = body.split(en ? '【Examples in musical contexts】' : '【音楽用語としての訳例】')[1]?.trim();
        const meaning = example || body.split(en ? '【General meanings】' : '【一般的な意味】')[1]?.trim() || body;
        const description = shorten(lead + (en ? ' — ' : '　') + meaning.split('【')[0].trim().replace(/^(?:\[GM\]|\[RW: Oper\]|\[RS: Oper\])\s*/, ''), en ? 180 : 130);
        const main = rebase(row).replace('class="row"', 'class="row accordion-open"')
            .replace('<dfn class="german">', '<h1 class="entry-name"><dfn lang="de" class="german">')
            .replace('</dfn>', '</dfn></h1>').replace('<div class="dt-details">', () => '<div class="dt-details">' + forms)
            .replace(/href="#(term-[^"]+)"/g, (_, other) => {
                assert(entries.has(other), 'Unresolved dictionary link: ' + other);
                return 'href="' + (other === id ? '#' + id : entries.get(other).file) + '"';
            });
        const targets = new Set(Array.from(row.matchAll(/href="#(abbr-[^"]+)"/g), match => match[1]));
        const refs = abbreviations.filter(match => targets.has(match[1])).map(match => match[0]);
        for (const target of targets) assert(refs.some(ref => ref.includes('id="' + target + '"')), 'Unknown abbreviation: ' + target);
        const credits = refs.length ? '<hr class="section-divider"><section data-nosnippet>' + abbr +
            '<div id="abbrContent">' + refs.join('\n') + '</div></div></section>' : '';
        const content = '<div id="listContainer">' + main + '</div>\n<p class="entry-nav"><a href="../dic.html#' +
            id + '">' + (en ? 'View this entry in the full dictionary' : '用語集のこの項目を開く') +
            '</a>　<a href="index.html#letter-' + letter + '">' + label + '</a></p>' + credits;
        return render(file, title, description, content, { '@type': 'DefinedTerm', name: heading, description,
            ...(variants.length ? { alternateName: variants } : {}), inDefinedTermSet: siteUrl + prefix + 'dic.html' }, entry);
    }
    return { indexPage, entryPage };
}
function buildTerms(sources, output) {
    const hashes = {}, samples = {};
    for (const source of sources) {
        const renderer = shell(source);
        const dir = source.prefix + 'terms/';
        if (output) {
            const parent = path.join(output, source.prefix);
            assert(fs.lstatSync(parent).isDirectory() && fs.realpathSync(parent) === path.resolve(parent));
            fs.mkdirSync(path.join(output, dir)); // new, empty, never merge stale output
        }
        const emit = (name, html) => {
            const file = dir + name;
            assert(!Object.hasOwn(hashes, file));
            hashes[file] = sha256(html);
            if (name === 'index.html' || name === 'schleppen.html') samples[file] = hashes[file];
            if (output) {
                const target = path.join(output, file);
                fs.writeFileSync(target, html, { flag: 'wx' });
                assert.equal(sha256(fs.readFileSync(target)), hashes[file], 'Term artifact mismatch: ' + file);
            }
        };
        emit('index.html', renderer.indexPage());
        for (const entry of source.entries.values()) emit(entry.file, renderer.entryPage(entry));
    }
    return { count: Object.keys(hashes).length, digest: sha256(JSON.stringify(hashes)), samples };
}
module.exports = { filename, parseEntries, dictionaries, termSitemap, shell, buildTerms };
