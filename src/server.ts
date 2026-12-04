/**
 * V2 (opencode2) server 端入口（package.json exports["./server"]）。
 * 本插件无 server 端行为；宿主 server 进程加载插件时会校验默认导出，
 * 空 setup 让模块保持 schema 合法，同时避免回退去加载 TUI 入口
 * （其 setup 依赖 context.renderer）。
 */
const mod: { id: string; setup: () => Promise<void> } = {
  id: "opencode-visual-cache",
  setup: async () => {},
}

export default mod
