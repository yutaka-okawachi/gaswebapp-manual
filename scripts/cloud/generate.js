'use strict';
// Called in a clean, disposable checkout with networking disabled. Input comes from stdin.
const fs = require('node:fs');
const { git, gasSourceFingerprint } = require('../sync/core');
const { check } = require('./dataonly');
const { changed } = require('../sync/git');
const artifacts = require('../sync/artifacts');
const bilingual = require('../sync/bilingual');
const { build } = require('../build-site');

function generate(snapshot, id, now) {
    const ticket = bilingual.publicationTicket();
    check(ticket.enabled && snapshot.sourceHash === gasSourceFingerprint());
    const prepared = bilingual.prepare(snapshot, id, artifacts.previousData(), false);
    const { 'mahler-search-app/dic.html': dictionaryHtml, ...files } = prepared.japanese;
    bilingual.stage(prepared);
    artifacts.installSnapshot(files);
    build({ includeDictionary: true, bilingualSource: snapshot.englishSource, dictionaryHtml });
    artifacts.updateSitemap(changed(), new Date(now).toLocaleDateString('en-CA', { timeZone: 'Asia/Tokyo' }));
    const manifest = artifacts.releaseManifest();
    bilingual.assertPolicyUnchanged(ticket);
    const allowed = new Set([...artifacts.expectedPaths, ...Object.keys(prepared.english),
        'sitemap.xml', 'mahler-search-app/release.json', 'mahler-search-app/rs_synopsis.html',
        'mahler-search-app/rw_synopsis.html', 'mahler-search-app/js/score_metadata.js']);
    const paths = changed();
    check(paths.every(p => allowed.has(p) && fs.lstatSync(p).isFile()));
    if (paths.length) {
        git('add', '-u', '--', ...paths);
        const entries = git('diff', '--cached', '--name-status', '--no-renames').split('\n');
        check(entries.length === paths.length && entries.every(l => l.startsWith('M\t') && allowed.has(l.slice(2))));
    }
    return manifest;
}
if (require.main === module) {
    try {
        check(process.env.GENERATE_ONLY === '1' && !changed().length);
        generate(JSON.parse(fs.readFileSync(0)), process.argv[2], Number(process.argv[3]));
    } catch (_) { process.exitCode = 1; }
}
module.exports = { generate };
