// tui/index.js——V2（opencode2）TUI 入口。
// 宿主经 package.json 的 exports["./tui"] 解析本文件，读取默认导出的 id + setup。
import v2Mod from "./../dist/v2.js"

export default {
  id: "opencode-visual-cache",
  setup: v2Mod.setup,
}
