import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { compileGameFile } from '../src/game-file.js';
import { loadNative } from '../scripts/native.mjs';

function load(code) {
  return import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
}

test('compiles named rules and their private dependencies without running the client', async () => {
  const source = `
    const __combatRules = 3, unused = startClient();
    const { speed } = { speed: __combatRules };
    const table = [{ id: 1, speed }];
    export { table as monsters };
    export function hitChance(accuracy, defence) { return accuracy / (accuracy + defence); }
    throw Error('client startup');
  `;
  const result = compileGameFile(source, { sourceVersion: 'fixture' });
  const module = await load(result.code);
  const game = module.gameFile;
  assert.equal(game, module.default);
  assert.equal(game.monsters[0].speed, 3);
  assert.equal(game.hitChance(60, 40), 0.6);
  assert.equal(game.source.sourceVersion, 'fixture');
  assert.equal(game.source.sha256, createHash('sha256').update(source).digest('hex'));
});

test('explicit mapping overrides a named export and failed rules stay isolated', async () => {
  const source = `
    const step = 600;
    export const tickMs = 300;
    const missing = () => window.game;
    export const world = missing();
  `;
  const result = compileGameFile(source, { symbols: { tickMs: 'step', itemTier: 'unknown' } });
  const { gameFile } = await load(result.code);
  assert.equal(gameFile.tickMs, 600);
  assert.equal(result.features.world, false);
  assert.ok(result.diagnostics.some(d => d.feature === 'world' && d.message.includes('window')));
  assert.ok(result.diagnostics.some(d => d.feature === 'itemTier' && d.message.includes('unknown')));
});

test('a version label alone cannot select reviewed declarations or run native replay', () => {
  const source = 'const fo = 1;';
  const result = compileGameFile(source, { sourceVersion: '1.0.1238' });
  assert.equal(result.features.tickMs, false);
  assert.throws(() => loadNative(source), /Unreviewed replay snapshot/);
});

test('invalid mappings are reported before producing the module', () => {
  assert.throws(() => compileGameFile('', { symbols: { monster: 'list' } }), /monster/);
  assert.throws(() => compileGameFile('', { symbols: { tickMs: '' } }), /tickMs/);
});

test('a custom snapshot must not turn a separately populated table into an empty rule', async () => {
  const source = `
    export const tickMs = 600;
    const rows = [];
    rows.push({ id: 1 });
    export const monsters = rows;
    export let world;
    world = { zones: [] };
  `;
  const compiled = compileGameFile(source);
  assert.equal(compiled.features.monsters, false);
  assert.equal(compiled.features.world, false);
  assert.equal((await load(compiled.code)).gameFile.tickMs, 600);
});

test('duplicate var declarations and imports shadowing built-ins are not stand-alone rules', () => {
  const source = `
    import { Math } from './external.js';
    var step = 1;
    var step = 600;
    export { step as tickMs };
    export const rollPlayerDamage = u => Math.floor(u * 6);
  `;
  const compiled = compileGameFile(source);
  assert.equal(compiled.features.tickMs, false);
  assert.equal(compiled.features.rollPlayerDamage, false);
});

test('unrelated startup statements may use the same language built-ins as the rules', async () => {
  const compiled = compileGameFile(`
    export const rollPlayerDamage = x => 1 + Math.floor(x * 4);
    startup(Math.floor(3.4));
  `);
  const { gameFile } = await load(compiled.code);
  assert.equal(gameFile.rollPlayerDamage(0.5), 3);
});
