import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig, Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/** Every file under `dir`, as paths relative to it with forward slashes. */
const listFiles = (dir: string): string[] =>
  readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((name) => statSync(join(dir, name)).isFile())
    .map((name) => name.split('\\').join('/'));

/**
 * Builds the service worker that makes the game installable and playable
 * offline. It is `src/serviceWorker.js` with two constants put in front: the
 * list of every file the build produced, so all of them are cached on install,
 * and a version derived from their contents, so any change to any file ships
 * as a new service worker that replaces the old cache.
 */
const serviceWorker = (): Plugin => {
  let root = '';
  let publicDir = '';
  return {
    name: 'service-worker',
    apply: 'build',
    enforce: 'post',
    configResolved(config) {
      root = config.root;
      publicDir = config.publicDir;
    },
    generateBundle(_options, bundle) {
      const contents = new Map<string, string | Uint8Array>();
      for (const [fileName, output] of Object.entries(bundle)) {
        contents.set(fileName, output.type === 'chunk' ? output.code : output.source);
      }
      for (const fileName of publicDir ? listFiles(publicDir) : []) {
        contents.set(fileName, readFileSync(join(publicDir, fileName)));
      }

      const worker = readFileSync(join(root, 'src/serviceWorker.js'), 'utf8');
      const files = [...contents.keys()].sort();
      // The worker's own code counts too: changing how it caches is a new version.
      const hash = createHash('sha256').update(worker);
      for (const fileName of files) hash.update(fileName).update(contents.get(fileName)!);
      const version = hash.digest('hex').slice(0, 12);
      const precache = ['./', ...files.map((fileName) => `./${fileName}`)];

      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source:
          `const VERSION = ${JSON.stringify(version)};\n` +
          `const PRECACHE = ${JSON.stringify(precache, null, 2)};\n\n` +
          worker,
      });
    },
  };
};

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react(), serviceWorker()],
  // Relative asset URLs, so the same build works wherever it is served from:
  // the project page at /chess/, a user page at /, or a custom domain. Without
  // this, GitHub Pages serves the app under /chess/ while index.html asks for
  // /assets/... at the domain root and the page comes up blank.
  base: './',
  optimizeDeps: {
    exclude: ['lucide-react'],
  },
});
