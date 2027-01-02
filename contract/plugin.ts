import path from 'node:path';
import type { Plugin } from 'vite';

const MODULES = String.raw`@artifact-keeper\/sdk|@\/lib\/api\/fetch|\.\/fetch`;
const NAMED = new RegExp(String.raw`^import\s*\{([^}]*)\}\s*from\s*['"](${MODULES})['"];?`, 'gm');
// Forms the rewrite does not handle. Type-only imports carry no calls.
const UNHANDLED = new RegExp(
  String.raw`^import\s+(?!type\b)[^;'"]*from\s*['"](?:${MODULES})['"]|\b(?:import|require)\(\s*['"](?:${MODULES})['"]`,
  'm',
);

/**
 * Test builds only: routes SDK functions and apiFetch in src/ through
 * contract/record.ts. The wrappers are function declarations, so they are
 * hoisted and module-level code can use them.
 */
export function contractPlugin(): Plugin {
  const recorder = JSON.stringify(path.resolve(__dirname, 'record.ts'));
  return {
    name: 'ak-contract',
    enforce: 'pre',
    transform(code, id) {
      if (!/\/src\/.*\.tsx?$/.test(id) || /\.test\.tsx?$|__tests__/.test(id)) return;
      let n = 0;
      const wrappers: string[] = [];
      const wrapper = (local: string, wrapped: string) =>
        wrappers.push(`function ${local}(...a: any[]): any { return ${wrapped}(...a); }`);
      const rest = code.replace(NAMED, (all, names: string, mod: string) => {
        const ns = `__c${n++}`;
        const sdk = mod === '@artifact-keeper/sdk';
        const keep: string[] = [];
        for (const raw of names.replace(/\/\/.*$/gm, '').split(',').map((s) => s.trim()).filter(Boolean)) {
          const [name, local = name] = raw.split(/\s+as\s+/);
          const call = `(...b: any[]) => (${ns} as any).${name}(...b)`;
          if (raw.startsWith('type ')) keep.push(raw);
          else if (sdk) wrapper(local, `__w_${ns}(${JSON.stringify(name)}, ${call})`);
          else if (name === 'apiFetch') wrapper(local, `__w_${ns}(${call})`);
          else keep.push(raw);
        }
        const kept = keep.length ? `/*kept*/import { ${keep.join(', ')} } from '${mod}'; ` : '';
        const blankLines = '\n'.repeat(all.split('\n').length - 1);
        return `${kept}/*ns*/import * as ${ns} from '${mod}'; import { ${sdk ? 'wrapSdk' : 'wrapFetch'} as __w_${ns} } from ${recorder};${blankLines}`;
      });
      if (UNHANDLED.test(rest)) {
        this.error(`${id}: import the SDK and apiFetch by name (import { x } from ...), or the API contract check cannot see the calls`);
      }
      return n ? { code: `${rest}\n${wrappers.join('\n')}`, map: null } : undefined;
    },
  };
}
