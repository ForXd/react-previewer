/**
 * 依赖信息接口
 */
interface DepsInfo {
  [packageName: string]: string;
}

/**
 * ESM.sh 配置选项
 */
interface EsmOptions {
  /** 是否使用开发模式 */
  dev?: boolean;
  /** 目标环境 */
  target?: string;
  /** 是否启用 bundle 模式 */
  bundle?: boolean;
  /** 外部依赖 */
  external?: string[];
  /** 别名映射 */
  alias?: Record<string, string>;
  /** 是否保持符号链接 */
  keepNames?: boolean;
}

/**
 * 转换结果接口
 */
interface TransformResult {
  /** 转换后的依赖映射 */
  dependencies: Record<string, string>;
  /** 导入映射 */
  importMap: {
    imports: Record<string, string>;
  };
}

const FORCE_BUNDLED_PACKAGES = new Set(['antd']);
const ABSOLUTE_URL_RE = /^(?:https?:)?\/\//i;

/**
 * 解析包名和子路径
 * @param packagePath 完整的包路径
 * @returns 解析后的包名和子路径
 */
function parsePackagePath(packagePath: string): { packageName: string; subPath: string } {
  // 处理 scoped package (以 @ 开头)
  if (packagePath.startsWith('@')) {
    const parts = packagePath.split('/');
    if (parts.length >= 2) {
      const packageName = `${parts[0]}/${parts[1]}`;
      const subPath = parts.slice(2).join('/');
      return { packageName, subPath };
    }
    return { packageName: packagePath, subPath: '' };
  }
  
  // 处理普通包
  const firstSlashIndex = packagePath.indexOf('/');
  if (firstSlashIndex === -1) {
    return { packageName: packagePath, subPath: '' };
  }
  
  const packageName = packagePath.substring(0, firstSlashIndex);
  const subPath = packagePath.substring(firstSlashIndex + 1);
  return { packageName, subPath };
}

function normalizeDependencyVersion(version: string): string {
  const normalized = version.trim();
  if (!normalized) return normalized;
  if (ABSOLUTE_URL_RE.test(normalized)) return normalized;
  return normalized.replace(/^[\s~^=v]+/, '');
}

function createEsmUrl(packagePath: string, version: string, options: EsmOptions = {}): string {
  const {
    target = 'es2022',
    bundle = false,
    external = [],
    alias = {},
    keepNames = false
  } = options;

  const { packageName, subPath } = parsePackagePath(packagePath);
  const actualPackageName = alias[packageName] || packageName;
  let esmUrl = `https://esm.sh/${actualPackageName}@${normalizeDependencyVersion(version)}`;

  if (subPath) {
    esmUrl += `/${subPath}`;
  }

  const params = new URLSearchParams();

  if (target) {
    params.append('target', target);
  }

  if (bundle || FORCE_BUNDLED_PACKAGES.has(packageName)) {
    params.append('bundle', '');
  }

  if (external.length > 0 && packageName !== 'react') {
    params.append('external', external.join(','));
  }

  if (keepNames) {
    params.append('keep-names', '');
  }

  const queryString = params.toString();
  return queryString ? `${esmUrl}?${queryString}` : esmUrl;
}

function resolveDependencyUrl(
  packagePath: string,
  depsInfo: DepsInfo,
  options: EsmOptions = {}
): string | undefined {
  if (ABSOLUTE_URL_RE.test(packagePath)) {
    return packagePath;
  }

  const exactVersion = depsInfo[packagePath];
  if (exactVersion) {
    return ABSOLUTE_URL_RE.test(exactVersion)
      ? exactVersion
      : createEsmUrl(packagePath, exactVersion, options);
  }

  const { packageName } = parsePackagePath(packagePath);
  const packageVersion = depsInfo[packageName];
  if (!packageVersion) {
    return undefined;
  }

  return ABSOLUTE_URL_RE.test(packageVersion)
    ? packageVersion
    : createEsmUrl(packagePath, packageVersion, options);
}

/**
 * 将依赖信息转换为 esm.sh 链接
 * @param depsInfo 依赖信息对象
 * @param options ESM.sh 配置选项
 * @returns 转换结果
 */
