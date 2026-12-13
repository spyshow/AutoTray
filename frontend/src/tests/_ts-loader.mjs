import { registerHooks } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

let registered = false;

export function registerTsHooks() {
  if (registered) return;
  registered = true;
  registerHooks({
    resolve(specifier, ctx, next) {
      if (specifier.startsWith('.') && !specifier.match(/\.(mjs|js|ts|tsx|json)$/)) {
        const base = new URL(specifier, ctx.parentURL);
        for (const ext of ['.ts', '.tsx', '.js']) {
          const candidate = new URL(base.href + ext);
          if (existsSync(fileURLToPath(candidate))) {
            return next(candidate.href, ctx);
          }
        }
        for (const idx of ['/index.ts', '/index.tsx', '/index.js']) {
          const candidate = new URL(base.href + idx);
          if (existsSync(fileURLToPath(candidate))) {
            return next(candidate.href, ctx);
          }
        }
      }
      return next(specifier, ctx);
    },
    load(url, ctx, next) {
      if (url.endsWith('.ts') || url.endsWith('.tsx')) {
        const src = readFileSync(fileURLToPath(url), 'utf8');
        const out = ts.transpileModule(src, {
          compilerOptions: {
            module: ts.ModuleKind.ESNext,
            target: ts.ScriptTarget.ES2022,
            jsx: ts.JsxEmit.ReactJSX,
          },
        });
        return { format: 'module', source: out.outputText, shortCircuit: true };
      }
      return next(url, ctx);
    },
  });
}
