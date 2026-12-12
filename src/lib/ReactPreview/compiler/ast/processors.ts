import { transform } from '@babel/standalone';
import type { ExpressionStatement, ImportDeclaration, JSXElement } from '@babel/types';
import { TRANSFORM_OPTIONS } from '../../preview/constant';
import { resolveDependencyUrl } from '../../preview/DependencyResolver';
import { isPreviewDependencyError, PreviewDependencyError } from '../../preview/errors';
import { resolveSourceAttributeNames, type SourceAttributeNames } from '../../preview/sourceAttributes';
import type { TransformOptions } from '../types';
import { createJSXAttribute, getResolvedFilename, moduleSpecifier, resolveRelativePath } from '../utils';

function dependencyError(node: ImportDeclaration, filename: string) {
  return new PreviewDependencyError({
    dependencyName: node.source.value,
    fileName: filename,
    lineNumber: node.loc?.start.line,
    columnNumber: node.loc ? node.loc.start.column + 1 : undefined
  });
}

function resolveImport(node: ImportDeclaration, options: TransformOptions): string {
  const { filename, files, depsInfo } = options;
  const name = node.source.value;
  if (name.startsWith('.')) {
    const path = getResolvedFilename(resolveRelativePath(filename, name), files);
    if (!Object.hasOwn(files, path) || !files[path]) throw dependencyError(node, filename);
    return moduleSpecifier(path);
  }

  const url = resolveDependencyUrl(name, depsInfo ?? {}, TRANSFORM_OPTIONS);
  if (!url) throw dependencyError(node, filename);
  return url;
}

function styleLoader(
  node: ImportDeclaration,
  loader: '__reactPreviewLoadStyle' | '__reactPreviewInjectStyle',
  args: [string, string]
): ExpressionStatement {
  return {
    type: 'ExpressionStatement',
    loc: node.loc,
    expression: {
      type: 'AwaitExpression',
      argument: {
        type: 'CallExpression',
        callee: {
          type: 'MemberExpression',
          computed: false,
          object: { type: 'Identifier', name: 'window' },
          property: { type: 'Identifier', name: loader }
        },
        arguments: args.map((value) => ({ type: 'StringLiteral', value }))
      }
    }
  };
}

function resolveStyle(node: ImportDeclaration, path: string, options: TransformOptions) {
  const { filename, files, depsInfo } = options;
  const name = node.source.value;
  if (path.startsWith('./') || path.startsWith('../') || (path.startsWith('/') && !path.startsWith('//'))) {
    const resolved = resolveRelativePath(filename, path);
    const file = files[resolved] ? resolved : `${resolved}.css`;
    const css = files[file];
    if (!css) throw dependencyError(node, filename);
    options.inlineStyles?.set(file, css);
    return styleLoader(node, '__reactPreviewInjectStyle', [name, css]);
  }

  const url = resolveDependencyUrl(name, depsInfo ?? {}, { target: '' });
  if (!url) throw dependencyError(node, filename);
  return styleLoader(node, '__reactPreviewLoadStyle', [url, name]);
}

function annotateElement(node: JSXElement, filename: string, names: SourceAttributeNames) {
  if (!node.loc) return;
  // The element spans the closing tag too. Its opening tag alone does not.
  const { start, end } = node.loc;
  const attributes = node.openingElement.attributes;
  const existing = new Set<string>();
  for (const attr of attributes) {
    if (attr.type === 'JSXAttribute' && attr.name.type === 'JSXIdentifier') {
      existing.add(attr.name.name);
    }
  }
  function add(name: string, value: number | string) {
    if (!existing.has(name)) attributes.push(createJSXAttribute(name, String(value)));
  }
  add(names.line, start.line);
  add(names.column, start.column);
  add(names.endLine, end.line);
  add(names.endColumn, end.column);
  add(names.file, filename);
}

// Babel resolves imports while transforming JSX. Rspack handles JS imports itself.
function previewPlugin(options: TransformOptions, imports: 'all' | 'css' | 'none') {
  const names = resolveSourceAttributeNames(options.sourceAttributeNames);
  const filename = getResolvedFilename(options.filename, options.files);
  return () => ({
    visitor: {
      JSXElement({ node }: { node: JSXElement }) {
        annotateElement(node, filename, names);
      },
      ImportDeclaration(path: { node: ImportDeclaration; replaceWith: (node: ExpressionStatement) => void }) {
        if (imports === 'none') return;
        const name = path.node.source.value.split(/[?#]/, 1)[0];
        if (name.endsWith('.css')) {
          path.replaceWith(resolveStyle(path.node, name, options));
        } else if (imports === 'all') {
          path.node.source.value = resolveImport(path.node, options);
        }
      }
    }
  });
}

export function transformModule(code: string, options: TransformOptions): string {
  try {
    const result = transform(code, {
      retainLines: true,
      filename: options.filename,
      presets: [
        ['react', { runtime: 'automatic', development: false }],
        ['typescript', { onlyRemoveTypeImports: false }]
      ],
      plugins: [previewPlugin(options, 'all')]
    });
    if (result?.code == null) throw new Error('Babel returned no output');
    return result.code;
  } catch (error) {
    if (isPreviewDependencyError(error)) throw error;
    throw new Error(`Failed to transform ${options.filename}: ${error}`, { cause: error });
  }
}

export function injectJSXSourceInfo(
  code: string,
  options: TransformOptions,
  imports: 'css' | 'none' = 'none'
): string {
  const result = transform(code, {
    retainLines: true,
    filename: options.filename,
    presets: [
      ['typescript', {
        ignoreExtensions: true,
        onlyRemoveTypeImports: false
      }]
    ],
    plugins: ['syntax-jsx', previewPlugin(options, imports)]
  });

  return result?.code ?? code;
}

export function injectJSXSourceInfoAndCssImports(code: string, options: TransformOptions): string {
  return injectJSXSourceInfo(code, options, 'css');
}
