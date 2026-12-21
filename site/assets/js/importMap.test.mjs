import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));

// Un robot d'indexation lit chaque cible de la carte comme une adresse. Un dossier y répond 404 :
// Google a classé `assets/vendor/three/addons/` en « Introuvable (404) » le 18/12/2026.
test("la carte d'import publiée ne nomme que des fichiers", () => {
  const output = mkdtempSync(join(tmpdir(), 'site-importmap-'));
  try {
    execFileSync(process.execPath, [join(root, 'build.mjs'), output], { stdio: 'pipe' });
    for (const directory of ['', 'fr']) {
      const html = readFileSync(join(output, directory, 'index.html'), 'utf8');
      const { imports } = JSON.parse(html.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]);
      assert.ok(Object.keys(imports).length > 0);
      for (const target of Object.values(imports)) {
        assert.ok(statSync(join(output, directory, target.split('?')[0])).isFile(), target);
      }
    }
  } finally {
    rmSync(output, { recursive: true, force: true });
  }
});
