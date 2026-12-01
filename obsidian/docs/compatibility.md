# Obsidian compatibility

The minimum host is Obsidian Desktop 1.15.1 on Apple silicon macOS. The plugin
uses host CodeMirror and the pinned BananaMark extension directly in paper
Markdown source mode. There is no custom completion engine, background writing
worker, cross-file index or navigation command. Live Preview and non-Markdown
files retain native editing behavior. YAML and JSON source open in MarkdownView
without rewriting their formats.

Run `validate-writing-host.py APP PACKAGE EVIDENCE` in the isolated harness to
check BananaMark snippets, TeX completion, current-page references and undo.
Run `typecheck`, `check:types`, `test` and `check:size` through npm in obsidian/.

## 离线预览渲染组件

插件安装包只有 `main.js`、`manifest.json` 和 `styles.css`。共享渲染器、TikZ 的 WebAssembly/TeX 资源，以及共享主题和字体在构建时嵌入。运行时使用浏览器 Worker，不携带 Node 可执行文件，不启动外部渲染进程，也不写旧版磁盘图表缓存。

渲染调度由插件统一管理。单次请求从提交起最多等待 40 秒；取消或超时只终止对应工作，排队的其他请求可以继续；闲置 30 秒后释放渲染 Worker，停用插件时清理队列。样式、高亮及字体继续来自网站共用的包。

```sh
npm --prefix obsidian test -- tests/render-request.test.ts tests/browser-renderer.test.ts
```

源码定位、渲染结果和诊断由请求处理测试验证；真正的离线资源加载和宿主卸载由三文件包的实机测试验证。复现完整构建及隔离宿主验收见[安装说明](installation.md)。当前浏览器渲染基准见 [基准说明](../bench/README.md)。
