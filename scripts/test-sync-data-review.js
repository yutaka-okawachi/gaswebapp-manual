const assert = require('node:assert/strict');
const { classifyReview, validateDataCandidate } = require('./sync/data-review');
const { sha256 } = require('./sync/core');
const commit = 'c'.repeat(40);
const base = 'a'.repeat(40);
const branch = 'sync-data-review/' + commit;
const path = '.github/workflows/normalize-admin-optout.yml';
const artifact = 'en/mahler-search-app/data/dic_notes.json';
const manifest = { releaseId: 'release', hashes: { [artifact]: sha256('[]\n') } };
const run = (id, conclusion, extra = {}) => ({
    id, conclusion, name: 'Validate site and sync', status: 'completed',
    head_branch: branch, head_sha: commit, path, event: 'workflow_dispatch', ...extra
});
const input = { slug:'owner/repo', credential:'mock', commit, base, manifest };

function fixture({before=[], after=[run(5,'success')], diff='M\t'+artifact, mainMoves=false, wrongBranch=false, wrongBlob=false}={}) {
    let dispatched = false, mains=0;
    const operations=[];
    const deps = {
        attempts: 2,
        delay: async () => {},
        readCommit: file => file === 'mahler-search-app/release.json' ? JSON.stringify(manifest) : wrongBlob ? '{}' : '[]\n',
        git: (...args) => {
            if(args[0]==='rev-list') return commit+' '+base;
            if(args[0]==='diff') return diff;
            if(args[0]==='show') return 'python3 scripts/offline-check.py node scripts/check-local.js';
            if(args[0]==='push') { operations.push(args); return ''; }
            throw Error('unexpected git op');
        },
        request: async (url, opt) => {
            assert.equal(new URL(url).hostname, 'api.github.com');
            assert.equal(opt.redirect,'error');
            const endpoint=new URL(url).pathname;
            if(endpoint.endsWith('/heads/main')) return { json: async () => ({object:{sha:++mains>1 && mainMoves ? 'b'.repeat(40) : base}}) };
            if(endpoint.includes('/git/ref/heads/')) return {json:async()=>({object:{sha:wrongBranch?base:commit}})};
            if(endpoint.endsWith('/actions/runs')) return {json:async()=>({workflow_runs:dispatched?after:before})};
            if(endpoint.endsWith('/dispatches')) {
                assert.deepEqual(JSON.parse(opt.body),{ref:branch}); operations.push(['dispatch']); dispatched=true;return {};
            }
            throw Error('unexpected endpoint');
        }
    };
    return { operations, deps };
}
(async () => {
    assert.equal(classifyReview([run(5,'success',{event:'push'})],commit,branch),'pending');
    assert.equal(classifyReview([run(5,'success',{head_branch:'main'})],commit,branch),'pending');
    assert.equal(classifyReview([run(1,'success'),run(5,'failure')],commit,branch),'failure');
    let f=fixture();
    await validateDataCandidate(input,f.deps);
    assert.deepEqual(f.operations,[['push','origin',commit+':refs/heads/'+branch],['dispatch']]);
    f=fixture({before:[run(1,'success')]});
    await validateDataCandidate(input,f.deps); assert.deepEqual(f.operations,[]);
    for(const diff of ['M\tscripts/sync/main.js','A\t'+artifact,'D\t'+artifact,'M\t.env']) {
        f=fixture({diff});
        await assert.rejects(validateDataCandidate(input,f.deps),/公開用データ以外/);
        assert.deepEqual(f.operations,[]);
    }
    f=fixture({wrongBlob:true});
    await assert.rejects(validateDataCandidate(input,f.deps),/公開ファイルが一致/);
    assert.deepEqual(f.operations,[]);
    f=fixture({mainMoves:true});
    await assert.rejects(validateDataCandidate(input,f.deps),/main が変更/);
    f=fixture({wrongBranch:true});
    await assert.rejects(validateDataCandidate(input,f.deps),/検証ブランチ/);
    assert.equal(f.operations.length,1);
    f=fixture({before:[run(1,'failure')], after:[run(1,'failure')]});
    await assert.rejects(validateDataCandidate(input,f.deps),/結果待ち/);
    f=fixture({after:[run(5,'failure')]});
    await assert.rejects(validateDataCandidate(input,f.deps),/テストが失敗/);
    console.log('offline pre-publication DataOnly verification: OK');
})().catch(e=>{console.error(e);process.exitCode=1;});
