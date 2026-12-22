'use strict';
// Derive all entry URLs from the final, public dictionary (including its disambiguated IDs).
// DataOnly continues to send only tracked artifacts. Pages materializes the individual HTML.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { root, sha256, normalizeText } = require('./sync/core');
const { siteUrl } = require('./site-seo');
const base = 'mahler-search-app/';
const escape = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;').replaceAll('"', '&quot;');
function plain(html) {
    const entities = { amp: '&', quot: '"', lt: '<', gt: '>', '#39': "'", nbsp: ' ' };
    // Keep images and accessible descriptions in the rendered score. Omit them in text-only metadata.
    return html.replace(/<img\b[^>]*>/gi, '[…]')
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
        assert(html.includes('<html lang="' + lang + '">'), 'Missing dictionary lang: ' + lang);
        assert(!html.includes('href="terms/index.html"'), 'Obsolete dictionary index link: ' + lang);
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
        Array.from(entries.values(), e =>
            '  <url><loc>' + siteUrl + prefix + 'terms/' + e.file + '</loc></url>'));
    const next = clean.replace('</urlset>', () => [start, ...urls, end, '</urlset>'].join('\n'));
    assert(next.includes(start) && (next.match(/<loc>/g) || []).length <= 50000 && Buffer.byteLength(next) <= 50000000);
    return next;
}
// Move the original shell one directory deeper, retaining local fragments, external URLs and data images.
function rebase(text) {
    return text.replace(/\b(href|src)="(?![a-z]+:|\/|#)([^"]+)"/gi, '$1="../$2"');
}
// Keep GA4's automatic page_view. The content group and the landing path
// distinguish list and entry visits without collecting any free-text query.
function analyticsGroup(head, group) {
    const result = head.replace(/gtag\('config', ('G-[A-Z0-9]+')\);/, (_, id) =>
        "if (window.isAdminDeviceOptOut && !window.isAdminDeviceOptOut() && " +
        "location.hostname === 'yutaka-okawachi.github.io') " +
        "gtag('config', " + id + ", {content_group: '" + group + "'});");
    assert(result.includes("content_group: '" + group + "'"), 'Missing dictionary analytics configuration');
    return result;
}
// Shared by the two published views. Only open rows need their full markup.
// One request per group, including when the "open all" button is used.
function installDetails(list, dictionaryURL) {
    const requests = new Map();
    const pending = new Set();
    const clicked = new WeakSet();
    list.addEventListener('click', event => {
        const row = event.target.closest('dt')?.closest('.row');
        if (row?.dataset.details && !row.classList.contains('accordion-open')) clicked.add(row);
    }, true);
    async function fill(row) {
        const file = row.dataset.details;
        if (!/^details-[a-f0-9]{16}\.json$/.test(file) || pending.has(row) ||
            !row.classList.contains('accordion-open')) return;
        pending.add(row);
        try {
            if (!requests.has(file)) {
                const url = new URL('terms/' + file, dictionaryURL);
                requests.set(file, fetch(url, { mode: 'same-origin', redirect: 'error' }).then(response => {
                    if (!response.ok) throw Error('Unavailable dictionary details');
                    return response.json();
                }));
            }
            const group = await requests.get(file);
            if (!row.classList.contains('accordion-open')) return;
            const template = document.createElement('template');
            template.innerHTML = group[row.id];
            const [sources, translation] = template.content.children;
            if (!sources?.matches('div.dt-details') || !translation?.matches('dd.translation')) {
                throw Error('Incomplete dictionary details');
            }
            // Resolve example links relative to dic.html even on a term URL.
            for (const link of template.content.querySelectorAll('a[href]')) {
                const href = link.getAttribute('href');
                if (!/^(?:[a-z]+:|[/#])/i.test(href)) link.href = new URL(href, dictionaryURL).href;
            }
            row.querySelector('dt').appendChild(sources);
            row.querySelector('dd').replaceWith(translation);
            delete row.dataset.details;
            if (clicked.has(row)) prefetchDictionaryExamples(row);
        } catch {
            // The static excerpt and direct link remain usable. Retry on reopen.
            requests.delete(file);
        } finally {
            pending.delete(row);
            clicked.delete(row);
        }
    }
    const observer = new MutationObserver(records => {
        for (const record of records) fill(record.target);
    });
    observer.observe(list, { subtree: true, attributes: true, attributeFilter: ['class'] });
    list.dataset.accordionReady = '1';
}
// Runs in the published entry. Keep its own URL and static definition while
// assembling the same dictionary around it. No redirect or search referrer.
async function openInDictionary(installDetails) {
    const list = document.getElementById('listContainer');
    const initial = list.querySelector('.row');
    const url = new URL('../dic.html', location.href);
    const response = await fetch(url, { mode: 'same-origin', redirect: 'error' });
    if (!response.ok) return;
    const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
    const rows = Array.from(doc.querySelectorAll('#listContainer .row'));
    const index = rows.findIndex(row => row.id === initial.id);
    if (index < 0 || !rows.every(row => row.dataset.details) || doc.documentElement.lang !== document.documentElement.lang) return;
    // Retain the actual entry, including its H1, variants, and direct cross-references.
    const target = initial;
    rows[index] = target;

    const rebaseLinks = root => {
        for (const a of root.querySelectorAll('a[href]')) {
            const href = a.getAttribute('href');
            if (!/^(?:[a-z]+:|[/#])/i.test(href)) a.setAttribute('href', '../' + href);
        }
    };
    const related = new Map();
    for (const row of rows) {
        if (row === target) continue;
        const link = row.querySelector('a.term-page');
        const file = link.getAttribute('href').slice('terms/'.length);
        link.setAttribute('href', file);
        row.querySelector('dd a').setAttribute('href', file);
        related.set(file, row.id);
    }
    list.addEventListener('click', event => {
        const a = event.target.closest('a.term-link');
        const id = a && related.get(a.getAttribute('href'));
        if (id && event.button === 0 && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
            event.preventDefault();
            navigateToHash(id, null);
        }
    });
    installDetails(list, url);

    const intro = doc.querySelectorAll('.container > .page-description, .container > .info-notice, .container > .accordion-controls');
    for (const el of intro) rebaseLinks(el);
    const abbr = doc.getElementById('abbrListContainer');
    const oldPanel = document.getElementById('abbrReturnPanel');
    if (oldPanel) {
        abbr.querySelector('#abbrReturnPanel').replaceWith(oldPanel);
    } else {
        abbr.querySelector('#abbrReturnButton').addEventListener('click', () => {
            const id = document.getElementById('abbrReturnPanel')?.getAttribute('data-return-target');
            if (id) navigateToHash(id, null);
        });
    }
    rebaseLinks(abbr);
    const top = initial.getBoundingClientRect().top;
    const offset = getHashScrollOffset();
    const keepPosition = top < offset - 5;
    list.before(...intro);
    list.replaceChildren(...rows);
    document.querySelector('.entry-nav').remove();
    document.querySelector('.entry-credits')?.remove();
    list.after(doc.querySelector('.section-divider'), abbr);
    const bar = document.getElementById('alpha-floating-bar');
    for (const a of bar.querySelectorAll('a')) a.setAttribute('href', a.hash);
    bar.prepend(doc.querySelector('#alpha-floating-bar a'));
    if (location.hash && document.getElementById(location.hash.slice(1))) {
        handleHashChange();
    } else if (keepPosition) {
        window.scrollBy(0, target.getBoundingClientRect().top - top);
    } else {
        // Leave the preceding heading visible above the requested term.
        const previous = target.previousElementSibling;
        scrollToHashTarget(previous && previous.offsetHeight < innerHeight / 4 ? previous : target);
    }
    // One successful arrival per document. Further accordion actions are not arrivals.
    if ((!location.hash || location.hash === '#' + target.id) && target.classList.contains('accordion-open') &&
        location.hostname === 'yutaka-okawachi.github.io' && window.isAdminDeviceOptOut &&
        !window.isAdminDeviceOptOut() && typeof window.gtag === 'function') {
        window.gtag('event', 'dictionary_term_open', { content_group: 'dictionary_term_' + document.documentElement.lang });
    }
}
function shell(source) {
    const { lang, html, prefix, entries, bilingual } = source;
    const en = lang === 'en', dictionary = en ? 'German Music Terms Dictionary' : 'ドイツ語の音楽用語集';
    const begin = html.indexOf('<nav class="breadcrumb"');
    const end = html.indexOf('<!-- Floating Alphabet Bar -->');
    const abbrStart = html.indexOf('<div id="abbrListContainer">');
    assert(begin > 0 && end > abbrStart && abbrStart > begin, 'Dictionary shell changed');
    const before = withAccordionLinks(rebase(html.slice(0, begin)
        .replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/g, '')
        .replace(/<meta (?:property="og:(?:url|title|description)"|name="description")[^>]*>/g, '')
        .replace(/<title>[^<]*<\/title>/, '')));
    const ordered = [...entries.values()];
    const letters = Array.from(new Set(ordered.map(entry => entry.letter)), letter =>
        '<a href="../dic.html#letter-' + letter + '">' +
        (letter === 'OTHER' ? (en ? 'Other' : '数字・記号') : letter) + '</a>').join(' ');
    const after = rebase(html.slice(end))
        .replace(/<div id="alpha-floating-bar">[\s\S]*?<\/div>/,
            '<div id="alpha-floating-bar">' + letters + '</div>');
    const abbr = html.slice(abbrStart, html.indexOf('<div id="abbrContent">', abbrStart));
    const abbreviations = [...html.slice(abbrStart, end).matchAll(/<div class="abbr-(?:row|title)"[^>]*data-abbr-id="([^"]+)"[^>]*>[\s\S]*?<\/div>/g)];
    const context = '<script>(' + normalizeText(openInDictionary.toString()) +
        ')(' + normalizeText(installDetails.toString()) + ').catch(function () { /* Keep the static entry and its dictionary link. */ });</script>';
    const style = '<style>.entry-name{font:inherit;margin:0;padding:0;border:0;text-align:left;overflow-wrap:anywhere}' +
        '.entry-name::after{display:none}.entry-nav{font-size:.9rem;margin:1em 0}' +
        '.entry-nav a{color:#174a8b;text-decoration:underline}</style>';
    function render(file, name, description, content, schema, entry) {
        const url = siteUrl + prefix + 'terms/' + file;
        const title = name + ' | ' + dictionary;
        const json = JSON.stringify({ '@context': 'https://schema.org', ...schema, url, inLanguage: lang })
            .replaceAll('<', '\\u003c');
        const meta = '<meta name="description" content="' + escape(description) + '">\n' +
            '<meta property="og:title" content="' + escape(title) + '">\n' +
            '<meta property="og:description" content="' + escape(description) + '">\n' +
            '<meta property="og:url" content="' + url + '">\n' +
            '<script type="application/ld+json">' + json + '</script>\n';
        const head = analyticsGroup(before, 'dictionary_term_' + lang)
            .replace('<head>', () => '<head><title>' + escape(title) + '</title>')
            .replaceAll('/mahler-search-app/dic.html"', '/mahler-search-app/terms/' + file + '"')
            .replace('</head>', () => meta + style + '</head>');
        const nav = '<nav class="breadcrumb" aria-label="' + (en ? 'Breadcrumb' : 'パンくずリスト') + '">' +
            '<ol><li><a href="../../index.html">HOME</a></li><li><a href="../dic.html#' + entry.id +
            '">' + dictionary + '</a></li></ol></nav>';
        const page = head + nav + '\n' + content + '\n</div></div>\n' + after.replace('</body>', () => context + '</body>');
        assert(page.includes('rel="canonical" href="' + url + '"') &&
            (!bilingual || ['ja','en'].every(l => page.includes('hreflang="' + l + '" href="' +
                siteUrl + (l === 'en' ? 'en/' : '') + base + 'terms/' + file + '"'))), 'Broken language pair: ' + file);
        assert(Buffer.byteLength(page) < 1900000, 'Oversized entry: ' + file);
        return page;
    }
    // Keep bookmarks working without publishing a second list of headwords.
    function legacyRedirect() {
        return '<!doctype html><html lang="' + lang + '"><head><meta charset="utf-8">' +
            '<title>' + dictionary + '</title><link rel="canonical" href="' + siteUrl + prefix + 'dic.html">' +
            '<meta http-equiv="refresh" content="0;url=../dic.html">' +
            '<script>if(/^#letter-(?:[A-Z]|OTHER)$/.test(location.hash))location.replace("../dic.html"+location.hash)</script>' +
            '</head><body><a href="../dic.html">' + dictionary + '</a></body></html>\n';
    }
    function entryDetails(entry) {
        const { id, row, heading, body } = entry;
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
        const credits = refs.length ? '<section class="entry-credits" data-nosnippet><hr class="section-divider">' + abbr +
            '<div id="abbrContent">' + refs.join('\n') + '</div></div></section>' : '';
        const content = '<div id="listContainer">' + main + '</div>\n<p class="entry-nav" data-nosnippet>' +
            '<a href="../dic.html#' + id + '">' + (en ? 'View this entry in the full dictionary' : '用語集のこの項目を開く') + '</a>' +
            '</p>' + credits;
        return { title, description, content, variants };
    }
    function entryPage(entry) {
        const { file, heading } = entry;
        const { title, description, content, variants } = entryDetails(entry);
        return render(file, title, description, content, { '@type': 'DefinedTerm', name: heading, description,
            ...(variants.length ? { alternateName: variants } : {}), inDefinedTermSet: siteUrl + prefix + 'dic.html' }, entry);
    }
    return { legacyRedirect, entryPage, entryDetails };
}
function withAccordionLinks(html) {
    const head = html.replace('</head>', '<style>.german a.term-page{color:inherit;text-decoration:none}</style></head>')
        .replace("if (e.target.closest('a')) {", `const heading = e.target.closest('a.term-page');
                    if (heading && listContainer.dataset.accordionReady && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey && e.button === 0 && e.detail > 0) {
                        e.preventDefault();
                    } else if (e.target.closest('a')) {`);
    assert(head.includes("const heading = e.target.closest('a.term-page')"), 'Missing accordion handler');
    return head;
}
// All headwords, excerpts and crawlable links are available without JavaScript.
function linkedDictionary({ html, entries, lang, prefix }, emit) {
    const rows = [...entries.values()];
    const start = html.indexOf(rows[0].row);
    const end = html.lastIndexOf(rows.at(-1).row) + rows.at(-1).row.length;
    assert(start > 0 && html.slice(start, end) === rows.map(e => e.row).join('\n'), 'Unexpected dictionary row layout');
    const headings = [];
    const groupSize = 64;
    for (let i = 0; i < rows.length; i += groupSize) {
        const group = rows.slice(i, i + groupSize);
        const details = {};
        const labels = group.map(({ id, row, file, body }) => {
            const parts = row.match(/^([\s\S]*?<dfn class="german">)([\s\S]+?)(<\/dfn>\s*<\/div>)\s*(<div class="dt-details">[\s\S]*?<\/div>)\s*<\/dt>\s*(<dd class="translation">[\s\S]*<\/dd>)\s*<\/div>$/);
            assert(parts, 'Unexpected dictionary heading: ' + file);
            const [, before, label, after, sources, translation] = parts;
            details[id] = sources + translation;
            const section = title => body.split(title)[1]?.split('【')[0].trim();
            const meaning = section(lang === 'en' ? '【General meanings】' : '【一般的な意味】');
            const example = section(lang === 'en' ? '【Examples in musical contexts】' : '【音楽用語としての訳例】')
                ?.split(/\s+(?=\[[A-Z][^\]]{0,18}\])/)[0];
            const excerpts = [meaning, example].filter(Boolean);
            const excerpt = escape(excerpts.length ? excerpts.map(text => shorten(text, 160)).join(' · ') : shorten(body, 160));
            const href = 'href="terms/' + file + '"';
            return before + '<a class="term-page" ' + href + '>' + label + '</a>' + after + '</dt>' +
                '<dd class="translation preview">' + excerpt + ' <a ' + href + '>' +
                (lang === 'en' ? 'Full entry' : '解説全文') + '</a></dd></div>';
        });
        const json = JSON.stringify(details);
        const name = 'details-' + sha256(json).slice(0, 16) + '.json';
        emit(name, json);
        for (const label of labels) headings.push(label.replace('<div class="row"', '<div class="row" data-details="' + name + '"'));
    }
    // Point to the complete definitions instead of duplicating their text in JSON-LD.
    const metadata = [];
    const head = withAccordionLinks(html.slice(0, start)
        .replace(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g, (tag, text) => {
            const schema = JSON.parse(text);
            if (schema['@type'] === 'DefinedTermSet') {
                schema.hasDefinedTerm = rows.map(({ id, heading, file }) => ({
                    '@type': 'DefinedTerm', termCode: id.slice(5), name: heading, url: siteUrl + prefix + 'terms/' + file
                }));
                tag = '<script type="application/ld+json">' + JSON.stringify(schema).replaceAll('<', '\\u003c') + '</script>';
            }
            metadata.push(tag);
            return '';
        }));
    const hydrate = '<script>(' + normalizeText(installDetails.toString()) +
        ')(document.getElementById("listContainer"), location.href);</script>';
    const page = analyticsGroup(head, 'dictionary_list_' + lang) + headings.join('\n') + '\n' +
        metadata.join('\n') + '\n' + hydrate + html.slice(end);
    assert(Buffer.byteLength(page) < 1900000, 'Dictionary exceeds crawl budget');
    return page;
}
function buildTerms(sources, output) {
    const hashes = {}, samples = {}, dictionaryHashes = {};
    let detailCount = 0;
    for (const source of sources) {
        const renderer = shell(source);
        const dictionary = source.prefix + 'dic.html';
        const dir = source.prefix + 'terms/';
        if (output) {
            const parent = path.join(output, source.prefix);
            assert(fs.lstatSync(parent).isDirectory() && fs.realpathSync(parent) === path.resolve(parent));
            const target = path.join(output, dictionary);
            assert(fs.lstatSync(target).isFile() && normalizeText(fs.readFileSync(target, 'utf8')) === source.html,
                'Dictionary input differs from the verified source');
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
        const linked = linkedDictionary(source, (name, json) => {
            emit(name, json);
            detailCount++;
        });
        dictionaryHashes[dictionary] = sha256(linked);
        if (output) fs.writeFileSync(path.join(output, dictionary), linked);
        emit('index.html', renderer.legacyRedirect());
        for (const entry of source.entries.values()) emit(entry.file, renderer.entryPage(entry));
    }
    return { count: Object.keys(hashes).length - detailCount, detailCount, digest: sha256(JSON.stringify(hashes)), samples, dictionaryHashes };
}
module.exports = { filename, parseEntries, dictionaries, termSitemap, shell, linkedDictionary, buildTerms };
