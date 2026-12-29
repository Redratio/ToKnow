# 0.6.0-alpha.1 · 工作区与项目内核

这是开发里程碑。0.5.1 安装包保持原样，未发布新的 Windows 版本。开发库的 SQLite 结构为 v33，旧程序不能直接打开升级后的库。以下均为隔离试用结果。

## 从使用者出发

“打开电路”在名称唯一时直接恢复项目、资料版本、章节和偏移，不用重新翻书。同名时给出所属工作区或独立项目，不预取候选的批注。选错项目可以按原项目 UID 重开。阅读位置只随明确提交更新。

“备考和工程都参考这张图”只需分别关联同一原件。两边可以读不同版本、停在不同位置、保留不同批注。移除关联不会删除原件或另一边的进度，同版本重新关联后可以恢复。永久遗忘原件则连同相应引用和阅读位置一起清理。资料在项目内按书、主题和版本保存一个阅读位置与一条随附批注，尚非多条批注编辑器。

## 本地接口

在 v2 目录运行 node src/project-cli.mjs 操作名，标准输入为单个 UTF-8 JSON 对象。以本机用户身份执行，首次打开旧库会先调用 prepareUpgrade 生成回退副本并校验。开发验证请运行 node --test test/projects.test.mjs，避免直接操作个人库。调用端须先取得正式建项、移动、归档和授权的明确指示。项目管理没有注册为模型工具。

| 操作 | 输入及约束 |
| --- | --- |
| create | kind 为 workspace 或 project，name 必填，purpose 可选。项目 parent 为工作区 UID，可省略 |
| list / open | list 按 kind、可选 parent 和规范化精确名称分页。open 给 uid 或 name 和可选 parent，重名返回 choose_project |
| edit | uid、expectedRevision 和变更字段。parent 为 null 表示独立项目。state 可选 active、paused、archived。暂停或归档的工作区阻断其项目读取 |
| link / items | link 提供 project、uid、version、enabled、expectedRevision，关联对话、学习进度或日用记录。items 按 project 查看引用版本及最新版本，不复制正文、不授予模型访问权 |
| unassigned | 按 topic 查看尚未关联项目的现有教材。旧库保留原主题，没有根据内容推断的正式项目 |
| attach / detach | project、uid、topic、expectedRevision，attach 另需 version。excerpts 和 figures 默认关闭，项目不可突破原件的授权。新关联 expectedRevision 为 0，恢复已移除关联要用实际修订号 |
| materials | project 及可选 topic。detached 为 true 可找回已移除关联。返回版本、授权设置和本地阅读记录 |
| checkpoint | project、uid、topic、version、section、可选 offset 和 note，linkRevision 核对关联，expectedRevision 核对该版阅读进度。冲突重读，不强制覆盖 |

## 范围与限制

- 物理库仍是 learning 目录，工作区和项目使用 UUID。工作区一级，项目可以独立。项目过程引用和教材资料分表，不影响原记录的归属、可见性和权限。
- 宿主用 TOKNOW_MODE=assistant、TOKNOW_PROJECT_UID 和既有数据目录配置启动 src/server.mjs，可用 list_project_materials、find_material、read_material、read_figure。绑定后无全局工具，不能用参数切换项目。每次调用重新核对权限与有效版本。与旧的主题绑定或日用模式混用会拒绝启动。
- 这是项目入口的读取限制。既有全局入口仍按原授权访问原库，关联不会把一本已全局共享的书改成项目私有。普通对话自动选项目、线程隔离与项目写回留给后续里程碑。尚未接入多标签界面。
- 目录和全文复用当前版索引。项目跨书检索每页最多检查 32 本，bookBefore 与 before 一起续查，可能出现空页。pinned 为未参与全文检索的旧版，仍可按引用读取。切换版本必须明确操作，不挪用旧版进度，不默认继承摘录与图像授权。
- 完整换机和恢复保留项目数据。逻辑导出 annotations 包含节点、过程引用、书目关联和阅读记录。两个已分叉的库之间不自动合并项目关系或授权。普通底层 openStore 使用事务升级，正式迁移须先走 prepareUpgrade 取得回退副本。

## 验收记录

- v32 旧结构载入模拟原件，校验阶段注入失败，检查事务回滚、备份可读、成功重试及重复升级。另测完整换机恢复、并发旧版本拒写、同名项目、独立阅读、撤权、停记、图文分权、永久遗忘、分页和实际 MCP 子进程。
- node test/project-bench.mjs 100000 --plan 用独立临时库创建 100001 个项目和同样数量的单节模拟资料，999956 条资料关联。各书同主题、同一高频词，目标项目只引用一本。预热 8 次、测量 100 次，本机一次运行名称查询、项目资料列表和高频词查询 P95 分别约 0.05、0.06、1.58 毫秒。仅代表本地服务查询，不含界面、模型、冷启动和单个超大项目的全量翻页。
