# Carrot Gantt

适用于 Obsidian 的项目甘特图。支持 TaskNotes，可单独打开，也可嵌入 Carrot Home。

## 实际效果

![Carrot Gantt 实际运行截图：虚构项目的任务排期、项目进度、今日线及已完成项目折叠区](docs/images/project-gantt.png)

在同一条时间轴上查看项目和关联任务：左侧汇总完成数量、日期范围和进度，右侧展示任务排期与今日线；顶部可搜索项目、切换状态筛选，已完成项目可折叠收纳。

> 截图来自 Obsidian 桌面端的独立演示库，展示 **Carrot Gantt 1.2.0 嵌入 Carrot Home 2.0.1** 的实际效果，配合 TaskNotes 4.13.1 使用。项目名、任务内容和日期均为虚构示例，不含私人笔记或真实账号数据。背景与卡片外观属于 Carrot Home 的演示设置，仅用于展示；Carrot Gantt 也可独立打开，无需安装 Carrot Home。

## 通过 BRAT 安装与更新

1. 在 Obsidian 社区插件中安装并启用 **BRAT**。
2. 打开 BRAT 设置，点击 **Add Beta plugin**。
3. 输入 `carrot-tree/carrot-gantt`，或本仓库地址：

   https://github.com/carrot-tree/carrot-gantt

4. 选择跟踪最新版本并添加插件，再到社区插件列表启用 **Carrot Gantt**。

之后可由 BRAT 检查更新。开启 BRAT 的自动检查选项后，它会检查本仓库的新 Release。需要自动跟随新版时，请选择最新版本，避免固定到某一个历史版本。

## 1.2.5 的截止菱形图层调整

将所有截止日期菱形按钮 `◆`（含浮空菱形与同日/条内上边框角标菱形）统一置于任务条与任务名称文字层之上（悬停/拖拽时进一步抬升，仍低于吸顶表头与任务弹窗），并清理此前文字描边光晕，保持浅/深色主题下文字清晰且菱形可直接点击与拖拽改期；完整保留 1.2.4 的条内起排、单行省略与悬停控件优化。

## 1.2.4 的甘特图标签显示优化

取消任务条标题对截止菱形 `◆` 的避让跳位：所有排期任务条均直接从条内起排状态点 / `✓` 与标题并自然向右延展，超长标题统一按桌面 `240px`（窄屏 `190px`）上限单行省略并保留完整悬停提示，宽任务条自动充分利用条宽。

同时优化窄条与拖拽细节：缩放竖杠 `|` 与手动排序 6 点手柄 `⋮⋮` 常态隐藏不压字、悬停/拖拽时浮现；同日截止菱形贴于任务条上边框角标避免遮挡首字，浮空菱形保持穿透可点击与拖拽改期。

## 1.2.3 的实时同步与交互优化

修复在项目左侧点击 `+ 任务` 新建任务以及在右侧编辑/重命名子任务并标为完成时的实时刷新问题：补齐 `metadataCache` 与 `tasknotes:refresh-views` 联动及重命名兜底，新建任务立即出现，已完成任务保留显示为完成态并实时更新项目进度，无需关闭重开主页。

精简「项目设置」与「新建项目」弹窗：项目设置内的关联任务支持直接勾选完成或点击编辑，添加任务按钮改为任务区右上角小 `+`，移除「补齐流程子任务」并将危险操作折叠收纳；新建项目改为紧凑窄版布局与单个「视频项目」勾选框，勾选后自动创建 5 阶段视频流程子任务（策划 → 脚本 → 拍摄 → 剪辑 → 发布）并按开始日期默认自动排期。

## 1.2.2 的日常改进

TaskNotes 任务弹层只保存实际修改的字段，打开笔记不再自动保存。正文打开时读取并保留完整标题和空白；如有外部修改冲突，会保留草稿并提示重新打开。未保存的任务编辑会延后后台刷新，点击 × 可放弃草稿。

