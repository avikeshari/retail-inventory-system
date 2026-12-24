import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import ts from 'typescript';
async function walk(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) await walk(file);
    else if (/\.(jsx|js)$/.test(entry.name)) {
      const source = await readFile(file, 'utf8');
      const result = ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext }, reportDiagnostics: true });
      const errors = (result.diagnostics || []).filter(d => d.category === ts.DiagnosticCategory.Error);
      if (errors.length) throw new Error(`${file}: ${errors.map(e => ts.flattenDiagnosticMessageText(e.messageText, '\n')).join('; ')}`);
    }
  }
}
await walk('src');
console.log('Frontend JavaScript/JSX syntax checks passed.');
