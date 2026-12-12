/** @vitest-environment jsdom */
import { StrictMode } from 'react';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ReactPreviewer,
  type PreviewCompiler,
  type PreviewStatus
} from '../src/lib/ReactPreview';

const files = { 'App.tsx': 'export default () => <main>Hello</main>' };
const result = () => ({
  entryFile: 'App.tsx',
  fileUrls: new Map([['App.tsx', 'blob:entry']]),
  transformedFiles: 1,
  cleanup: vi.fn()
});
const iframe = () => screen.getByTitle('React preview') as HTMLIFrameElement;
// Compiler completion precedes document installation. In jsdom, the root
// written by PreviewFrame is the first observable sign that messages are accepted.
function waitForDocument(previous?: HTMLIFrameElement) {
  return waitFor(() => {
    const frame = iframe();
    expect(frame).not.toBe(previous);
    expect(frame.contentDocument?.getElementById('root')).toBeTruthy();
    return frame;
  });
}
async function advance(ms: number) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}
function post(
  type: string,
  data: unknown = {},
  source: Window | null = iframe().contentWindow
) {
  act(() =>
    window.dispatchEvent(
      new MessageEvent('message', { source, data: { type, data } })
    )
  );
}
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('ReactPreviewer lifecycle through the public interface', () => {
  it.each([
    { compileDelay: undefined, delay: 120 },
    { compileDelay: 75, delay: 75 }
  ])('starts immediately and debounces edits for $delay ms', async ({ compileDelay, delay }) => {
    vi.useFakeTimers();
    const compiler = { compile: vi.fn(async () => result()) };
    const preview = (source: string) => (
      <ReactPreviewer
        files={{ 'App.tsx': source }}
        compiler={compiler}
        compileDelay={compileDelay}
      />
    );
    const { rerender } = render(preview('initial'));
    await advance(0);
    expect(compiler.compile).toHaveBeenCalledOnce();

    rerender(preview('intermediate'));
    await advance(delay - 1);
    expect(compiler.compile).toHaveBeenCalledOnce();
    rerender(preview('latest'));
    await advance(delay - 1);
    expect(compiler.compile).toHaveBeenCalledOnce();
    await advance(1);
    expect(compiler.compile).toHaveBeenCalledTimes(2);
    expect(compiler.compile).toHaveBeenLastCalledWith(
      expect.objectContaining({ files: { 'App.tsx': 'latest' } })
    );
  });

  it('does not debounce explicit compiler switches', async () => {
    vi.useFakeTimers();
    const first = { compile: vi.fn(async () => result()) };
    const second = { compile: vi.fn(async () => result()) };
    const { rerender } = render(<ReactPreviewer files={files} compiler={first} />);
    await advance(0);
    rerender(<ReactPreviewer files={files} compiler={second} />);
    await advance(0);
    expect(first.compile).toHaveBeenCalledOnce();
    expect(second.compile).toHaveBeenCalledOnce();
  });

  it('discards an obsolete result as soon as the user edits, before debounce expires', async () => {
    vi.useFakeTimers();
    const obsolete = result();
    const pending = Promise.withResolvers<typeof obsolete>();
    const compile = vi.fn<PreviewCompiler['compile']>()
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(result());
    const compiler = { compile };
    const onStatusChange = vi.fn();
    const preview = (source: string) => (
      <ReactPreviewer
        files={{ 'App.tsx': source }}
        compiler={compiler}
        compileDelay={50}
        depsInfo={{ react: '19.3.1' }}
        onStatusChange={onStatusChange}
      />
    );
    const { rerender } = render(preview('initial'));
    const placeholder = iframe();
    await advance(0);
    expect(compile).toHaveBeenCalledOnce();

    rerender(preview('latest'));
    onStatusChange.mockClear();
    pending.resolve(obsolete);
    await advance(49);
    expect(obsolete.cleanup).toHaveBeenCalledOnce();
    expect(compile).toHaveBeenCalledOnce();
    expect(onStatusChange).not.toHaveBeenCalled();
    expect(iframe()).toBe(placeholder);

    await advance(1);
    expect(compile).toHaveBeenCalledTimes(2);
    expect(iframe()).not.toBe(placeholder);
    expect(onStatusChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ phase: 'loading-js' })
    );
  });

  it('does not recompile for equivalent files, callback, style, route or inspection updates', async () => {
    const compiler = { compile: vi.fn(async () => result()) };
    const firstCallback = vi.fn();
    const nextCallback = vi.fn();
    const { rerender } = render(
      <ReactPreviewer
        files={files}
        compiler={compiler}
        compileDelay={0}
        onStatusChange={firstCallback}
      />
    );
    const frame = await waitForDocument();
    rerender(
      <ReactPreviewer
        files={{ ...files }}
        compiler={compiler}
        compileDelay={0}
        onStatusChange={nextCallback}
        className="new-skin"
        initialPath="/projects?sort=name#active"
        isInspecting
      />
    );
    post('preview-ready', { resourceTotal: 2, resourceLoaded: 2 });
    expect(iframe()).toBe(frame);
    expect(nextCallback).toHaveBeenLastCalledWith(
      expect.objectContaining({ phase: 'ready' })
    );
    expect(compiler.compile).toHaveBeenCalledOnce();
    expect(firstCallback).not.toHaveBeenLastCalledWith(
      expect.objectContaining({ phase: 'ready' })
    );
  });

  it('recompiles when replacing a custom compiler even with identical source', async () => {
    const first = { compile: vi.fn(async () => result()) };
    const second = { compile: vi.fn(async () => result()) };
    const { rerender } = render(
      <ReactPreviewer files={files} compiler={first} compileDelay={0} />
    );
    const firstFrame = await waitForDocument();
    expect(first.compile).toHaveBeenCalledOnce();
    rerender(
      <ReactPreviewer files={files} compiler={second} compileDelay={0} />
    );
    await waitForDocument(firstFrame);
    expect(second.compile).toHaveBeenCalledOnce();
  });

  it('keeps errors authoritative over late ready/resource messages and recovers on edit', async () => {
    const compiler = { compile: vi.fn(async () => result()) };
    const onStatusChange = vi.fn<(status: PreviewStatus) => void>();
    const { rerender } = render(
      <ReactPreviewer
        files={files}
        compiler={compiler}
        compileDelay={0}
        onStatusChange={onStatusChange}
      />
    );
    await waitForDocument();
    post('runtime-error', { message: 'render failed' });
    post('preview-ready');
    post('resource-status', { phase: 'loading-css' });
    expect(screen.getByRole('alert').textContent).toContain('render failed');
    expect(onStatusChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ phase: 'error', isLoading: false })
    );
    const staleFrame = iframe();
    const staleWindow = staleFrame.contentWindow;
    rerender(
      <ReactPreviewer
        files={{ 'App.tsx': 'export default () => null' }}
        compiler={compiler}
        compileDelay={0}
        onStatusChange={onStatusChange}
      />
    );
    post('runtime-error', { message: 'old frame failed' }, staleWindow);
    await waitForDocument(staleFrame);
    expect(compiler.compile).toHaveBeenCalledTimes(2);
    post('preview-ready');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(onStatusChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ phase: 'ready', error: null, isLoading: false })
    );
  });

  it('ignores unrelated and malformed messages and accepts only the current iframe', async () => {
    const compiler = { compile: vi.fn(async () => result()) };
    const onError = vi.fn();
    const onRouteChange = vi.fn();
    render(
      <ReactPreviewer
        files={files}
        compiler={compiler}
        compileDelay={0}
        onError={onError}
        onRouteChange={onRouteChange}
      />
    );
    await waitForDocument();
    post('runtime-error', { message: 'foreign error' }, window);
    act(() =>
      window.dispatchEvent(
        new MessageEvent('message', {
          source: iframe().contentWindow,
          data: null
        })
      )
    );
    post('route-change', {
      pathname: '/projects',
      search: '?id=2',
      hash: '#details'
    });
    expect(onError).not.toHaveBeenCalled();
    expect(onRouteChange).toHaveBeenCalledWith({
      pathname: '/projects',
      search: '?id=2',
      hash: '#details',
      href: '/projects?id=2#details'
    });
  });

  it('survives StrictMode effect replay and releases the active result once', async () => {
    const output = result();
    const compiler = { compile: vi.fn(async () => output) };
    const { unmount } = render(
      <StrictMode>
        <ReactPreviewer files={files} compiler={compiler} compileDelay={0} />
      </StrictMode>
    );
    await waitForDocument();
    expect(compiler.compile).toHaveBeenCalledOnce();
    post('preview-ready');
    expect(screen.queryByRole('status')).toBeNull();
    unmount();
    await waitFor(() => expect(output.cleanup).toHaveBeenCalledOnce());
  });

  it('clears progress and the previous resource name when recompiling', async () => {
    const compiler = { compile: vi.fn(async () => result()) };
    const onStatusChange = vi.fn();
    const { rerender } = render(<ReactPreviewer files={files} compiler={compiler} compileDelay={0} onStatusChange={onStatusChange} />);
    await waitForDocument();
    post('resource-status', { phase: 'loading-css', resourceTotal: 2, resourceLoaded: 1, resourceProgress: 50, currentResource: 'old.css' });
    expect(onStatusChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ currentResource: 'old.css', resourceProgress: 50 })
    );
    rerender(<ReactPreviewer files={{ 'App.tsx': 'export default () => null' }} compiler={compiler} compileDelay={0} onStatusChange={onStatusChange} />);
    expect(onStatusChange).toHaveBeenLastCalledWith(expect.objectContaining({ phase: 'compiling', currentResource: undefined, resourceTotal: 0, resourceProgress: 0 }));
  });

});
