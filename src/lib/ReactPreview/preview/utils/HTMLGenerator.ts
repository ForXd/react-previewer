import { COMPONENT_LIBRARY_STYLE, TRANSFORM_OPTIONS, getPreviewDependencies } from '../constant';
import {
  generateImportMapScript,
  generateResolvedDependencyLoader,
  scriptJSON,
  transformDepsToEsmLinks
} from '../DependencyResolver';
import {
  createSourceAttributeSelector,
  resolveSourceAttributeNames,
  type SourceAttributeNameOverrides
} from '../sourceAttributes';

export class HTMLGenerator {
  private cache?: {
    key: string;
    imports: Record<string, string>;
    dynamicLoaderScript: string;
  };

  generatePreviewHTML(
    entryUrl: string,
    depsInfo: Record<string, string> = {},
    dependencyStyles: Record<string, string | string[]> = {},
    initialPath = '/',
    sourceAttributeNames?: SourceAttributeNameOverrides,
    enableTailwind = false,
    moduleImports?: Record<string, string>
  ): string {
    // 合并默认依赖和传入的依赖
    const allDeps = getPreviewDependencies(depsInfo);
    const styleResources = this.resolveStyleResources(allDeps, dependencyStyles);
    const cacheKey = JSON.stringify({ allDeps, styleResources, enableTailwind });
    if (this.cache?.key !== cacheKey) {
      const { dependencies, importMap } = transformDepsToEsmLinks(allDeps, TRANSFORM_OPTIONS);
      this.cache = {
        key: cacheKey,
        imports: importMap.imports,
        dynamicLoaderScript: generateResolvedDependencyLoader(dependencies, styleResources, enableTailwind)
      };
    }

    // Blob URLs belong to one compilation and must never enter the dependency cache.
    const importMapScript = generateImportMapScript({ ...this.cache.imports, ...moduleImports });
    return `
      <!DOCTYPE html>
      <html lang="en">
      <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>React Preview</title>
        <style>
          ${this.getBaseStyles()}
        </style>
        ${importMapScript}
      </head>
      <body>
        <div id="root"></div>
        <script type="module">
          ${this.cache.dynamicLoaderScript}
          ${this.getRouteScript(initialPath)}
          ${this.getMessageScript()}
          ${this.getInspectionScript(sourceAttributeNames)}
          ${this.getRenderScript(entryUrl)}
        </script>
      </body>
      </html>
    `;
  }

  private getBaseStyles(): string {
    return `
      body {
        margin: 0;
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Roboto', 'Helvetica Neue', Arial, sans-serif;
        background: #f8fafc;
      }
      #root {
        width: 100%;
        height: 100vh;
      }
      /* 检查模式相关样式，使用更高优先级避免被 Tailwind 覆盖 */
      .inspect-highlight {
        outline: 2px dashed #007acc !important;
        outline-offset: 2px !important;
        background-color: rgba(0, 122, 204, 0.1) !important;
      }
      .inspect-mode, .inspect-mode * {
        cursor: crosshair !important;
      }
    `;
  }

  private resolveStyleResources(
    depsInfo: Record<string, string>,
    dependencyStyles: Record<string, string | string[]>
  ): Array<{ name: string; url: string }> {
    const mergedStyles = {
      ...COMPONENT_LIBRARY_STYLE,
      ...dependencyStyles
    };

    return Object.entries(mergedStyles)
      .filter(([pkgName]) => pkgName in depsInfo)
      .flatMap(([pkgName, value]) => {
        const urls = Array.isArray(value) ? value : [value];
        return urls.map((url, index) => ({
          name: urls.length > 1 ? `${pkgName}:${index + 1}` : pkgName,
          url
        }));
      });
  }

  private getRouteScript(initialPath: string): string {
    return `
      const configuredInitialPath = ${scriptJSON(initialPath || '/')};

      function normalizePreviewPath(value) {
        const fallback = window.location.pathname + window.location.search + window.location.hash;
        if (typeof value !== 'string' || value.trim() === '') {
          return fallback || '/';
        }

        const trimmed = value.trim();
        if (trimmed.startsWith('#')) {
          return window.location.pathname + window.location.search + trimmed;
        }

        try {
          const url = new URL(trimmed, window.location.origin);
          return url.pathname + url.search + url.hash;
        } catch (error) {
          return trimmed.startsWith('/') ? trimmed : '/' + trimmed;
        }
      }

      function getRouteState() {
        const pathname = window.location.pathname || '/';
        const search = window.location.search || '';
        const hash = window.location.hash || '';
        return {
          pathname,
          search,
          hash,
          href: pathname + search + hash
        };
      }

      let lastPostedPath;
      function postRouteChange() {
        const data = getRouteState();
        if (data.href === lastPostedPath) return;
        lastPostedPath = data.href;
        window.parent.postMessage({ type: 'route-change', data }, '*');
      }

      function applyPreviewRoute(nextPath, mode = 'push') {
        const normalizedPath = normalizePreviewPath(nextPath);
        const currentPath = window.location.pathname + window.location.search + window.location.hash;
        if (normalizedPath === currentPath) {
          postRouteChange();
          return;
        }

        try {
          const method = mode === 'replace' ? 'replaceState' : 'pushState';
          window.history[method](window.history.state, '', normalizedPath);
          window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
        } catch (error) {
          console.warn('Failed to update preview route:', error);
        }
      }

      function installRouteSync() {
        const originalPushState = window.history.pushState.bind(window.history);
        const originalReplaceState = window.history.replaceState.bind(window.history);

        window.history.pushState = function pushState(state, title, url) {
          const result = originalPushState(state, title, url);
          postRouteChange();
          return result;
        };

        window.history.replaceState = function replaceState(state, title, url) {
          const result = originalReplaceState(state, title, url);
          postRouteChange();
          return result;
        };

        window.addEventListener('popstate', postRouteChange);
        window.addEventListener('hashchange', postRouteChange);
      }

      installRouteSync();
      applyPreviewRoute(configuredInitialPath, 'replace');

      window.addEventListener('message', (event) => {
        if (event.data?.type === 'navigate-preview') {
          applyPreviewRoute(event.data.path, event.data.replace ? 'replace' : 'push');
        }
      });
    `;
  }

