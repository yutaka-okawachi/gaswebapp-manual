'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const g = require('./sync/git');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'sync-staged-data-'));
try {
    for (const scenario of ['precommit', 'postcommit', 'changed-file', 'changed-commit', 'changed-message']) {
        const cwd = path.join(temp, scenario);
        fs.mkdirSync(cwd);
        const runGit = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore','pipe','pipe'] }).trimEnd();
        const getChanged = () => g.parseStatus(runGit('status', '--porcelain=v1','-z','--untracked-files=all'));
        const opts = { runGit, getChanged, directory: cwd };
        const file = path.join(cwd, 'index.html');
        const msg = '同期: fixture';
        runGit('init', '-q', '-b', 'main');
        runGit('config', 'user.name', 'Fixture');
        runGit('config', 'user.email', 'fixture@example.invalid');
        runGit('config', 'commit.gpgSign', 'false');
        fs.writeFileSync(file, 'base\n');
        runGit('add', 'index.html');
        runGit('commit', '-m', 'base');
        const parent = runGit('rev-parse','HEAD');
        fs.writeFileSync(file, 'dictionary candidate\n');
        const candidate = g.captureCandidate(opts);
        const journal = path.join(cwd, '.git', 'test-fixture-journal.json');
        const onStaged = staged => {
            fs.writeFileSync(journal, JSON.stringify(staged));
            if (scenario !== 'postcommit') throw Error('interrupted before commit');
        };
        if (scenario === 'postcommit') g.commitChanges(msg, candidate, { ...opts, onStaged });
        else assert.throws(() => g.commitChanges(msg, candidate, { ...opts, onStaged }), /interrupted/);
        const saved = JSON.parse(fs.readFileSync(journal,'utf8'));
        if (scenario === 'changed-file') fs.appendFileSync(file, 'unrelated edit\n');
        if (scenario === 'changed-commit') {
            fs.writeFileSync(file, 'different tree\n');
            runGit('add', 'index.html');
            runGit('commit', '-m', 'unrelated commit');
        }
        if (scenario === 'changed-message') runGit('commit', '-m', 'unrelated commit message');
        const before = runGit('rev-parse','HEAD');
        if (scenario.startsWith('changed-')) {
            const text = fs.readFileSync(file,'utf8');
            assert.throws(() => g.resumeStagedData(saved, msg, opts), /ローカル変更/);
            assert.equal(runGit('rev-parse','HEAD'),before);
            assert.equal(fs.readFileSync(file,'utf8'),text);
        } else {
            const commit = g.resumeStagedData(saved, msg, opts);
            assert.equal(runGit('rev-list','--count',parent + '..HEAD'),'1');
            assert.equal(runGit('rev-parse',commit+'^{tree}'),saved.index);
            assert.equal(fs.readFileSync(file,'utf8'),'dictionary candidate\n');
            if (scenario === 'postcommit') assert.equal(commit,before);
        }
    }
    console.log('DataOnly staged journal: native Git pre/postcommit recovery and unrelated-change refusal passed.');
} finally {
    fs.rmSync(temp, { recursive: true, force: true });
}
