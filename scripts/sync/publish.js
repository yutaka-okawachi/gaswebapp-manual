const { run, request, delay, sha256, normalizeText, git } = require('./core');
const logger = require('./logger');
function token() {
    if (process.env.GH_TOKEN || process.env.GITHUB_TOKEN) return process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
    const data = run('git', ['credential', 'fill'], { redactError: true, input: 'protocol=https\nhost=github.com\n\n', env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
    const match = data.match(/^password=(.+)$/m);
    if (!match) throw new Error('GitHub 認証が必要です。');
    return match[1].trim();
}
async function api(slug, endpoint, credential) {
    return (await request(`https://api.github.com/repos/${slug}${endpoint}`, {
        headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${credential}` }
    })).json();
}
async function preflight(slug, credential) {
    const repo = await api(slug, '', credential);
    if (!repo.permissions || !repo.permissions.push) throw new Error('GitHub リポジトリへの書き込み権限を確認できません。');
    const pages = await api(slug, '/pages', credential);
    if (!pages.html_url) throw new Error('GitHub Pages の公開URLを確認できません。');
    return pages.html_url.replace(/\/?$/, '/');
}
function validationRun(runs, sha) {
    return runs.filter(run => run.head_sha === sha && ['push', 'workflow_dispatch'].includes(run.event) &&
        run.name === 'Validate site and sync' &&
        String(run.path).split('@')[0] === '.github/workflows/normalize-admin-optout.yml')
        .sort((a, b) => b.id - a.id)[0];
}
function validationState(runs, sha) {
    const candidate = validationRun(runs, sha);
    if (!candidate || candidate.status !== 'completed') return 'pending';
    return candidate.conclusion === 'success' ? 'success' : 'failure';
}
function customDeploymentState(jobs, sha) {
    const job = jobs.find(job => job.name === 'Deploy verified Pages' && job.head_sha === sha);
    if (!job || job.conclusion === 'skipped') return null;
    if (job.status !== 'completed') return 'pending';
    return job.conclusion === 'success' ? 'success' : 'failure';
}
function deploymentState(runs, builds, sha) {
    const candidates = runs.filter(run => run.head_sha === sha && /pages/i.test(`${run.name} ${run.path}`));
    if (candidates.length) {
        const newest = candidates.sort((a, b) => b.id - a.id)[0];
        if (newest.status !== 'completed') return 'pending';
        return newest.conclusion === 'success' ? 'success' : 'failure';
    }
    const build = builds.find(build => build.commit === sha);
    return !build ? 'pending' : build.status === 'built' ? 'success' : build.status === 'errored' ? 'failure' : 'pending';
}
// Keep at most six checks in flight, without waiting for a whole batch.
// On failure stop scheduling, drain in-flight work, then propagate the first error.
async function forEachLimited(entries, limit, check) {
    let next = 0;
    let failure;
    let failed = false;
    async function worker() {
        while (!failed && next < entries.length) {
            const entry = entries[next++];
            try { await check(entry); }
            catch (error) { if (!failed) { failed = true; failure = error; } }
        }
    }
    await Promise.all(Array.from({ length: Math.min(limit, entries.length) }, worker));
    if (failed) throw failure;
}
async function verifyPages(slug, sha, credential, baseUrl, manifest, expectedRun) {
    const deadline = Date.now() + 10 * 60 * 1000;
    let last = '';
    while (Date.now() < deadline) {
        const runs = await api(slug, `/actions/runs?head_sha=${sha}&per_page=100`, credential);
        const list = (runs.workflow_runs || []).filter(r => !expectedRun ||
            (r.id === expectedRun && r.head_branch === 'main' && r.event === 'workflow_dispatch'));
        const validation = validationState(list, sha);
        if (validation === 'failure') throw new Error('最終コミットの GitHub Actions（Validate site and sync）が成功していません。');
        let status;
        if (validation === 'success') {
            const verified = validationRun(list, sha);
            const { jobs } = await api(slug, `/actions/runs/${verified.id}/jobs?per_page=100`, credential);
            status = customDeploymentState(jobs || [], sha);
        }
        if (!status && !expectedRun) {
            let builds = [];
            if (!list.some(run => /pages/i.test(`${run.name} ${run.path}`))) {
                try { builds = await api(slug, '/pages/builds?per_page=20', credential); } catch (_) { /* No legacy builds. */ }
            }
            status = deploymentState(list, builds, sha);
        }
        if (status === 'failure') throw new Error('最終コミットの GitHub Pages 公開に失敗しました。');
        if (status === 'success' && validation === 'success') {
            try {
                const live = await (await request(`${baseUrl}mahler-search-app/release.json?v=${manifest.releaseId}`)).json();
                if (live.releaseId !== manifest.releaseId) throw new Error('公開ファイルの反映待ち');
                // Check all text artifacts and the explicitly approved score image bytes.
                const entries = Object.entries({ ...manifest.hashes, ...manifest.terms?.dictionaryHashes });
                // All derived files were checked before upload. Also probe the legacy redirects and representative entries.
                if (manifest.terms) {
                    if (live.terms?.digest !== manifest.terms.digest) throw new Error('用語別ページの反映待ち');
                    entries.push(...Object.entries(manifest.terms.samples));
                }
                await forEachLimited(entries, 6, async ([file, hash]) => {
                        const response = await request(`${baseUrl}${file}?v=${manifest.releaseId}`);
                        if (/^mahler-search-app\/images\/score-pages\/.+\.(?:png|webp|jpg)$/.test(file)) {
                            if (sha256(Buffer.from(await response.arrayBuffer())) !== hash) throw new Error(`公開画像が不一致: ${file}`);
                            return;
                        }
                        const text = await response.text();
                        if (sha256(normalizeText(text)) !== hash) throw new Error(`公開内容が不一致: ${file}`);
                        if (file.endsWith('.json')) JSON.parse(text);
                });
                if ((await api(slug, '/git/ref/heads/main', credential)).object.sha !== sha) throw new Error('検証中に main が更新されました。再実行してください。');
                return;
            } catch (e) { last = e.message; }
        }
        logger.wait(`Pages と GitHub Actions の確認を継続中…${last ? ' (' + last + ')' : ''}`);
        await delay(10000);
    }
    throw new Error(`公開確認がタイムアウトしました。再実行で確認を再開します。${last}`);
}
function push(commit) {
    if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(commit)) throw new Error('Expected a full verified Git commit');
    git('push', 'origin', commit + ':refs/heads/main');
}
module.exports = { token, preflight, deploymentState, validationState, customDeploymentState, verifyPages, push };
