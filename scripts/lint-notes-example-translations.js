#!/usr/bin/env node
'use strict';

// Read-only, report-only check for the generated English dictionary. Same German
// and work can still have legitimate edition differences: never select a winner.
const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_FILE = path.resolve(__dirname, '../en/mahler-search-app/data/dic_notes.json');
const MIN_GERMAN_LENGTH = 35;

function normalizedSpace(text) {
  return text.normalize('NFC').trim().replace(/\s+/gu, ' ');
}

function englishKey(text) {
  let key = normalizedSpace(text.replace(/\[\[nolink:([^\]\r\n]+)\]\]/gu, '$1'));
  const quotes = { '“': '”', '‘': '’', '"': '"' };
  if (key.length >= 2 && quotes[key[0]] === key.at(-1)) key = key.slice(1, -1).trim();
  return key;
}

function scanNotes(rows) {
  if (!Array.isArray(rows)) throw new TypeError('Expected an array of dictionary entries.');
  const groups = new Map();
  for (const [zeroIndex, row] of rows.entries()) {
    const entryIndex = zeroIndex + 1;
    if (!Array.isArray(row) || typeof row[0] !== 'string' || typeof row[1] !== 'string') {
      throw new TypeError('Entry ' + entryIndex + ' must start with [headword, English body].');
    }
    const [headword, body] = row;
    const lines = body.split(/\r\n|[\n\r]/u);
    for (let i = 0; i + 2 < lines.length; i++) {
      const [deLine, enLine, workLine] = lines.slice(i, i + 3);
      if (!deLine.startsWith('German:') || !enLine.startsWith('English:')) continue;
      const german = normalizedSpace(deLine.slice('German:'.length));
      const english = enLine.slice('English:'.length).trim();
      const work = normalizedSpace(workLine);
      // Skip labels/headers when there is no immediately adjacent work line.
      if (german.length < MIN_GERMAN_LENGTH || !english || !work ||
          /^(?:\[|【|〖|\(|German:|English:|https?:)/u.test(work)) continue;
      const key = JSON.stringify([german, work]);
      if (!groups.has(key)) groups.set(key, { german, work, entries: [] });
      groups.get(key).entries.push({ entry_index: entryIndex, headword, english });
    }
  }
  return [...groups.values()].filter(
    ({ entries }) => new Set(entries.map(({ english }) => englishKey(english))).size > 1
  );
}

function main(args = process.argv.slice(2)) {
  if (args.length === 1 && ['-h', '--help'].includes(args[0])) {
    console.log('Usage: node scripts/lint-notes-example-translations.js [notes-json-path]');
    console.log('Reports candidates only; entry_index is the 1-based JSON entry position, not a Sheets row.');
    return 0;
  }
  if (args.length > 1) {
    console.error('Expected at most one dictionary JSON path.');
    return 2;
  }
  try {
    const input = fs.readFileSync(args[0] ?? DEFAULT_FILE, 'utf8').replace(/^\uFEFF/u, '');
    const warnings = scanNotes(JSON.parse(input));
    console.log(JSON.stringify({ warning_count: warnings.length, warnings }, null, 2));
    return 0;
  } catch (err) {
    console.error('Cannot read Notes JSON: ' + err.message);
    return 2;
  }
}

module.exports = { scanNotes, main };
if (require.main === module) process.exitCode = main();
