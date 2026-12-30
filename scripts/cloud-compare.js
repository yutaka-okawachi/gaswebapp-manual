'use strict';
// A separate, synthetic-only entry point. Never call the publishing CLI here.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { root, normalizeText, sha256 } = require('./sync/core');

const fixture = 'scripts/fixtures/cloud-comparison.js';
const generators = new Set([
    'cloud-compare.js', 'build-site.js', 'english-site.js', 'english-scene-titles.js',
    'english-locale.js', 'english-phrases.json', 'english-approved-citations.json',
    'english-publication.json', 'gm-original-validation.js', 'notes-score-build.js',
    'notes-score-rights.json', 'prepare-notes-score-views.js', 'site-languages.js',
    'site-seo.js', 'site-legal.js', 'synopsis-links.js', 'term-pages.js', 'verify-pages-artifact.js',
    'sync/core.js', 'sync/artifacts.js', 'sync/bilingual.js'
].map(name => 'scripts/' + name));
const assets = new Set([
    'index.html', 'license.html', 'privacy.html', 'sitemap.xml', 'robots.txt',
    ...require('./verify-pages-artifact').legacyAssets
]);

function isInput(file) {
    // No environment, credentials, previous exports, release, or English mirror.
    return assets.has(file) || file === fixture ||
        /^(frontend|src)\/[\w.-]+\.(?:js|json|html)$/.test(file) ||
        generators.has(file) ||
        /^mahler-search-app\/(?!dic\.html$)[\w-]+\.html$/.test(file) ||
        /^mahler-search-app\/(?:js|css)\/[\w.-]+\.(?:js|css)$/.test(file) ||
        /^mahler-search-app\/images\/score-pages\/[\w-]+\/[\w.-]+\.png$/.test(file);
}

function sources() {
    const listing = spawnSync('git', ['ls-files', '--cached', '-z'], { cwd: root, encoding: 'utf8' });
    assert.equal(listing.status, 0, 'Cannot identify tracked inputs');
    const files = listing.stdout.split('\0').filter(isInput).sort();
    assert(files.includes(fixture) && files.includes('scripts/cloud-compare.js'), 'Missing comparison sources');
    assert.equal(new Set(files.map(f => f.toLowerCase())).size, files.length, 'Ambiguous paths');
    return files.map(file => {
        const source = path.join(root, file);
        assert.equal(fs.realpathSync(source), source, 'Linked input');
        assert(fs.lstatSync(source).isFile(), 'Invalid input');
        const bytes = fs.readFileSync(source);
        return [file, file.endsWith('.png') ? bytes : Buffer.from(normalizeText(bytes.toString('utf8')))];
    });
}

function trial(inputs) {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'gmt-compare-')));
    try {
        for (const [file, bytes] of inputs) {
            const target = path.join(dir, file);
            fs.mkdirSync(path.dirname(target), { recursive: true });
            fs.writeFileSync(target, bytes, { flag: 'wx' });
        }
        // No inherited GitHub command files, HOME, NODE_OPTIONS or access tokens.
        const env = { TZ: 'UTC', LANG: 'en_US.UTF-8', TMPDIR: dir, TEMP: dir, TMP: dir };
        if (process.platform === 'win32') env.SystemRoot = process.env.SystemRoot;
        const child = spawnSync(process.execPath, [
            // bilingual.stage inspects every ancestor up to the volume root for links.
            '--experimental-permission', '--allow-fs-read=' + (process.platform === 'linux' ? '/tmp' : '*'),
            '--allow-fs-write=' + dir,
            '--no-warnings', fixture
        ], { cwd: dir, env, encoding: 'utf8', timeout: 120000, windowsHide: true });
        if (child.error) throw child.error;
        if (child.status !== 0) {
            // Never reproduce arbitrary generator output or assertion payloads in hosted logs.
            if (!process.env.GITHUB_ACTIONS) process.stderr.write(child.stderr.slice(0, 1500));
            throw Error('Synthetic generator failed');
        }
        return JSON.parse(child.stdout);
    } finally {
        assert.equal(path.dirname(dir), fs.realpathSync(os.tmpdir()));
        assert(path.basename(dir).startsWith('gmt-compare-'));
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    }
}

function compare() {
    const inputs = sources();
    const sourceHash = sha256(JSON.stringify(inputs.map(([file, bytes]) => [file, sha256(bytes)])));
    const first = trial(inputs);
    const second = trial(inputs);
    assert.deepEqual(first, second, 'The two clean builds differ');
    return { schema: 1, sourceHash, ...first };
}

if (require.main === module) {
    try {
        assert(process.argv.length === 2 || (process.argv.length === 3 && process.argv[2] === '--verify'));
        const result = compare();
        if (process.argv[2] === '--verify') {
            const expected = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/cloud-reference.json'), 'utf8'));
            assert.deepEqual(result, expected, 'Windows reference mismatch');
        }
        console.log(JSON.stringify(result, null, 2));
    } catch (error) {
        if (!process.env.GITHUB_ACTIONS) console.error(error.stack);
        console.error('Cloud comparison failed. No release was requested.');
        process.exitCode = 1;
    }
}
module.exports = { isInput, compare };
