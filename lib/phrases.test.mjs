import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import ts from 'typescript';

// Every tr('…') and tr`…` on a screen has its Hindi, with only blanks the English has.
const { phrases } = JSON.parse(readFileSync(new URL('../locales/hi.json', import.meta.url), 'utf8'));
const blanks = (text) => new Set(text.match(/\{\d+\}/g) || []);

function phrasesIn(file) {
  const found = [];
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, false, ts.ScriptKind.JSX);
  (function visit(node) {
    if (ts.isCallExpression(node) && node.expression.escapedText === 'tr' && ts.isStringLiteralLike(node.arguments[0])) found.push(node.arguments[0].text);
    if (ts.isTaggedTemplateExpression(node) && node.tag.escapedText === 'tr') {
      const { head, templateSpans = [], text = head?.text } = node.template;
      found.push(templateSpans.reduce((all, span, i) => `${all}{${i}}${span.literal.text}`, text));
    }
    ts.forEachChild(node, visit);
  })(source);
  return found.map((text) => text.trim());
}

test('every phrase on screen has its Hindi', () => {
  const files = ['../app/stock/', '../components/stock/'].map((dir) => new URL(dir, import.meta.url).pathname)
    .flatMap((dir) => readdirSync(dir, { recursive: true }).filter((name) => /\.jsx?$/.test(name)).map((name) => dir + name));
  const used = files.flatMap(phrasesIn);
  assert.ok(used.length > 500);
  assert.deepEqual([...new Set(used)].filter((text) => !phrases[text]), []);
  for (const [english, hindi] of Object.entries(phrases)) {
    for (const blank of blanks(hindi)) assert.ok(blanks(english).has(blank), `${english} → ${hindi}`);
  }
});