function transformDepsToEsmLinks(
  depsInfo: DepsInfo,
  options: EsmOptions = {}
): TransformResult {
  const dependencies: Record<string, string> = {};
  const imports: Record<string, string> = {};

  // 处理每个依赖
  Object.keys(depsInfo).forEach((packagePath) => {
    const esmUrl = resolveDependencyUrl(packagePath, depsInfo, options);
    if (!esmUrl) return;

    dependencies[packagePath] = esmUrl;
    imports[packagePath] = esmUrl;
  });

  return {
    dependencies,
    importMap: {
      imports
    }
  };
}

/** Keep values such as file names and URLs inside the inline script element. */
function scriptJSON(value: unknown): string {
  return JSON.stringify(value).replaceAll('<', '\\u003c');
}

function generateImportMapScript(imports: Record<string, string>): string {
  return `<script type="importmap">${scriptJSON({ imports })}</script>`;
}

type StyleResource = { name: string; url: string };

function generateDynamicDependencyLoader(
  depsInfo: DepsInfo,
  options: EsmOptions = {},
  styleResources: StyleResource[] = [],
  enableTailwind = false
): string {
  const { dependencies } = transformDepsToEsmLinks(depsInfo, options);
  return generateResolvedDependencyLoader(dependencies, styleResources, enableTailwind);
}

