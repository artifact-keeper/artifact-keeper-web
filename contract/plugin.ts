import path from 'node:path';
import type { Plugin } from 'vite';

/** Test builds only: routes SDK functions and apiFetch in src/ through contract/record.ts. */
export function contractPlugin(): Plugin {
  const rec = JSON.stringify(path.resolve(__dirname, 'record.ts'));
  return {
    name: 'ak-contract',
    enforce: 'pre',
    transform(code, id) {
      if (!/\/src\/.*\.tsx?$/.test(id) || /\.test\.tsx?$|__tests__/.test(id)) return;
      let n = 0;
      const tail: string[] = [];
      const out = code.replace(/^import\s*\{([^}]*)\}\s*from\s*['"](@artifact-keeper\/sdk|@\/lib\/api\/fetch|\.\/fetch)['"];?/gm, (all, names: string, mod: string) => {
        const ns = `__c${n++}`;
        const keep: string[] = [];
        for (const raw of names.replace(/\/\/.*$/gm, '').split(',').map((s) => s.trim()).filter(Boolean)) {
          const [name, local = name] = raw.split(/\s+as\s+/);
          if (raw.startsWith('type ')) keep.push(raw);
          else if (mod === '@artifact-keeper/sdk') tail.push(`const ${local} = ((...a: any[]) => __w_${ns}(${JSON.stringify(name)}, (...b: any[]) => (${ns} as any).${name}(...b))(...a)) as any;`);
          else if (name === 'apiFetch') tail.push(`const ${local} = ((...a: any[]) => __w_${ns}((...b: any[]) => (${ns} as any).apiFetch(...b))(...a)) as any;`);
          else keep.push(raw);
        }
        const line = `import * as ${ns} from '${mod}'; import { ${mod === '@artifact-keeper/sdk' ? 'wrapSdk' : 'wrapFetch'} as __w_${ns} } from ${rec};`;
        return (keep.length ? `import { ${keep.join(', ')} } from '${mod}'; ` : '') + line + '\n'.repeat(all.split('\n').length - 1);
      });
      return n ? { code: `${out}\n${tail.join('\n').replace(/^const /gm, 'var ')}`, map: null } : undefined;
    },
  };
}
