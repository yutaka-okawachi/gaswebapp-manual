const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { root, sha256, normalizeText } = require('./sync/core');
const { publicFiles } = require('./sync/artifacts');
const { assertReleaseManifest } = require('./sync/bilingual');
const releasePath = 'mahler-search-app/release.json';
const legacyAssets = ['apple-touch-icon.png', 'favicon.png', 'favicon_original.png', 'ogp.png',
    'google34b939d4db375916.html', 'indexnow.txt'];

function read(directory, relative) {
    const file = path.join(directory, relative);
    assert(fs.lstatSync(file).isFile(), 'Not a regular Pages file: ' + relative);
    return fs.readFileSync(file);
}
function verifyArtifact(directory, original = read(root, releasePath), published = false) {
    const manifest = JSON.parse(original);
    assertReleaseManifest(manifest);
    assert.deepEqual(Object.keys(manifest.hashes).sort(), publicFiles(), 'Missing or unexpected release manifest paths');
    assert.equal(manifest.releaseId, sha256(JSON.stringify(manifest.terms ? { hashes: manifest.hashes, terms: manifest.terms } : manifest.hashes)), 'Wrong release ID');
    assert.deepEqual(read(directory, releasePath), original, 'Built release manifest differs from the checkout');
    // The Jekyll input and the published accordion have separate, precomputed hashes.
    const hashes = published ? { ...manifest.hashes, ...manifest.terms.dictionaryHashes } : manifest.hashes;
    for (const [file, hash] of Object.entries(hashes)) {
        const bytes = read(directory, file);
        const text = !file.startsWith('mahler-search-app/images/score-pages/');
        assert.equal(sha256(text ? normalizeText(bytes.toString('utf8')) : bytes), hash, 'Pages file differs: ' + file);
    }
    for (const file of legacyAssets) assert.deepEqual(read(directory, file), read(root, file), 'Pages asset differs: ' + file);
    for (const dir of ['.git', '.sync-state', 'frontend', 'scripts', 'src', 'manuals']) {
        assert(!fs.existsSync(path.join(directory, dir)), 'Non-public directory in Pages artifact: ' + dir);
    }
    return Object.keys(manifest.hashes).length + legacyAssets.length + 1;
}
// Materialize only after validating the complete Jekyll output against the sync receipt.
function packagePages(directory) {
    const count = verifyArtifact(directory);
    const manifest = JSON.parse(read(directory, releasePath));
    const generator = require('./term-pages');
    const sources = generator.dictionaries();
    const sitemap = normalizeText(read(directory, 'sitemap.xml').toString('utf8'));
    assert.equal(generator.termSitemap(sitemap, sources), sitemap, 'Stale term sitemap');
    assert(manifest.terms, 'Missing term receipt');
    // Jekyll runs in a container. Its output directories can be owned by a
    // different UID. Assemble in a fresh sibling owned by the Actions runner.
    const target = path.resolve(directory);
    const stage = fs.mkdtempSync(path.join(path.dirname(target), '.pages-build-'));
    fs.cpSync(target, stage, {
        recursive: true,
        filter(file) {
            const stat = fs.lstatSync(file);
            assert(stat.isDirectory() || stat.isFile(), 'Unexpected Pages input type: ' + file);
            return true;
        }
    });
    const built = generator.buildTerms(sources, stage);
    assert.deepEqual(built, manifest.terms, 'Derived pages differ from sync-data');
    assert.equal(verifyArtifact(stage, undefined, true), count);
    // GSC filename trial: keep both URLs byte-identical on every Pages deployment.
    const alias = 'sitemap-musik.xml';
    fs.copyFileSync(path.join(stage, 'sitemap.xml'), path.join(stage, alias), fs.constants.COPYFILE_EXCL);
    assert.deepEqual(read(stage, alias), read(stage, 'sitemap.xml'), 'Sitemap alias differs from sitemap.xml');
    // Only _site is uploaded. Keep the original alongside it until runner cleanup.
    const original = stage + '-original';
    fs.renameSync(target, original);
    try {
        fs.renameSync(stage, target);
    } catch (error) {
        fs.renameSync(original, target);
        throw error;
    }
    return count + built.count + built.detailCount + 1;
}
if (require.main === module) {
    if (process.argv.length !== 3 || process.argv[2] !== '_site') throw new Error('Usage: node scripts/verify-pages-artifact.js _site');
    console.log('Verified Pages artifact files: ' + packagePages(path.resolve(process.argv[2])));
}
module.exports = { packagePages, verifyArtifact, releasePath, legacyAssets };

