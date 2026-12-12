import { describe, expect, it } from 'vitest';
import { HTMLGenerator } from '../src/lib/ReactPreview/preview/utils/HTMLGenerator';

describe('preview React versions', () => {
  it.each([
    [{}, '19.3.1'],
    [{ react: '18.3.1' }, '18.3.1'],
    [{ 'react-dom': '18.3.1' }, '18.3.1'],
    [{ react: '^19.3.1', 'react-dom': '^19.3.1' }, '19.3.1']
  ])('keeps the renderer and JSX entry points aligned for %j', (dependencies, version) => {
    const html = new HTMLGenerator().generatePreviewHTML('blob:app', dependencies);
    const importMap = JSON.parse(html.match(/<script type="importmap">([\s\S]*?)<\/script>/)![1]);
    for (const [name, path] of Object.entries({
      react: `react@${version}?`,
      'react-dom': `react-dom@${version}?`,
      'react-dom/client': `react-dom@${version}/client?`,
      'react/jsx-runtime': `react@${version}/jsx-runtime?`,
      'react/jsx-dev-runtime': `react@${version}/jsx-dev-runtime?`
    })) {
      expect(importMap.imports[name]).toContain(path);
    }
  });
});

describe('document import maps', () => {
  it('refreshes local URLs on every compilation without preloading local modules', () => {
    const generator = new HTMLGenerator();
    const render = (moduleImports?: Record<string, string>) =>
      generator.generatePreviewHTML('blob:app', {}, {}, '/', undefined, false, moduleImports);
    const first = render({ 'local:button': 'blob:first' });
    const second = render({ 'local:button': 'blob:second' });
    const third = render();

    expect(first).toContain('blob:first');
    expect(second).not.toContain('blob:first');
    const [head, body] = second.split('</head>');
    expect(head).toContain('blob:second');
    expect(body).not.toContain('blob:second');
    expect(third).not.toContain('local:button');
  });

  it('replaces loader configuration and escapes inline data when reusing the generator', () => {
    const generator = new HTMLGenerator();
    generator.generatePreviewHTML('blob:old', { react: '18.3.1' }, {}, '/', undefined, true);
    const html = generator.generatePreviewHTML('blob:new', {}, {}, '/</script>');
    expect(html).not.toContain('react@18.3.1');
    expect(html).not.toContain('@tailwindcss/browser');
    expect(html.match(/<\/script>/g)).toHaveLength(2);
  });
});
