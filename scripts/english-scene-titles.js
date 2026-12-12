'use strict';

// Translate display metadata only. The source work/act/scene codes remain unchanged.
const normalizeCode = value => String(value ?? '').trim().toLowerCase();
const sceneKey = row => JSON.stringify([row.Oper, row.Aufzug, row.Szene].map(normalizeCode));

function translateSceneTitle(value) {
    const title = String(value ?? '').trim();
    const standalone = {
        'プロローグ': 'Prologue', 'オペラ': 'Opera', '前奏曲': 'Prelude',
        '導入部': 'Introduction', 'フィナーレ': 'Finale', '補遺': 'Appendix',
        '全1幕': 'Entire work', '全一幕': 'Entire work'
    };
    if (Object.hasOwn(standalone, title)) return standalone[title];
    let match = title.match(/^第(\d+)幕(?:第(\d+)場|(前奏曲|導入部|フィナーレ|最終場))?$/);
    if (match) {
        const section = { '前奏曲': 'Prelude', '導入部': 'Introduction', 'フィナーレ': 'Finale', '最終場': 'Final Scene' };
        return 'Act ' + match[1] + (match[2] ? ', Scene ' + match[2] : match[3] ?
            (match[3] === '最終場' ? ', ' : ' ') + section[match[3]] : '');
    }
    match = title.match(/^第(\d+)場$/);
    if (match) return 'Scene ' + match[1];
    match = title.match(/^Paris version への p\.(\d+) からの接続部分$/);
    if (match) return 'Transition to the Paris version from p. ' + match[1];
    return null;
}

function createSceneTitles(rows, corpus, warnings = []) {
    const titles = new Map(), warned = new Set();
    const warn = (reason, key) => {
        const message = `${corpus}: ${reason}: ${key}`;
        if (!warned.has(message)) { warned.add(message); warnings.push(message); }
    };
    for (const row of rows) {
        const key = sceneKey(row), title = translateSceneTitle(row['日本語']);
        if (titles.has(key) && titles.get(key) !== title) throw Error(`${corpus}: conflicting scene titles: ${key}`);
        titles.set(key, title);
        if (title === null) warn('Unrecognized Japanese scene title', key);
    }
    return row => {
        const key = sceneKey(row);
        if (titles.has(key)) return titles.get(key) ?? 'Section title unavailable';
        warn('Scene key missing from structure metadata', key);
        // Known existing RW orphan: Act II introduction. Do not add or change any source row.
        if (corpus === 'RW' && key === JSON.stringify(['tristan', '2', 'einleitung'])) return 'Act 2 Introduction';
        // Numeric-only fallback for incomplete metadata; never prefix arbitrary section codes.
        const act = normalizeCode(row.Aufzug), scene = normalizeCode(row.Szene);
        if ((act || scene) && (!act || /^\d+$/.test(act)) && (!scene || /^\d+$/.test(scene))) {
            return [act ? 'Act ' + act : '', scene ? 'Scene ' + scene : ''].filter(Boolean).join(', ');
        }
        return 'Section title unavailable';
    };
}

module.exports = { sceneKey, translateSceneTitle, createSceneTitles };