TaskNotes 拖动、拉伸或弹层改期后，8 秒内可点击“撤销改期”。撤销只恢复本次修改的日期字段；如这些字段又被修改，将拒绝覆盖。右键可标记完成或将计划开始/截止后移 1 天、7 天。任务逾期显示描边，状态色点沿用 TaskNotes 配置。

甘特图首屏与刷新只读任务属性，正文按需读取；今天线与逾期状态会在跨午夜和返回应用时更新。

## 功能

- 项目排序：临期优先、手动、截止日期、开始日期、最近创建、名称。
- 项目置顶、折叠，以及当前筛选下的全部收起或展开。
- 按项目名、路径和关联任务名搜索；支持多个关键词。
- 全部、进行中、逾期、待结项、已完成、已归档快捷筛选。
- 进度、完成计数和日期范围按全部关联任务计算。
- 手动结项、归档、取消归档和恢复进行中；不自动改变关联子任务状态。
- 项目与任务改名后保留手动顺序及项目置顶、折叠设置。
- 横向缩放和延展时间轴；筛选切换时保持正在查看的日期。

## 首次使用

- 要求 **Obsidian 1.8.7 或以上**。
- 安装并启用 **TaskNotes**。本插件遵循它的任务身份、字段映射、自定义状态和归档标签。
- 单独使用时，在 Carrot Gantt 设置或甘特图「数据源」中选择 **TaskNotes 全部任务**。
- 使用 Carrot Home 时，可选择「当前 Dashboard」，跟随其 Tasks 卡片的数据源和显示筛选。
- 在任务的 `projects` 属性中关联项目笔记。也可以从甘特图「新项目」或「选择现有」创建或添加项目。
- 命令面板搜索 **Carrot Gantt**，打开项目甘特图。

普通笔记也可作为项目。所有关联任务完成后，项目显示「可结项」，由你决定何时移入已完成区或归档。搜索和快捷筛选是当前视图的临时状态，不覆盖手动顺序。

已在 Obsidian 桌面版验证；手机尚未完成真机验收。

## 手动安装

从 [Releases](https://github.com/carrot-tree/carrot-gantt/releases/latest) 下载三个**独立附件** `main.js`、`manifest.json`、`styles.css`，放到笔记库的 `.obsidian/plugins/carrot-gantt/`，然后启用插件。升级时保留现有 `data.json`。

## 开发与发布

本仓库的 `main.js` 即可运行，不需要构建工具或额外 npm 依赖。Node.js 22 或以上执行：

```sh
node --check main.js
node --test tests/*.test.cjs
node scripts/verify-release.cjs
```

测试仅使用内存中的虚构笔记，不访问本地 Obsidian 笔记库。

发布新版本时，更新 `manifest.json` 的 `version`、`versions.json`、`CHANGELOG.md` 和 `RELEASE_NOTES.md` 并提交。随后可以在 GitHub **Actions → Release plugin → Run workflow** 中输入版本号，或推送与版本号完全一致的标签，例如：

```sh
git tag 1.2.1
git push origin main 1.2.1
```

GitHub Actions 会先检查版本、执行回归测试，再创建 Release 并上传 BRAT 需要的三个独立附件。标签使用 `1.2.1` 形式，不加 `v` 前缀。

BRAT 发布格式依据 [官方开发者指南](https://github.com/TfTHacker/obsidian42-brat/blob/main/BRAT-DEVELOPER-GUIDE.md)。

## 问题反馈

请在 [Issues](https://github.com/carrot-tree/carrot-gantt/issues) 中附上 Obsidian、TaskNotes 和插件版本，以及可复现步骤。请使用虚构示例替代私人笔记内容。

## 许可证与署名

MIT，见 [LICENSE](LICENSE)。保留原有 manifest 作者署名；本仓库由 [carrot-tree](https://github.com/carrot-tree) 维护。上游署名见 [NOTICE.md](NOTICE.md)。
