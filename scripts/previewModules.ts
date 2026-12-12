import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { build, type Plugin } from 'vite';
import {
  DEFAULT_DEPENDENCIES,
  getPreviewDependencies
} from '../src/lib/ReactPreview/preview/constant.ts';

const require = createRequire(import.meta.url);
const rendererId = 'virtual:preview-react';
const workerId = 'virtual:preview-babel-worker';
const workerEntry = 'src/lib/ReactPreview/preview/compilers/babel.worker.ts';

// A published library cannot assume that the consumer copies our assets to a
// fixed URL. Ship lazy chunks containing self-contained ES module source.
async function bundleSource(input: string, plugins: Plugin[] = []) {
  const result = await build({
    configFile: false,
    logLevel: 'error',
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins,
    build: {
      write: false,
      copyPublicDir: false,
      rollupOptions: { input, preserveEntrySignatures: 'strict' }
    }
  });
  if (Array.isArray(result) || !('output' in result) || result.output.length !== 1) {
    throw new Error(`Expected a single module for ${input}`);
  }
  return result.output[0];
}

// All five entry points share one React instance, evaluated in the iframe's
// realm. Neither the host's React nor its DOM globals cross the frame boundary.
async function buildFrameReact() {
  for (const [name, version] of Object.entries(DEFAULT_DEPENDENCIES)) {
    // The React 18 compatibility build must not label its renderer React 19.
    if (require(name + '/package.json').version !== version) return {};
  }
  const sources: Record<string, string> = {};
  const entries = Object.keys(getPreviewDependencies()).map((name, i) => {
    const keys = Object.keys(require(name));
    sources[name] = `import { m${i} as api } from "react-preview:renderer";
export default api;
export const { ${keys.join(', ')} } = api;`;
    return `export { default as m${i} } from "${name}";`;
  });
  const entry = 'virtual:preview-react-entry';
  const { code } = await bundleSource(entry, [{
    name: 'preview-react-entry',
    resolveId: (id) => id === entry ? entry : null,
    load: (id) => id === entry ? entries.join('\n') : null
  }]);
  const dir = dirname(require.resolve('react/package.json'));
  const license = readFileSync(join(dir, 'LICENSE'), 'utf8');
  sources['react-preview:renderer'] = `/* React, React DOM and Scheduler\n${license} */\n${code}`;
  return sources;
}

export function previewModules(): Plugin {
  return {
    name: 'preview-modules',
    resolveId(id) {
      if (id === rendererId || id === workerId) return '\0' + id;
    },
    async load(id) {
      if (id === '\0' + rendererId) {
        return `export default ${JSON.stringify(await buildFrameReact())};`;
      }
      if (id === '\0' + workerId) {
        // Reuse Vite's dependency cache during development. A blob worker
        // needs an absolute import URL to reach the dev server.
        if (this.environment.mode === 'dev') {
          return `import url from "/${workerEntry}?worker&url";
export default "import " + JSON.stringify(new URL(url, import.meta.url).href);`;
        }
        const chunk = await bundleSource(workerEntry);
        for (const file of chunk.moduleIds) {
          if (file.includes('/src/lib/ReactPreview/')) this.addWatchFile(file);
        }
        return `export default ${JSON.stringify(chunk.code)};`;
      }
    }
  };
}
