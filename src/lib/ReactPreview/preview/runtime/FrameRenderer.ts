import { getPreviewDependencies, TRANSFORM_OPTIONS } from '../constant';
import { transformDepsToEsmLinks } from '../DependencyResolver';
import { createModuleLogger } from '../utils/Logger';

const logger = createModuleLogger('FrameRenderer');
const defaultUrls = transformDepsToEsmLinks(
  getPreviewDependencies(),
  TRANSFORM_OPTIONS
).dependencies;

type Imports = Record<string, string>;

/** Owns the default renderer's URLs across edits, independently of compiler results. */
export class FrameRenderer {
  private imports?: Imports;
  private disposed = false;

  async load(dependencies: Imports = {}): Promise<Imports> {
    // One explicit React override opts the entire family into the ESM resolver.
    if (
      typeof URL.createObjectURL !== 'function' ||
      Object.keys(dependencies).some((name) => /^react(?:-dom)?(?:\/|$)/.test(name))
    ) return {};
    if (this.imports) return this.imports;

    try {
      const { default: sources } = await import('virtual:preview-react');
      if (this.disposed) return {};
      if (this.imports) return this.imports;
      const imports: Imports = {};
      this.imports = imports;
      for (const [name, source] of Object.entries(sources)) {
        const url = URL.createObjectURL(new Blob([source], { type: 'application/javascript' }));
        // Bare package imports and absolute compiler/preloader URLs must both
        // resolve to the same instance or React hooks will break.
        imports[name] = url;
        if (defaultUrls[name]) imports[defaultUrls[name]] = url;
      }
      return imports;
    } catch (error) {
      this.release();
      logger.warn('Local renderer unavailable, using configured ESM URLs', error);
      return {};
    }
  }

  dispose() {
    this.disposed = true;
    this.release();
  }

  private release() {
    for (const url of new Set(Object.values(this.imports ?? {}))) URL.revokeObjectURL(url);
    this.imports = undefined;
  }
}
