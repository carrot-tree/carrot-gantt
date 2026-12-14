Carrot Gantt 1.2.6 修复了新建项目全库扫描时遇到无关笔记 YAML 格式错误导致创建失败的问题（对应 `carrot-home` #2）。

- 容错跳过无关坏 YAML 笔记：在新建项目幂等查重、候选阶段扫描与异常清理扫描时，先按原文安全前置过滤并在单文件解析失败时自动跳过，不再因仓库内某篇不相关笔记或模板的损坏 frontmatter（如 `tags:\n{}`）抛出 `YAMLParseError` 中断创建，同时明显减少大仓库扫描开销。
- 保留目标文件严格校验：对当前目标项目笔记及新创建的任务文件本身仍维持严格 frontmatter 校验（并补齐未闭合/非对象属性区检查），不静默忽略损坏的目标项目。

要求 Obsidian 1.8.7+，TaskNotes 功能需要启用 TaskNotes。手机尚未完成真机验收。

升级仅替换 main.js、manifest.json、styles.css，保留原 data.json。
