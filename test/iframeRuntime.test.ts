/** @vitest-environment jsdom */
import * as React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HTMLGenerator } from '../src/lib/ReactPreview/preview/utils/HTMLGenerator';

const urls = {
  react: 'https://local.test/react.js',
  'react-dom': 'https://local.test/dom.js',
  'react-dom/client': 'https://local.test/client.js',
  'react/jsx-runtime': 'https://local.test/jsx.js',
  'react/jsx-dev-runtime': 'https://local.test/jsx-dev.js'
};

let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
});

// jsdom cannot load module scripts. Run the generated module with a controlled
// import function, keeping the real React renderer and a hidden frame document.
async function runPreview(App: React.ComponentType, brokenUrl?: string) {
  const html = new HTMLGenerator().generatePreviewHTML('blob:app', urls);
  const script = html.match(/<script type="module">([\s\S]*?)<\/script>/)![1];
  const frame = document.createElement('iframe');
  frame.hidden = true;
  document.body.appendChild(frame);
  const doc = frame.contentDocument!;
  doc.body.innerHTML = '<div id="root"></div>';
  const location = new URL('https://local.test/');
  const pushState = (_state: unknown, _title: string, path: string) => {
    location.href = new URL(path, location.href).href;
  };
  const postMessage = vi.fn();
  const host = Object.assign(new EventTarget(), {
    parent: { postMessage },
    history: { pushState, replaceState: pushState },
    location
  });
  const importModule = vi.fn(async (url: string) => {
    if (url === brokenUrl) throw new Error('module unavailable');
    if (url === urls.react) return React;
    if (url === urls['react-dom/client']) {
      return { createRoot: (target: Element) => (root = createRoot(target)) };
    }
    if (url === 'blob:app') return { default: App };
    return {};
  });
  const execute = new Function('window', 'document', 'console', 'importModule',
    script.replaceAll('import(', 'importModule(')
  );
  await act(async () => {
    execute(host, doc, { ...console }, importModule);
  });
  return {
    doc,
    importModule,
    send: (data: unknown) => host.dispatchEvent(new MessageEvent('message', { data })),
    messages: (type: string) => postMessage.mock.calls
      .map(([message]) => message)
      .filter(message => message.type === type)
      .map(message => message.data)
  };
}

describe('generated iframe runtime', () => {
  it('publishes ready on the first React commit, even if rendering suspends in a hidden frame', async () => {
    let resume!: () => void;
    const pending = new Promise<void>(resolve => { resume = resolve; });
    let suspended = true;
    const { doc, messages, importModule } = await runPreview(() => {
      if (suspended) throw pending;
      return React.createElement('div', null, 'Rendered');
    });

    expect(messages('preview-ready')).toEqual([]);
    expect(messages('resource-status').map(status => status.phase))
      .toEqual(['loading-js', 'rendering']);
    expect(importModule).toHaveBeenCalledTimes(Object.keys(urls).length + 1);

    await act(async () => {
      suspended = false;
      resume();
    });
    expect(doc.body.textContent).toBe('Rendered');
    expect(messages('request-inspect-state')).toHaveLength(1);
    expect(messages('preview-ready')).toEqual([{
      phase: 'ready', resourceProgress: 100, resourceTotal: 5, resourceLoaded: 5
    }]);
  });

  it('keeps failed dependencies terminal and does not import the entry', async () => {
    const { messages, importModule } = await runPreview(() => null, urls.react);
    expect(messages('dependency-error')).toEqual([
      { name: 'react', url: urls.react, error: 'module unavailable' }
    ]);
    expect(importModule).not.toHaveBeenCalledWith('blob:app');
    expect(messages('preview-ready')).toEqual([]);
  });

  it('reports a route change once and inspects newly inserted elements without tree scans', async () => {
    const { doc, messages, send } = await runPreview(() => null);
    send({ type: 'navigate-preview', path: '/items?view=list#active' });
    expect(messages('route-change').map(route => route.href)).toEqual(['/', '/items?view=list#active']);

    const scan = vi.spyOn(doc, 'querySelectorAll');
    send({ type: 'toggle-inspect', enabled: true });
    const button = doc.createElement('button');
    button.innerHTML = '<span>Inspect</span>';
    Object.assign(button.dataset, {
      previewFile: 'Item.tsx', previewLine: '2', previewColumn: '4',
      previewEndLine: '5', previewEndColumn: '12'
    });
    doc.body.appendChild(button);
    button.firstElementChild!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    expect(button.classList.contains('inspect-highlight')).toBe(true);
    button.click();
    expect(messages('element-click')).toEqual([expect.objectContaining({
      file: 'Item.tsx', startLine: 2, startColumn: 4, endLine: 5, endColumn: 12
    })]);
    send({ type: 'toggle-inspect', enabled: false });
    expect(button.classList.contains('inspect-highlight')).toBe(false);
    expect(scan).not.toHaveBeenCalled();
  });
});
