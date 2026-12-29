import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { fill, prepared } from '../connector/tiles';

// The guide of the agent (skills/coconut): what it tells an agent to send is what a company takes.
const SKILL = resolve(import.meta.dirname, '../../skills/coconut/references');
const read = (path: string) => readFileSync(path, 'utf8');

test('each widget type of the guide is a tile that a company takes, with every value named', () => {
  const [index, ...sections] = read(resolve(SKILL, 'widget-types.md')).split('\n### ');
  const shape: Record<string, string[]> = { Number: ['bars', 'before', 'delta'], Headline: ['note', 'text'], Breakdown: ['parts', 'unit'], Queue: ['rows', 'tasks'], Status: ['parts', 'tone'],
    Progress: ['level', 'parts', 'unit'], Feed: ['rows'], Gauge: ['level', 'parts', 'unit'], Comparison: ['note_tone', 'parts'] };
  assert.deepEqual(sections.map((one) => one.split('\n')[0]), Object.keys(shape));
  for (const section of sections) {
    const name = section.split('\n')[0], widget = JSON.parse(/```json\n([^]*?)\n```/.exec(section)![1]), { template, display } = prepared(widget), [tile, ...more] = display!.tiles;
    assert.ok(template && index.includes(`(#${name.toLowerCase()})`), name);
    assert.deepEqual(more, [], name);
    for (const field of shape[name]) assert.ok(tile[field], `${name}: ${field}`);
    for (const size of ['Small', 'Medium|medium', 'Large|large']) assert.match(section, new RegExp(`- .*(${size}).*:`), name);
    assert.doesNotMatch(JSON.stringify(display), /\{\{/, name);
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
    assert.ok(Object.keys(widget).every((key) => ['title', 'content', 'data'].includes(key)), name);
    assert.ok(prepared(widget).template, `${name}: the display has no named value`);
    assert.deepEqual(Object.keys(printed).sort(), Object.keys(widget.data).sort(), name);
    fill(widget.content, printed);
    assert.ok(found.Script.includes('WEBHOOK') || found.Script.includes('set_data'), name);
    for (const value of Object.keys(printed)) assert.ok(found.Script.includes(value), `${name}: ${value}`);
  }
});

test('no guide sets a deadline in the first save: the widget would hide that nothing updates it', () => {
  const guides = readdirSync(resolve(SKILL, '..'), { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.md')).map((name) => resolve(SKILL, '..', name));
  const saves = [...guides, resolve(SKILL, '../../../docs/mcp.md')].flatMap((path) => [...read(path).matchAll(/```json\n([^]*?)\n```/g)].map(([, text]) => text)).filter((text) => text.includes('"content"'));
  assert.ok(saves.length > 20);
  for (const text of saves) assert.doesNotMatch(text, /data_minutes/);
});

test('the index names each example', () => {
  const index = read(resolve(SKILL, 'examples.md'));
  for (const name of readdirSync(resolve(SKILL, 'examples'))) assert.ok(index.includes(`examples/${name}`), name);
});