  private getRenderScript(entryUrl: string): string {
    return `
      async function renderApp() {
        await dependenciesReady;
        const loader = dynamicDependencyLoader;
        if (loader.hasBlockingErrors()) return;
        window.parent.postMessage({
          type: 'resource-status',
          data: { phase: 'rendering', ...loader.progress() }
        }, '*');

        const React = loader.dependencies.get('react').module;
        const { createRoot } = loader.dependencies.get('react-dom/client').module;
        window.React = React;
        const App = await import(${scriptJSON(entryUrl)});

        // Commit also runs in hidden iframes. A timer can fire before a suspended
        // render, and requestAnimationFrame may never run on an inactive tab.
        function PreviewRoot() {
          React.useLayoutEffect(() => {
            window.parent.postMessage({ type: 'request-inspect-state' }, '*');
            window.parent.postMessage({
              type: 'preview-ready',
              data: { phase: 'ready', ...loader.progress() }
            }, '*');
          }, []);
          return React.createElement(App.default);
        }

        const root = createRoot(document.getElementById('root'), {
          // React 18 uses the window error listener, React 19 this callback.
          onUncaughtError: reportRuntimeError
        });
        root.render(React.createElement(PreviewRoot));
      }

      renderApp().catch(reportRuntimeError);
    `;
  }

  private getMessageScript(): string {
    return `
      function reportRuntimeError(error) {
        window.parent.postMessage({
          type: 'runtime-error',
          data: { message: error?.message || String(error), stack: error?.stack }
        }, '*');
      }

      // 错误处理
      window.addEventListener('error', (event) => {
        // 只传递可序列化的数据
        window.parent.postMessage({
          type: 'runtime-error',
          data: {
            message: event.message,
            filename: event.filename,
            lineno: event.lineno,
            colno: event.colno,
            stack: event.error?.stack
          }
        }, '*');
      });

      window.addEventListener('unhandledrejection', (event) => {
        window.parent.postMessage({
          type: 'runtime-error',
          data: {
            message: event.reason?.message || 'Unhandled Promise Rejection',
            stack: event.reason?.stack
          }
        }, '*');
      });

      // 重写console方法以便调试
      const originalConsole = { ...console };
      ['log', 'warn', 'error', 'info'].forEach(method => {
        console[method] = (...args) => {
          originalConsole[method](...args);
          // 序列化 console 参数
          const serializedArgs = args.map(arg => {
            if (typeof arg === 'object' && arg !== null) {
              try {
                return JSON.stringify(arg);
              } catch (e) {
                return String(arg);
              }
            }
            return arg;
          });
          
          window.parent.postMessage({
            type: 'console-log',
            data: { 
              level: method, 
              args: serializedArgs 
            }
          }, '*');
        };
      });

    `;
  }

  private getInspectionScript(sourceAttributeNames?: SourceAttributeNameOverrides): string {
    return `
      const sourceAttributes = ${scriptJSON(resolveSourceAttributeNames(sourceAttributeNames))};
      const sourceAttributeSelector = ${scriptJSON(createSourceAttributeSelector(sourceAttributeNames))};
      let isInspecting = false;
      let currentHighlight = null;

      // Event delegation also covers elements inserted after inspection starts.
      function highlight(target) {
        if (target === currentHighlight) return;
        currentHighlight?.classList.remove('inspect-highlight');
        currentHighlight = target;
        target?.classList.add('inspect-highlight');
      }

      window.addEventListener('message', (event) => {
        if (event.data?.type !== 'toggle-inspect' || isInspecting === event.data.enabled) return;
        isInspecting = event.data.enabled;
        document.body.classList.toggle('inspect-mode', isInspecting);
        if (!isInspecting) highlight(null);
      });

      document.addEventListener('mouseover', (event) => {
        if (isInspecting) highlight(event.target.closest?.(sourceAttributeSelector));
      });
      document.addEventListener('mouseout', (event) => {
        if (isInspecting && !event.relatedTarget) highlight(null);
      });

      // 捕获阶段，无条件拦截所有点击，并主动处理源码元素点击
      document.addEventListener('click', (event) => {
        if (isInspecting) {
          const target = event.target.closest?.(sourceAttributeSelector);
          if (target) {
            // 主动处理 element-click 逻辑
            const startLine = target.getAttribute(sourceAttributes.line);
            const endLine = target.getAttribute(sourceAttributes.endLine);
            const startColumn = target.getAttribute(sourceAttributes.column);
            const endColumn = target.getAttribute(sourceAttributes.endColumn);
            const file = target.getAttribute(sourceAttributes.file);
            if (file && startLine && endLine && startColumn && endColumn) {
              const clickData = {
                file: String(file),
                startLine: parseInt(startLine, 10),
                endLine: parseInt(endLine, 10),
                startColumn: parseInt(startColumn, 10),
                endColumn: parseInt(endColumn, 10),
                x: Number(event.clientX),
                y: Number(event.clientY)
              };
              window.parent.postMessage({ type: 'element-click', data: clickData }, '*');
            }
          }
          event.preventDefault();
          event.stopPropagation();
        }
      }, true);
    `;
  }

}
