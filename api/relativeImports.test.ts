import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

/**
 * Vercel men-deploy setiap file di `api/` sebagai function Node ESM tanpa
 * bundling (`package.json` memakai `"type": "module"`). Node ESM mewajibkan
 * import relatif memakai ekstensi hasil build, jadi menulis `./auth-session`
 * lolos `tsc`/`vite dev` tapi membuat function 500 (FUNCTION_INVOCATION_FAILED)
 * di production. Test ini menjaga agar tidak terulang.
 */

const API_DIR = path.dirname(fileURLToPath(import.meta.url));
const RELATIVE_IMPORT_PATTERN =
  /(?:from\s+|import\s*\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g;
const ALLOWED_RELATIVE_EXTENSION = /\.(?:js|mjs|cjs)$/;

function collectRuntimeApiFiles(dir: string, acc: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectRuntimeApiFiles(fullPath, acc);
      continue;
    }
    if (!entry.name.endsWith('.ts') || entry.name.endsWith('.test.ts')) continue;
    acc.push(fullPath);
  }
  return acc;
}

test('api runtime files use explicit .js extensions on relative imports', () => {
  const offenders: string[] = [];

  for (const file of collectRuntimeApiFiles(API_DIR)) {
    const source = readFileSync(file, 'utf8');
    for (const match of source.matchAll(RELATIVE_IMPORT_PATTERN)) {
      const specifier = match[1];
      if (!ALLOWED_RELATIVE_EXTENSION.test(specifier)) {
        offenders.push(`${path.relative(API_DIR, file).replace(/\\/g, '/')} -> ${specifier}`);
      }
    }
  }

  assert.deepEqual(
    offenders,
    [],
    `Import relatif di api/ harus memakai ekstensi .js (Node ESM di Vercel):\n${offenders.join('\n')}`
  );
});
