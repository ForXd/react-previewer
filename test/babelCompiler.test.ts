import { afterEach, describe, expect, it, vi } from 'vitest';
import { BabelPreviewCompiler } from '../src/lib/ReactPreview/preview/compilers/babelCompiler';
import type { PreviewCompileResult } from '../src/lib/ReactPreview';

function captureBlobs() {
  const blobs = new Map<string, Blob>();
  let sequence = 0;
  vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
    const url = `blob:preview-${++sequence}`;
    blobs.set(url, blob);
    return url;
  });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url) => {
    blobs.delete(url);
  });
  return (result: PreviewCompileResult, file = result.entryFile) => {
    const url = result.fileUrls.get(file);
    return url ? blobs.get(url) : undefined;
  };
}

describe('Babel preview compiler', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each(['18.3.1', '19.3.1'])('compiles TSX without a React import using the requested React %s runtime', async (version) => {
    const blob = captureBlobs();
    const compiler = new BabelPreviewCompiler();
    await compiler.initialize();
    const result = await compiler.compile({
      entryFile: 'App.tsx',
      depsInfo: { react: version },
      files: {
        'App.tsx': `import { ReactNode } from 'react';
const label: ReactNode = 'Stable runtime';
export default function App() { return <main>{label}</main>; }`
      }
    });
    const output = await blob(result)!.text();
    expect(output).toContain(`react@${version}/jsx-runtime`);
    expect(output).not.toContain('jsx-dev-runtime');
    expect(output).not.toContain('ReactNode');
    expect(output).not.toContain('React.createElement');
    expect(output).toContain('data-preview-file');
  });

  it('resolves package subpath imports from the declared base package version', async () => {
    const blob = captureBlobs();

    const compiler = new BabelPreviewCompiler();
    await compiler.initialize();
    const result = await compiler.compile({
      entryFile: 'App.tsx',
      depsInfo: { '@arco-design/web-react': '^2.45.0' },
      files: {
        'App.tsx': `
import React from 'react';
import { IconPlus } from '@arco-design/web-react/icon';
export default function App() { return <IconPlus />; }
`
      }
    });

    const output = await blob(result)!.text();
    expect(output).toContain(
      'https://esm.sh/@arco-design/web-react@2.45.0/icon?target=es2022&external=react%2Creact-dom'
    );
    expect(output).not.toContain('from "@arco-design/web-react/icon"');

    compiler.cleanup(result);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:preview-1');
  });

  it('keeps runtime statement line numbers aligned with the source file', async () => {
    const blob = captureBlobs();

    const source = [
      "import React from 'react';",
      '',
      'export default function App() {',
      "  const name = 'Northstar';",
      "  throw new Error('Demo runtime crash');",
      '',
      '  return <main>{name}</main>;',
      '}'
    ].join('\n');
    const compiler = new BabelPreviewCompiler();
    await compiler.initialize();
    const result = await compiler.compile({
      entryFile: 'App.tsx',
      depsInfo: {},
      files: { 'App.tsx': source }
    });

    const output = await blob(result)!.text();
    expect(output.split('\n')[4]).toContain(
      "throw new Error('Demo runtime crash')"
    );
  });

  it.each([
    ["import Missing from './Missing';", './Missing'],
    ["import Missing from '@example/missing';", '@example/missing']
  ])(
    'reports unresolved import %s as a dependency error',
    async (importStatement, dependencyName) => {
      const compiler = new BabelPreviewCompiler();
      await compiler.initialize();

      await expect(
        compiler.compile({
          entryFile: 'App.tsx',
          depsInfo: {},
          files: {
            'App.tsx': `${importStatement}\nexport default function App() { return <Missing />; }`
          }
        })
      ).rejects.toMatchObject({
        name: 'PreviewDependencyError',
        dependencyName,
        fileName: 'App.tsx',
        lineNumber: 1,
        columnNumber: 1
      });
    }
  );

  it('releases already-created module URLs when a later module fails', async () => {
    const create = vi
      .spyOn(URL, 'createObjectURL')
      .mockReturnValue('blob:partial');
    const revoke = vi
      .spyOn(URL, 'revokeObjectURL')
      .mockImplementation(() => undefined);
    const compiler = new BabelPreviewCompiler();
    await compiler.initialize();
    await expect(
      compiler.compile({
        entryFile: 'App.tsx',
        depsInfo: {},
        files: {
          'Card.tsx': 'export default () => <div>Card</div>',
          'App.tsx':
            "import Card from './Card'; import Missing from 'undeclared-package'; export default () => <><Card /><Missing /></>"
        }
      })
    ).rejects.toThrow();
    expect(create).toHaveBeenCalledOnce();
    expect(revoke).toHaveBeenCalledWith('blob:partial');
  });

  it('binds cyclic imports to the current result and reuses only unchanged blobs', async () => {
    const blob = captureBlobs();
    const compiler = new BabelPreviewCompiler();
    await compiler.initialize();
    const input = {
      entryFile: 'App.tsx',
      depsInfo: {},
      files: {
        'App.tsx': "import Card from './ui/Card'; export default () => <Card />;",
        'ui/Card.tsx': "import App from '../App'; export default () => <App />;"
      }
    };
    const first = await compiler.compile(input);
    expect(await blob(first)?.text()).toContain('react-preview:file/ui%2FCard.tsx');
    expect(await blob(first, 'ui/Card.tsx')?.text()).toContain('react-preview:file/App.tsx');

    input.files['ui/Card.tsx'] = 'export default () => <strong>Updated</strong>;';
    const next = await compiler.compile(input);
    expect(blob(next)).toBe(blob(first));
    expect(blob(next, 'ui/Card.tsx')).not.toBe(blob(first, 'ui/Card.tsx'));
    expect(next.moduleImports).toEqual({
      'react-preview:file/App.tsx': next.fileUrls.get('App.tsx'),
      'react-preview:file/ui%2FCard.tsx': next.fileUrls.get('ui/Card.tsx')
    });

    compiler.cleanup(first);
    expect(blob(first)).toBeUndefined();
    expect(await blob(next)?.text()).toContain('react-preview:file/ui%2FCard.tsx');
    expect(await blob(next, 'ui/Card.tsx')?.text()).toContain('Updated');
    compiler.cleanup(next);
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(4);
  });

  it('invalidates inline CSS importers, including relative paths with queries', async () => {
    const blob = captureBlobs();
    const compiler = new BabelPreviewCompiler();
    await compiler.initialize();
    const input = {
      entryFile: 'src/App.tsx',
      depsInfo: {},
      files: {
        'src/App.tsx': "import '../theme.css?v=2'; export default () => <main />;",
        'theme.css': 'main { color: red; }',
        'Card.tsx': 'export default () => <aside />;'
      }
    };
    const first = await compiler.compile(input);
    expect(await blob(first)?.text()).toContain('color: red');
    input.files['theme.css'] = 'main { color: blue; }';
    const next = await compiler.compile(input);
    expect(await blob(next)?.text()).toContain('color: blue');
    expect(blob(next, 'Card.tsx')).toBe(blob(first, 'Card.tsx'));
  });

  it('re-resolves imports when files, package versions or inspection attributes change', async () => {
    const blob = captureBlobs();
    const compiler = new BabelPreviewCompiler();
    await compiler.initialize();
    const input = {
      entryFile: 'App.tsx',
      depsInfo: { react: '18.3.1' },
      files: {
        'App.tsx': "import Card from './Card'; export default () => <Card />;",
        'Card.jsx': 'export default () => <section />;'
      }
    };
    const first = await compiler.compile(input);
    expect(await blob(first)?.text()).toContain('react-preview:file/Card.jsx');
    input.depsInfo.react = '19.3.1';
    const version = await compiler.compile(input);
    expect(await blob(version)?.text()).toContain('react@19.3.1');
    const custom = await compiler.compile({ ...input, sourceAttributeNames: { file: 'data-src' } });
    expect(await blob(custom)?.text()).toContain('data-src');
    const normal = await compiler.compile(input);
    expect(await blob(normal)?.text()).toContain('data-preview-file');
    const added = await compiler.compile({
      ...input, files: { ...input.files, 'Card.tsx': 'export default () => null;' }
    });
    expect(await blob(added)?.text()).toContain('react-preview:file/Card.tsx');
    await expect(compiler.compile({
      ...input, files: { 'App.tsx': input.files['App.tsx'] }
    })).rejects.toMatchObject({ dependencyName: './Card' });
  });
});
