import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

test('the offline tarball compiles game rules and estimates a fight in an isolated consumer', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'dvi-combat-consumer-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const run = (cmd, args) => execFileSync(cmd, args, { cwd, encoding: 'utf8', windowsHide: true, timeout: 30000 });
  const npm = (...args) => {
    args.push('--offline', '--ignore-scripts', '--cache', join(cwd, 'cache'));
    if (process.platform !== 'win32') return run('npm', args);
    const cli = join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
    return run(process.execPath, [cli, ...args]);
  };

  const root = fileURLToPath(new URL('../', import.meta.url));
  const [packed] = JSON.parse(npm('pack', root, '--json'));
  for (const { path } of packed.files) {
    assert.match(path, /^(package\.json|README\.md|LICENSE|NOTICE\.md|src\/[\w-]+\.js)$/);
    assert.doesNotMatch(path, /^src\/(upstream|game-original|generated-game)/);
  }

  // Archive installed parser dependencies directly to avoid running their prepare scripts.
  const dependencies = { [packed.name]: 'file:./' + packed.filename };
  function archiveDependencies(manifest) {
    const pkg = JSON.parse(readFileSync(manifest, 'utf8'));
    for (const name of Object.keys(pkg.dependencies ?? {})) {
      if (dependencies[name]) continue;
      const child = createRequire(manifest).resolve(name + '/package.json');
      const folder = dirname(child);
      const archive = name.replace('/', '-') + '.tgz';
      run('tar', ['-czf', archive, '-C', dirname(folder), basename(folder)]);
      dependencies[name] = 'file:./' + archive;
      archiveDependencies(child);
    }
  }
  archiveDependencies(join(root, 'package.json'));
  writeFileSync(join(cwd, 'package.json'), JSON.stringify({ private: true, dependencies }));
  npm('install', '--no-audit', '--no-fund');
  run(process.execPath, ['--input-type=module', '--eval', `
    import assert from 'node:assert/strict';
    import { createCombatModel } from '@dvi-lab/combat-model';
    import { compileGameFile } from '@dvi-lab/combat-model/game-file';
    const { code } = compileGameFile(
      'export const tickMs = 600, monsters = [{ id: 1, hp: 4, defence: 0 }];' +
      'export const hitChance = (a, b) => a / (a + b), rollPlayerDamage = (u, max) => max;'
    );
    const { gameFile } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
    const combat = { accuracy: 10, armourMultiplier: 1, maxHit: 2, baseAttackTicks: 2, attackProgressPerTick: 1000 };
    const result = createCombatModel(gameFile).estimateCombatRate({ character: { combat }, task: { monsterId: 1 } });
    assert.equal(result.secondsPerKill, 4.8);
  `]);
});
