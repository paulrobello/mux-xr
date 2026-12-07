import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Scripts build browser entries that import sources by path. Nothing type-checks those strings,
// so a module that moves breaks the script only when it runs.
const ROOT = process.cwd();
const OPENERS = ["join(repoRoot, '", "join(process.cwd(), '", "resolve(repoRoot, '"];

function sources(directory: string): [string, string][] {
  return readdirSync(join(ROOT, directory))
    .filter((name) => name.endsWith('.ts'))
    .map((name) => [name, readFileSync(join(ROOT, directory, name), 'utf8')]);
}

describe('script source paths', () => {
  it('names a file that exists for every source path a script joins onto the repository', () => {
    const missing: string[] = [];
    for (const directory of ['scripts', 'scripts/lib', 'scripts/checks']) {
      for (const [name, source] of sources(directory)) {
        for (const opener of OPENERS) {
          for (let at = source.indexOf(opener); at !== -1; ) {
            const end = source.indexOf("'", at + opener.length);
            const path = source.slice(at + opener.length, end);
            // Local configuration is gitignored, so a fresh checkout does not carry it.
            if (!path.startsWith('.local') && !existsSync(join(ROOT, path)))
              missing.push(`${directory}/${name}: ${path}`);
            at = source.indexOf(opener, end);
          }
        }
      }
    }
    expect(missing).toEqual([]);
  });
});
