import { extractDeclarations } from '../src/game-file.js';

// Additional declarations for local verification only. Columns are 1.0.1237 and 1.0.1238.
const replay = {
  globals: ['BigInt', 'structuredClone', 'console', 'Intl', 'globalThis'],
  initializers: ['UTo.prototype=Object.prototype', 'BRo.prototype=Object.prototype'],
  rules: {
    levelXp: ['Hs', 'Gs'],
    createPlayer: ['ylo', '_lo'],
    createContext: ['Zgo', 'Dbo'],
    accuracy: ['D1', 'Lk'],
    attackProgressPerTick: ['lu', 'mu'],
    baseAttackTicks: ['Jh', 'tc'],
    maxHit: ['ru', 'pu'],
    evasion: ['Pf', 'Qf'],
    armourMultiplier: ['cj', 'Dj'],
    style: ['hc', 'dc'],
    combatXpMultipliers: ['O4o', 'CCo'],
    fightZone: ['Fce', 'Ode'],
    tick: ['gqo', 'cWo'],
    startFight: ['rS', 'gS'],
    preparedPlayer: ['Nqo', 'WWo'],
    strideSpeed: ['YWo', 'k6o'],
    maxHp: ['os', 'es'],
    foodHealing: ['WZ', 'doo'],
    damageReduction: ['I8', 'hP'],
    foodLimit: ['t5', 'y5'],
  },
};

export function loadNative(source) {
  const { body, object, diagnostics } = extractDeclarations(source, {}, replay);
  if (diagnostics.length) throw Error(diagnostics.map(entry => entry.message).join('\n'));
  // Mirror the browser defaults without exposing Node's process environment to game flags.
  const load = Function('globalThis', '"use strict";\n' + body + '\nreturn ' + object + ';');
  return load(Object.freeze({}));
}
