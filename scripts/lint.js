'use strict';
// Lightweight lint: every JavaScript file must parse (`node --check`) and every
// tracked JSON manifest must be valid JSON. No dependencies.

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const SKIP = new Set(['node_modules', 'dist', '.git']);

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

const files = walk(ROOT);
const failures = [];

for (const file of files.filter((f) => /\.(c|m)?js$/.test(f))) {
  try {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
  } catch (err) {
    failures.push(`${path.relative(ROOT, file)}\n${String(err.stderr).trim()}`);
  }
}

for (const file of files.filter((f) => f.endsWith('.json') && !f.endsWith('package-lock.json'))) {
  try {
    JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    failures.push(`${path.relative(ROOT, file)}: ${err.message}`);
  }
}

if (failures.length) {
  console.error(failures.join('\n\n'));
  process.exit(1);
}
console.log(`lint: ${files.length} files checked, no errors`);
