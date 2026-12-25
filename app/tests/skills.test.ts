import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { fill, prepared } from '../connector/tiles';

// The guide of the agent (skills/coconut): what it tells an agent to send is what a company takes.
const SKILL = resolve(import.meta.dirname, '../../skills/coconut/references');
const read = (path: string) => readFileSync(path, 'utf8');

test('each widget type of the guide takes the values that its section gives', () => {
  const sections = read(resolve(SKILL, 'widget-types.md')).split('\n### ').slice(1);
  const samples = Object.fromEntries(sections.map((section) => [
    section.split('\n')[0].toLowerCase(), JSON.parse(/```json\n([^]*?)\n```/.exec(section)![1])]));
  const pages = readdirSync(resolve(SKILL, 'widget-types')).filter((name) => name.endsWith('.html')).map((name) => name.slice(0, -5));
  assert.deepEqual(Object.keys(samples).sort(), pages.sort());
  for (const [name, data] of Object.entries(samples)) {
    const page = read(resolve(SKILL, 'widget-types', `${name}.html`));
    assert.doesNotMatch(page, /<script|https?:\/\/|url\(|@import/i, name);
    assert.doesNotMatch(fill(page, data).html!, /\{\{/, name);
  }
});

test('each example is a widget that its script can fill', () => {
  const folder = resolve(SKILL, 'examples');
  const files = readdirSync(folder).filter((name) => name.endsWith('.md') && read(resolve(folder, name)).includes('## Widget'));
  assert.ok(files.length >= 9);
  for (const name of files) {
    const found = Object.fromEntries([...read(resolve(folder, name)).matchAll(/^## (\w[\w ]*)\n(?:.*?\n)?```(\w+)\n([^]*?)\n```/gms)]
      .map(([, title, , body]) => [title, body]));
    assert.deepEqual(Object.keys(found).sort(), ['Prints', 'Script', 'Widget'], name);
    const widget = JSON.parse(found.Widget), printed = JSON.parse(found.Prints);
    assert.ok(Object.keys(widget).every((key) => ['title', 'content', 'data', 'data_minutes'].includes(key)), name);
    assert.ok(prepared(widget).template, `${name}: the display has no named value`);
    assert.deepEqual(Object.keys(printed).sort(), Object.keys(widget.data).sort(), name);
    fill(widget.content, printed);
    assert.ok(found.Script.includes('WEBHOOK') || found.Script.includes('set_data'), name);
    for (const value of Object.keys(printed)) assert.ok(found.Script.includes(value), `${name}: ${value}`);
  }
});

test('the index names each example', () => {
  const index = read(resolve(SKILL, 'examples.md'));
  for (const name of readdirSync(resolve(SKILL, 'examples'))) assert.ok(index.includes(`examples/${name}`), name);
});
