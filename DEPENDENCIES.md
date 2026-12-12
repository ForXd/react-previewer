# 依赖与升级记录

2026-12-12 通过 npm 官方 registry 的 `latest` 标签核对直接依赖、开发工具和示例 CDN 版本。实际安装以 `package-lock.json` 为准。React 宿主保留两个主版本，CI 分别验证。

| 职责 | 依赖 | 版本 |
| --- | --- | --- |
| 浏览器转译与 AST 类型 | `@babel/standalone` / `@babel/types` | 8.1.7 / 8.1.6 |
| 浏览器打包 | `@rspack/browser` | 2.3.7 |
| Source map | `@jridgewell/trace-mapping` | 0.3.31 |
| SWC 运行辅助 | `@swc/helpers` | 0.5.24 |
| 宿主示例与默认 iframe | `react` / `react-dom` | 19.3.1 |
| 兼容测试 | `react` / `react-dom` | 18.3.1 |
| 编辑器 | `monaco-editor` / `@monaco-editor/react` | 0.58.0 / 4.7.0 |
| 构建 | `vite` / `@vitejs/plugin-react` / `vite-plugin-dts` | 8.4.2 / 6.3.1 / 5.1.2 |
| 类型检查 | TypeScript CLI / 兼容工具 API | 7.0.2 / 6.0.2 |
| 代码规范 | `eslint` / `@eslint/js` / `typescript-eslint` | 10.17.0 / 10.0.1 / 8.75.0 |
| React 规范 | `eslint-plugin-react-hooks` / `eslint-plugin-react-refresh` | 7.1.1 / 0.5.8 |
| 环境声明 | `globals` / `@types/node` | 17.15.0 / 26.6.12 |
| 测试 | `vitest` / `jsdom` / `@testing-library/react` | 5.1.2 / 31.2.0 / 16.3.3 |
| 浏览器性能检查 | `playwright-core` | 1.66.0 |
| 类型声明 | `@types/react` / `@types/react-dom` | 19.3.3 / 19.3.0 |
| CDN 示例及样式 | Arco Design / Ant Design / Tailwind Browser | 2.66.19 / 6.7.3 / 4.3.5 |

## 兼容性决策

- 仓库开发使用 Node 24.24.0，CI 另测 22.24.0，满足 jsdom 31 的运行要求。库的 Node 版本范围保持不变。
- `@typescript/cli` 指向稳定版 TypeScript 7，提供 `tsc`。`typescript` 指向 `@typescript/typescript6`，为类型声明生成和 ESLint 保留兼容 API。避免占用新版 typescript-eslint 为 TypeScript 7.1 预发布版声明的可选 peer 名称 `@typescript/native`。升级时同时验证 npm 10 和 11 的干净安装。
- 宿主 React、React DOM 及其子路径作为 peer 依赖。独立 iframe 的默认运行时另行构建，按需加载。显式传入 `depsInfo={{ react: '18.3.1' }}` 时，React DOM、client 和 JSX runtime 默认同步使用 React 18。React 19 使用 `onUncaughtError` 上报渲染异常，React 18 使用 window 错误事件。
- Babel 8.1 自带类型。编译时通过同一轮 AST 访问处理导入和源码位置，移除了额外的解析器直接依赖和旧版声明包。
- Monaco 0.58.0 固定依赖 DOMPurify 3.4.17。保留仅针对 Monaco 的 override，升级到 3.5.1。后续升级时先核对上游版本和审计结果。
- GitHub Actions 按稳定版本固定完整 commit SHA。此次同步 setup-node 7.2.0、upload-artifact 7.0.2 和 download-artifact 8.0.2。Dependabot 每周检查 npm 与 Actions。

## 验证方式

```bash
npm ci
npm run check
npm run test:performance
npm run test:package -- --react 18.3.1
npm outdated --registry=https://registry.npmjs.org
npm audit --registry=https://registry.npmjs.org --audit-level=low
```

`test:package` 打包后在仓库外安装真实 tarball，检查 ESM / CommonJS、公共类型、CSS 和 worker 导出。CI 运行 Node 22 / 24 × React 18 / 19 的消费者矩阵，所有消费者和 npm 发布使用同一份 tarball。`dist/` 保持 Git 忽略，Pages 只部署提交的 `page/`。

浏览器回归覆盖 Monaco 编辑、Babel / Rspack、错误恢复、Arco 组件及 CSS、路由同步、源码定位、主题及移动布局。默认示例的性能检查不依赖公共 CDN，远程示例需单独验证。测量方式见[贡献指南](./CONTRIBUTING.md)。