/** Use the same resolved URLs for the loader and the document's import map. */
function generateResolvedDependencyLoader(
  dependencies: Record<string, string>,
  styleResources: StyleResource[],
  enableTailwind: boolean
): string {
  const dependencyList = Object.entries(dependencies).map(([name, url]) => ({ name, url }));
  return `
    const dynamicDependencyLoader = {
      dependencies: new Map(),
      moduleCache: new Map(),
      styleCache: new Map(),
      loading: new Set(),
      statusQueued: false,
      loadedCount: 0,
      get totalCount() { return this.dependencies.size; },

      ensureResource(name, url) {
        if (!this.dependencies.has(name)) {
          this.dependencies.set(name, { url, status: 'pending' });
        }
      },

      setDependencyStatus(name, status, error) {
        const dep = this.dependencies.get(name);
        if (!dep || dep.status === status) return;
        dep.status = status;
        if (status === 'loading') {
          this.loading.add(name);
        } else if (this.loading.delete(name)) {
          this.loadedCount++;
        }
        if (error) dep.error = error;

        // One snapshot per burst. Hidden iframes can suspend animation frames.
        if (this.statusQueued) return;
        this.statusQueued = true;
        queueMicrotask(() => {
          this.statusQueued = false;
          // The final counts will be sent with rendering / ready.
          if (this.loading.size) this.postStatus(this.loading.values().next().value);
        });
      },

      hasBlockingErrors() {
        for (const dep of this.dependencies.values()) {
          if (dep.status === 'error') return true;
        }
        return false;
      },

      progress() {
        return {
          resourceTotal: this.totalCount,
          resourceLoaded: this.loadedCount,
          resourceProgress: this.totalCount ? Math.round(this.loadedCount / this.totalCount * 100) : 100
        };
      },

      postStatus(activeName) {
        const isStyle = activeName.startsWith('style:') || activeName.startsWith('css:') ||
          activeName.startsWith('inline:') || activeName === 'tailwindcss';
        window.parent.postMessage({
          type: 'resource-status',
          data: {
            ...this.progress(),
            phase: isStyle ? 'loading-css' : 'loading-js',
            currentResource: activeName
          }
        }, '*');
      },

      loadModule(name, url) {
        if (!this.moduleCache.has(url)) this.moduleCache.set(url, import(url));
        return this.moduleCache.get(url);
      }
    };

    const dependencyList = ${scriptJSON(dependencyList)};
    const styleResourceList = ${scriptJSON(styleResources)};
    const tailwindResource = ${enableTailwind
      ? "{ name: 'tailwindcss', url: 'https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4.3.5' }"
      : 'null'};

    async function preloadDependency(name, url) {
      dynamicDependencyLoader.ensureResource(name, url);
      dynamicDependencyLoader.setDependencyStatus(name, 'loading');
      try {
        const module = await dynamicDependencyLoader.loadModule(name, url);
        dynamicDependencyLoader.dependencies.get(name).module = module;
        dynamicDependencyLoader.setDependencyStatus(name, 'loaded');
      } catch (error) {
        dynamicDependencyLoader.setDependencyStatus(name, 'error', error.message);
        window.parent.postMessage({
          type: 'dependency-error',
          data: { name, url, error: error.message }
        }, '*');
      }
    }

    function applyCrossOrigin(element, url) {
      try {
        const resourceUrl = new URL(url, window.location.href);
        if (resourceUrl.origin !== window.location.origin) {
          element.crossOrigin = 'anonymous';
        }
      } catch (error) {
        element.crossOrigin = 'anonymous';
      }
    }

    dynamicDependencyLoader.loadStyle = async function(name, url) {
      this.ensureResource(name, url);
      if (this.dependencies.get(name).status === 'pending') this.setDependencyStatus(name, 'loading');
      if (this.styleCache.has(url)) {
        const link = await this.styleCache.get(url);
        this.setDependencyStatus(name, 'loaded');
        return link;
      }
      const promise = new Promise((resolve) => {
        const link = document.createElement('link');
        const timeout = window.setTimeout(() => {
          window.parent.postMessage({
            type: 'resource-error',
            data: { name, url, error: 'CSS load timeout' }
          }, '*');
          resolve(link);
        }, 8000);

        link.rel = 'stylesheet';
        applyCrossOrigin(link, url);
        link.href = url;
        link.setAttribute('data-react-preview-style', url);
        link.onload = () => {
          window.clearTimeout(timeout);
          resolve(link);
        };
        link.onerror = () => {
          window.clearTimeout(timeout);
          window.parent.postMessage({
            type: 'resource-error',
            data: { name, url, error: 'CSS load failed' }
          }, '*');
          resolve(link);
        };
        document.head.appendChild(link);
      });
      this.styleCache.set(url, promise);
      promise.then(() => this.setDependencyStatus(name, 'loaded'));
      return promise;
    };

    dynamicDependencyLoader.injectStyle = async function(name, cssText) {
      const key = \`inline:\${name}\`;
      this.ensureResource(key, key);
      if (this.styleCache.has(key)) return this.styleCache.get(key);
      this.setDependencyStatus(key, 'loading');
      const style = document.createElement('style');
      style.setAttribute('data-react-preview-style', key);
      style.textContent = cssText;
      document.head.appendChild(style);
      this.styleCache.set(key, style);
      this.setDependencyStatus(key, 'loaded');
      return style;
    };

    window.__reactPreviewResourceLoader = dynamicDependencyLoader;
    window.__reactPreviewLoadStyle = (url, name = url) => dynamicDependencyLoader.loadStyle(name, url);
    window.__reactPreviewInjectStyle = (name, cssText) => dynamicDependencyLoader.injectStyle(name, cssText);

    async function preloadStyle(name, url) {
      try {
        await dynamicDependencyLoader.loadStyle(name, url);
      } catch (error) {
        dynamicDependencyLoader.setDependencyStatus(name, 'error', error.message);
      }
    }

    async function preloadTailwind() {
      if (!tailwindResource) return;
      try {
        dynamicDependencyLoader.ensureResource(tailwindResource.name, tailwindResource.url);
        dynamicDependencyLoader.setDependencyStatus(tailwindResource.name, 'loading');
        await new Promise((resolve) => {
          if (window.tailwind) {
            resolve(window.tailwind);
            return;
          }
          const script = document.createElement('script');
          const timeout = window.setTimeout(resolve, 8000);
          applyCrossOrigin(script, tailwindResource.url);
          script.src = tailwindResource.url;
          script.onload = () => {
            window.clearTimeout(timeout);
            resolve(script);
          };
          script.onerror = () => {
            window.clearTimeout(timeout);
            window.parent.postMessage({
              type: 'resource-error',
              data: { name: tailwindResource.name, url: tailwindResource.url, error: 'Tailwind CDN load failed' }
            }, '*');
            resolve(script);
          };
          document.head.appendChild(script);
        });
        dynamicDependencyLoader.setDependencyStatus(tailwindResource.name, 'loaded');
      } catch (error) {
        dynamicDependencyLoader.setDependencyStatus(tailwindResource.name, 'error', error.message);
      }
    }
    
    const dependenciesReady = Promise.all([
      ...dependencyList.map(dep => preloadDependency(dep.name, dep.url)),
      ...styleResourceList.map(resource => preloadStyle(\`style:\${resource.name}\`, resource.url)),
      ...(tailwindResource ? [preloadTailwind()] : [])
    ]);
  `;
}

// 导出主要函数
export {
  transformDepsToEsmLinks,
  resolveDependencyUrl,
  normalizeDependencyVersion,
  generateImportMapScript,
  generateDynamicDependencyLoader,
  generateResolvedDependencyLoader,
  scriptJSON,
  parsePackagePath,
  type DepsInfo,
  type EsmOptions,
  type TransformResult
};
