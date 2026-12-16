import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// Guards against a `//` comment that was inserted mid-line and swallowed the code after it.
function walk(dir, out = []) {
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, f.name);
    if (f.isDirectory()) walk(p, out); else if (p.endsWith('.js')) out.push(p);
  }
  return out;
}

test('no line comment swallows following statements', () => {
  const bad = [];
  for (const file of walk('src')) {
    fs.readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
      const m = line.match(/;\s*\/\/(.*)$/);
      if (m && /\)\s+this\.\w+\s*=|\s;\s*this\.\w+\s*=|\bthis\.\w+ = new THREE\./.test(m[1])) bad.push(`${file}:${i + 1}`);
    });
  }
  assert.deepEqual(bad, []);
});
