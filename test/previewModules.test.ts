import { afterEach, describe, expect, it, vi } from 'vitest';
import { BabelPreviewCompiler } from '../src/lib/ReactPreview/preview/compilers/babelCompiler';
import { FrameRenderer } from '../src/lib/ReactPreview/preview/runtime/FrameRenderer';

vi.mock('virtual:preview-babel-worker', () => ({ default: '/* Worker */' }));
vi.mock('virtual:preview-react', () => ({
  default: { 'react-preview:renderer': '/* React */', react: '/* Exports */' }
}));

const input = {
  files: { 'App.tsx': 'export default () => <main>Hello</main>' },
  entryFile: 'App.tsx',
  depsInfo: {}
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Babel worker lifetime', () => {
  it('terminates and revokes the script when disposed during startup', async () => {
    const terminate = vi.fn();
    const postMessage = vi.fn();
    vi.stubGlobal('Worker', class {
      terminate = terminate;
      postMessage = postMessage;
    });
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:script');
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    const compiler = new BabelPreviewCompiler();
    await compiler.initialize();
    const pending = compiler.compile(input);
    expect(postMessage).toHaveBeenCalledOnce();
    compiler.cleanup();
    await expect(pending).rejects.toThrow('disposed');
    expect(terminate).toHaveBeenCalledOnce();
    expect(revoke.mock.calls).toEqual([['blob:script']]);
  });

  it('falls back to local Babel if the worker cannot start and releases both URLs', async () => {
    vi.stubGlobal('Worker', class {
      constructor() { throw new Error('Worker disabled'); }
    });
    const create = vi.spyOn(URL, 'createObjectURL');
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    const compiler = new BabelPreviewCompiler();
    await compiler.initialize();
    const result = await compiler.compile(input);
    expect(result.fileUrls.has(input.entryFile)).toBe(true);
    compiler.cleanup(result);
    compiler.cleanup();
    expect(create).toHaveBeenCalledTimes(2);
    expect(revoke.mock.calls.flat()).toEqual(create.mock.results.map(({ value }) => value));
  });
});

describe('iframe React modules', () => {
  it('shares URLs across edits, binds both import forms and honors explicit overrides', async () => {
    const renderer = new FrameRenderer();
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    const [first, next] = await Promise.all([renderer.load(), renderer.load()]);
    expect(next).toBe(first);
    expect(first.react).toMatch(/^blob:/);
    expect(first['https://esm.sh/react@19.3.1?target=es2022']).toBe(first.react);
    expect(await renderer.load({ react: '18.3.1' })).toEqual({});
    expect(await renderer.load({ 'react-dom/client': 'https://local.test/client.js' })).toEqual({});
    expect(await renderer.load({ antd: '6.7.3' })).toBe(first);
    renderer.dispose();
    expect(revoke).toHaveBeenCalledTimes(2);
  });

  it('does not allocate URLs for a late renderer after unmount', async () => {
    const renderer = new FrameRenderer();
    const create = vi.spyOn(URL, 'createObjectURL');
    const loading = renderer.load();
    renderer.dispose();
    expect(await loading).toEqual({});
    expect(create).not.toHaveBeenCalled();
  });
});
