'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { scanNotes } = require('./lint-notes-example-translations.js');

const german = 'Dieser ganze Zwiegesang fast durchgehends im Charakter eines zärtlichen Mezza voce.';
const work = 'Der Rosenkavalier, Op. 59 / TrV 227';
const entry = (headword, de, en, label = work) =>
  [headword, ['German: ' + de, 'English: ' + en, label].join('\n'), 'RS'];

test('same German and work with differing English is a warning', () => {
  const warnings = scanNotes([
    entry('besonders', german, 'The whole duet should be tender.'),
    entry('fast', german, 'Sing the duet tenderly.'),
  ]);
  assert.equal(warnings.length, 1);
  assert.deepEqual(warnings[0].entries.map(row => row.entry_index), [1, 2]);
  assert.deepEqual(warnings[0].entries.map(row => row.headword), ['besonders', 'fast']);
  assert.equal(warnings[0].work, work);
});

test('aligned English ignores wrapping quotes and nolink markup', () => {
  assert.deepEqual(scanNotes([
    entry('besonders', german, '“Sing the duet [[nolink:tenderly]].”'),
    entry('fast', german, 'Sing the duet tenderly.'),
  ]), []);
});

test('different work names or missing work lines are not compared', () => {
  assert.deepEqual(scanNotes([
    entry('besonders', german, 'Speak softly.'),
    entry('fast', german, 'Sing softly.', 'Parsifal, WWV 111'),
    entry('fast', german, 'Sing animatedly.', '[RW: Oper]'),
    entry('fast', german, 'Sing animatedly.', ''),
  ]), []);
});

test('preserves substantive German differences, ignores NFC and spacing differences', () => {
  assert.deepEqual(scanNotes([
    entry('besonders', german, 'Speak softly.'),
    entry('fast', german.replace('zärtlichen', 'traurigen'), 'Sing sadly.'),
  ]), []);
  assert.equal(scanNotes([
    entry('besonders', german, 'Speak softly.'),
    entry('fast', german.normalize('NFD').replace(' fast ', '  fast '), 'Sing softly.'),
  ]).length, 1);
});

test('rejects inputs that are not arrays of dictionary records', () => {
  assert.throws(() => scanNotes({ entries: [] }), /Expected an array/u);
  assert.throws(() => scanNotes([['headword']]), /Entry 1/u);
});
