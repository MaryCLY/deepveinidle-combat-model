import { createHash } from 'node:crypto';
import { parse } from 'acorn';
import { analyze } from 'eslint-scope';

const snapshots = [
  {
    sourceVersion: '1.0.1237',
    sourceUrl: 'https://deepveinidle.com/assets/index-r1-pbHXEGqN.js',
    sha256: '5fe8e7619f4eeab5eca9f68aadf58f03068ec77399b7ded3820f77f45304059d',
  },
  {
    sourceVersion: '1.0.1238',
    sourceUrl: 'https://deepveinidle.com/assets/index-BTjbPuTo.js',
    sha256: '490770fee8999086fb53657db0531b24ad7ccab44b1f208b017d54cfb8530b5d',
  },
];

// Columns follow the snapshots above. A caller-supplied version never selects a column.
const rules = {
  tickMs: ['tR', 'fo'],
  monsters: ['Kl', '_l'],
  hitChance: ['iu', 'fu'],
  rollPlayerDamage: ['Xhe', 'cde'],
  rollMonsterDamage: ['Yce', 'Pde'],
  secondaryXp: ['U4o', 'BCo'],
  rarityThresholds: ['Ti', 'Ci'],
  withRarity: ['ne', 'ne'],
  combatPetItem: ['zTo', 'qRo'],
  combatPetChance: ['$R', 'jR'],
  voidShardChance: ['yce', 'Cde'],
  voidShardQuantity: ['kce', 'Bde'],
  voidShardItemId: ['yh', 'Hh'],
  mountChance: ['Hhe', 'Lce'],
  mountItemId: ['ow', 'hw'],
  mountRarityThresholds: ['Rb', 'Kb'],
  foodBuff: ['Zx', 'lS'],
  rootedDuration: ['_9', 'pj'],
  potions: ['md', 'vd'],
  itemTier: ['No', 'jo'],
  world: ['J', 'oo'],
  combatTargetTile: ['Nye', 'dke'],
  homeBank: ['WA', 'VA'],
  nearestSite: ['f0e', 'Bke'],
  siteEntrance: ['Ws', 'Ls'],
  walkPath: ['DR', '_R'],
  predictionStartTick: ['vG', 'DG'],
  predictionChunkTicks: ['G5', 'K5'],
  hotSkill: ['L4', 'aC'],
};

const globals = new Set([
  'WeakSet', 'WeakMap', 'Uint8Array', 'Uint16Array', 'Uint32Array', 'Int16Array', 'Int32Array',
  'Float64Array', 'Math', 'Map', 'Set', 'Number', 'Object', 'Array', 'String', 'Error',
  'Date', 'Boolean', 'Infinity', 'undefined', 'NaN', 'JSON', 'RegExp', 'parseInt', 'parseFloat',
]);

function bindingNames(node) {
  if (!node) return [];
  switch (node.type) {
    case 'Identifier': return [node.name];
    case 'ArrayPattern': return node.elements.flatMap(bindingNames);
    case 'ObjectPattern': return node.properties.flatMap(p => bindingNames(p.value ?? p.argument));
    case 'RestElement': return bindingNames(node.argument);
    case 'AssignmentPattern': return bindingNames(node.left);
    default: return [];
  }
}

function indexSource(source, initializer, reviewed) {
  const ast = parse(source, { ecmaVersion: 'latest', sourceType: 'module', ranges: true });
  const declarations = new Map();
  const exports = new Map();
  const external = new Set(), referenced = new Set();
  let setup;
  for (const statement of ast.body) {
    if (initializer && statement.type === 'ExpressionStatement') {
      const { start, end } = statement.expression;
      if (source.slice(start, end) === initializer) setup = { start, node: statement, text: initializer + ';' };
    }
    if (statement.type === 'ImportDeclaration') {
      for (const spec of statement.specifiers) external.add(spec.local.name);
      continue;
    }
    const named = statement.type === 'ExportNamedDeclaration';
    if (named && !statement.source) {
      for (const spec of statement.specifiers) exports.set(spec.exported.name ?? spec.exported.value, spec.local.name);
    }
    const node = named || statement.type === 'ExportDefaultDeclaration' ? statement.declaration : statement;
    if (!node) continue;
    const variable = node.type === 'VariableDeclaration';
    if (!variable && node.type !== 'FunctionDeclaration' && node.type !== 'ClassDeclaration') {
      // A standalone expression can populate a table or replace a binding.
      // Arbitrary client startup code cannot be included in a rule module.
      if (!reviewed && !named && statement.type !== 'ExportDefaultDeclaration') {
        for (const name of dependencies({ node: statement })) referenced.add(name);
      }
      continue;
    }
    for (const part of variable ? node.declarations : [node]) {
      const entry = {
        start: part.start,
        node: variable ? { ...node, declarations: [part] } : node,
        text: (variable ? node.kind + ' ' : '') + source.slice(part.start, part.end) + ';',
      };
      for (const name of bindingNames(part.id)) {
        if (!reviewed && (declarations.has(name) || (variable && !part.init))) external.add(name);
        declarations.set(name, entry);
        if (named) exports.set(name, name);
      }
    }
  }
  for (const name of referenced) {
    if (declarations.has(name)) external.add(name);
  }
  if (initializer && !setup) throw Error('Missing reviewed replay initializer');
  return { declarations, exports, external, setup };
}

