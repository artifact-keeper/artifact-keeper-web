// Finds every apiFetch call, resolves its method and path, and matches it to an operation.
import ts from 'typescript';
import path from 'node:path';
import fs from 'node:fs';

export function loadProgram(root) {
  const cfg = ts.getParsedCommandLineOfConfigFile(path.join(root, 'tsconfig.json'), {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: (d) => { throw new Error(String(d.messageText)); } });
  const files = cfg.fileNames.filter((f) => f.includes('/src/') && !/\.test\.tsx?$/.test(f));
  const program = ts.createProgram(files, { ...cfg.options, noEmit: true, incremental: false });
  return { program, checker: program.getTypeChecker(), files };
}

/** Operations declared by the generated SDK: `(options.client ?? client).get<...>({ url: '/x' })`. */
export function sdkOperations(root) {
  const src = fs.readFileSync(path.join(root, 'node_modules/@artifact-keeper/sdk/src/sdk.gen.ts'), 'utf8');
  const ops = [];
  for (const block of src.split(/^export const /m).slice(1)) {
    const name = block.match(/^(\w+)/)?.[1];
    const method = block.match(/client\)\.(?:sse\.)?(get|post|put|patch|delete|head)</)?.[1];
    const url = block.match(/url: '([^']+)'/)?.[1];
    if (name && method && url) ops.push({ name, method: method.toUpperCase(), path: url });
  }
  return ops;
}

const HOLE = '\u0000';

/** Evaluate an expression to a path string; unknown parts become HOLE. */
function evalStr(node, checker, env = new Map(), depth = 0) {
  if (!node || depth > 12) return HOLE;
  const rec = (n, e = env) => evalStr(n, checker, e, depth + 1);
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node)) return rec(node.expression);
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isTemplateExpression(node)) return node.head.text + node.templateSpans.map((s) => rec(s.expression) + s.literal.text).join('');
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) return rec(node.left) + rec(node.right);
  if (ts.isConditionalExpression(node)) {
    const a = rec(node.whenTrue), b = rec(node.whenFalse);
    // `qs ? `?${qs}` : ''` is a query suffix.
    return a.startsWith('?') || b.startsWith('?') ? '?' : a === b ? a : a.length > b.length ? a : b;
  }
  if (ts.isIdentifier(node)) {
    if (env.has(node.text)) return env.get(node.text);
    let sym = checker.getSymbolAtLocation(node);
    if (sym && sym.flags & ts.SymbolFlags.Alias) sym = checker.getAliasedSymbol(sym);
    const d = sym?.valueDeclaration;
    if (d && ts.isVariableDeclaration(d) && d.initializer) {
      const v = evalStr(d.initializer, checker, env, depth + 1);
      if (v !== HOLE) return v;
    }
    return /^(qs|query|suffix|search)$/i.test(node.text) ? '?' : HOLE;
  }
  if (ts.isCallExpression(node)) {
    const callee = node.expression;
    if (ts.isIdentifier(callee)) {
      if (callee.text === 'queryString') return '?';
      let sym = checker.getSymbolAtLocation(callee);
      if (sym && sym.flags & ts.SymbolFlags.Alias) sym = checker.getAliasedSymbol(sym);
      let fn = sym?.valueDeclaration;
      if (fn && ts.isVariableDeclaration(fn)) fn = fn.initializer;
      if (fn && fn.body && (ts.isFunctionLike(fn))) {
        const e = new Map(env);
        fn.parameters.forEach((p, i) => {
          if (ts.isIdentifier(p.name)) e.set(p.name.text, node.arguments[i] ? rec(node.arguments[i]) : p.initializer ? rec(p.initializer) : '');
        });
        if (!ts.isBlock(fn.body)) return evalStr(fn.body, checker, e, depth + 1);
        let out = null;
        const visit = (n) => { if (ts.isFunctionLike(n)) return; if (ts.isReturnStatement(n) && n.expression) { const v = evalStr(n.expression, checker, e, depth + 1); if (out === null || v.length > out.length) out = v; } ts.forEachChild(n, visit); };
        ts.forEachChild(fn.body, visit);
        if (out !== null) return out;
      }
    }
    return HOLE;
  }
  return HOLE;
}

function methodOf(init, checker) {
  if (!init) return 'GET';
  if (ts.isObjectLiteralExpression(init)) {
    for (const p of init.properties) {
      if (ts.isPropertyAssignment(p) && p.name.getText() === 'method') return ts.isStringLiteralLike(p.initializer) ? p.initializer.text : 'DYNAMIC';
      if (ts.isShorthandPropertyAssignment(p) && p.name.getText() === 'method') {
        const t = checker.getTypeAtLocation(p.name); return t.isUnion() ? t.types.map((x) => x.value).join('|') : t.value ?? 'DYNAMIC';
      }
    }
    return 'GET';
  }
  return 'DYNAMIC';
}

// fetchWithSession needs no entry: the fetch it wraps is found.
const FETCHERS = ['apiFetch', 'fetch'];

/** The name a function was declared with, so a renamed import is still found. */
function calledName(id, checker) {
  let sym = checker.getSymbolAtLocation(id);
  if (sym && sym.flags & ts.SymbolFlags.Alias) sym = checker.getAliasedSymbol(sym);
  return sym?.name ?? id.text;
}

export function apiFetchCalls(root) {
  const { program, checker, files } = loadProgram(root);
  const calls = [];
  for (const f of files) {
    const sf = program.getSourceFile(f);
    if (!sf || sf.fileName.endsWith('/lib/api/fetch.ts')) continue;
    const visit = (n) => {
      const fn = ts.isCallExpression(n) && ts.isIdentifier(n.expression) ? calledName(n.expression, checker) : '';
      if (FETCHERS.includes(fn)) {
        const raw = evalStr(n.arguments[0], checker);
        const full = raw.split('?')[0].replaceAll(HOLE, '{}');
        // fetch takes a full URL: compare from /api/, and leave other URLs alone.
        const at = fn === 'apiFetch' ? 0 : full.indexOf('/api/');
        if (at < 0) return ts.forEachChild(n, visit);
        // The same call may be relayed to a remote instance.
        const url = full.slice(at).replace(/^\/api\/v1\/instances\/\{\}\/proxy(?=\/)/, '');
        calls.push({ file: path.relative(root, f), line: sf.getLineAndCharacterOfPosition(n.getStart()).line + 1, method: methodOf(n.arguments[1], checker), path: url });
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  return calls;
}

export function matchOperation(call, ops) {
  const cs = call.path.replace(/\/$/, '').split('/');
  const hit = (op) => {
    const os = op.path.replace(/\/$/, '').split('/');
    let score = 0;
    for (let i = 0; i < os.length; i++) {
      if (i >= cs.length) return -1;
      const o = os[i], c = cs[i];
      if (o === c) score += 2;
      else if (o.startsWith('{') && (c.includes('{}') )) score += 1;
      else if (o.startsWith('{') && c !== '' && !c.includes('{}')) score += 0;
      else if (!o.startsWith('{') && c === '{}') score += 0.1;
      else return -1;
    }
    return cs.length === os.length ? score : -1;
  };
  return ops.filter((o) => call.method.split('|').includes(o.method)).map((o) => ({ op: o, s: hit(o) })).filter((x) => x.s >= 0).sort((a, b) => b.s - a.s)[0]?.op ?? null;
}