// Only analyze the requested declarations. The full browser client contains unrelated pages.
function dependencies(entry) {
  if (!entry.dependencies) {
    const program = { type: 'Program', sourceType: 'module', body: [entry.node], range: entry.node.range };
    const scope = analyze(program, { ecmaVersion: 2024, sourceType: 'module' });
    entry.dependencies = new Set(scope.globalScope.through.map(ref => ref.identifier.name));
  }
  return entry.dependencies;
}

// Shared with the repository's offline verifier. Only a reviewed snapshot can load replay hooks.
export function extractDeclarations(source, options = {}, replay) {
  if (typeof source !== 'string') throw TypeError('Expected JavaScript source text');
  if (!options || typeof options !== 'object' || Array.isArray(options)) throw TypeError('Invalid options');
  const { sourceVersion, sourceUrl, symbols = {} } = options;
  if (!symbols || typeof symbols !== 'object' || Array.isArray(symbols)) throw TypeError('Invalid symbols');
  for (const [name, symbol] of Object.entries(symbols)) {
    if (!Object.hasOwn(rules, name) || typeof symbol !== 'string' || !symbol) throw Error('Invalid symbol for ' + name);
  }
  const sha256 = createHash('sha256').update(source).digest('hex');
  const column = snapshots.findIndex(entry => entry.sha256 === sha256);
  if (replay && column < 0) throw Error('Unreviewed replay snapshot ' + sha256);
  const metadata = { ...snapshots[column], sha256 };
  for (const [name, value] of Object.entries({ sourceVersion, sourceUrl })) {
    if (value === undefined) continue;
    if (typeof value !== 'string') throw TypeError('Invalid ' + name);
    metadata[name] = value;
  }

  const { declarations, exports, external, setup } = indexSource(source, replay?.initializers[column], column >= 0);
  const selected = new Set(), features = {}, diagnostics = [], members = [];
  for (const [feature, columns] of Object.entries({ ...rules, ...replay?.rules })) {
    const symbol = Object.hasOwn(symbols, feature) ? symbols[feature] : exports.get(feature) ?? columns[column];
    const pending = new Set();
    function collect(name) {
      if (external.has(name)) throw Error('Binding is not self-contained: ' + name);
      const entry = declarations.get(name);
      if (!entry) {
        if (globals.has(name) || replay?.globals.includes(name)) return;
        throw Error('Missing declaration or unsupported dependency ' + name);
      }
      if (pending.has(entry) || selected.has(entry)) return;
      pending.add(entry);
      for (const dependency of dependencies(entry)) collect(dependency);
    }
    try {
      if (!symbol) throw Error('Missing symbol mapping');
      if (!declarations.has(symbol)) throw Error('Missing declaration ' + symbol);
      collect(symbol);
      for (const entry of pending) selected.add(entry);
      members.push(JSON.stringify(feature) + ': ' + symbol);
      features[feature] = true;
    } catch (error) {
      features[feature] = false;
      diagnostics.push({ feature, symbol, message: feature + ': ' + error.message });
    }
  }
  if (setup) selected.add(setup);
  const body = [...selected].sort((a, b) => a.start - b.start).map(entry => entry.text).join('\n');
  members.push('source: ' + JSON.stringify(metadata));
  let name = '__combatRules';
  while (declarations.has(name)) name += '_';
  return { body, name, object: '{\n' + members.join(',\n') + '\n}', source: metadata, features, diagnostics };
}

export function compileGameFile(source, options) {
  const { body, name, object, ...result } = extractDeclarations(source, options);
  const code = `${body}\nconst ${name} = ${object};\nexport { ${name} as gameFile };\nexport default ${name};\n`;
  return { code, ...result };
}
