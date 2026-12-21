# 开发日志

> 用途：记录每次工作的状态、决策与下一步。上下文丢失时，先读本文件，再读设计文档与当前计划。
>
> 维护规则：每次工作结束追加一条，写清「做了什么 / 验证了什么 / 决定了什么 / 下次从哪开始」。不要删旧记录。

---

## 2026-10-18 · 项目启动与 P0 计划完成

### 当前状态

- **产品名（暂定）：ToKnow**。两层含义：to know knowledge（对知识的了解）与 to know yourself（对自己的了解）；应用本身也在持续了解用户。产品内的“主线”仍指每日唯一主线机制。
- 设计文档已完成并评审通过：`docs/superpowers/specs/2026-10-18-personal-study-system-design.md`
- P0 实现计划已写完：`docs/superpowers/plans/2026-10-18-mainline-p0.md`（13 个任务）
- 已建立开发日志约定：每个 Task 提交前在 `docs/DEVLOG.md` 追加记录；新会话先读本文件。
- **代码尚未开始写**。第一步是升级 Node.js，然后按计划执行 Task 1。
- 本机环境：Windows 11，Node 已从 v20.16.0 升级到 **v24.20.0**，npm 11.19.0，git 2.45.2。
- P0 执行已开始：分支 `p0`，基线提交 `20bb599`（仅 docs）；按 `superpowers:subagent-driven-development` 逐任务推进。

### 项目目标（一句话）

为 2027 华中科技大学电气工程硕士考研做一个本地优先、强导向、能长期扩展的个人学习系统。P0 只交付「每天一条主线 + 完成记录 + 打卡 + 目标树 + 结构化日历 + 备份」的最小闭环。

### 已核实的考试事实

- 初试科目：101 政治、201 英语一、301 数学一、**825 电气科学基础**。
- 825 结构：电路理论 70 分 + 电磁场 40 分 + 电机学 40 分，150 分，180 分钟，以分析计算题为主。
- 主要参考书：颜秋容《电路理论·基础篇/高级篇》、叶齐政《电磁场》、辜承林《电机学》、熊永前学习指导。
- 初试时间按 2026-12-19 预估（以准考证为准）；系统里考试日期是用户可改的配置，不写死在代码里。

### 关键决策

| 决策 | 结论 | 原因 |
|---|---|---|
| 平台 | Windows 桌面应用，Electron + React + TypeScript | 需要前台窗口采集与本地数据库，Web 做不到 |
| 数据 | 本地 SQLite（better-sqlite3），P0 不联网 | 隐私优先；后续通过 `sync_outbox` 预留同步 |
| P0 范围 | onboarding、目标树、规则版今日主线、任务完成、打卡、知识树、备份 | 2–3 天必须能每天用起来 |
| 明确不做 | AI、采集、做题工作台、错题、复习卡 | 放到 P1–P3，避免 P0 失焦 |
| 自然日边界 | 凌晨 04:00 | 符合熬夜学习习惯，避免午夜切换日期 |
| 规划方式 | 规则公式，不是黑盒 | 可解释、可测试；P2 再让 AI 参与 |
| 任务完成 | 只产生「弱证据」，不等于已掌握 | 防止点一下完成就把掌握度刷满 |
| 日记边界 | 日记原文永不进入规划器/AI；只展示给用户 | 决策防火墙，见设计文档第 11 节 |
| 用户数据分层 | 知识层 / 行为层 / 反思层 / 画像层四层分离 | 既要“懂用户”，又不能混成黑箱；见设计文档 3.4、6.9 |
| 画像写入规则 | 派生画像必须带来源、置信度、样本量、时间窗；单事件不成结论 | 低于最小样本量标记 `insufficient_evidence`，只展示不断言 |
| 画像隔离 | 规划器只读聚合，AI 只读用户确认项，反思原文永不外流 | 访问策略是纯函数 + Repository 边界，不靠自觉 |
| 交互结构 | 结构优先，AI 自然融入；每屏一个主操作，主导航 3 项 + 齿轮 | 避免 AI 站大头导致结构松散，也避免用户必须主动去找 AI |
| 复杂度预算 | 三次点击完成核心动作；新增能力优先挂到既有对象，不新开一级页面 | 结构太复杂会直接降低交互欲望 |
| 隐私红线 | 不采集截图、键盘、剪贴板、麦克风、摄像头 | 只采集前台窗口/时长/浏览器历史/学习内容识别 |

### 代码结构（计划中的）

```text
src/shared/     纯函数与类型（date, mastery, planner, types, ipc）
src/main/       Electron 主进程：db / repositories / seed / services / ipc
src/preload/    类型化 contextBridge
src/renderer/   React 界面：今日 / 日历 / 知识树 / 设置 / onboarding
tests/          Vitest 单元与集成测试
```

### P0 任务清单（按顺序）

1. 脚手架与工具链（含 Node 升级）
2. 共享类型与 04:00 日期边界
3. SQLite schema 与迁移
4. 四科目标树种子（4 科 / 16 模块 / 47 章节）
5. Onboarding 校验与服务
6. 规划纯函数（urgency / forgetting / priority / selectDailyPlan）
7. 掌握度更新纯函数
8. 计划服务、任务完成、知识树读取
9. 每日打卡与本地备份
10. 类型化 IPC 与主进程装配
11. 渲染层主界面（今日 / 知识树 / 设置）
12. 日历服务、月历界面与手动任务（新建 / 拖拽改期 / 完成）
13. 集成测试、README、最终验收

### 下次开始的位置

1. Task 1（脚手架）已完成并评审通过，提交 `6220c29`。
2. 打开 `docs/superpowers/plans/2026-10-18-mainline-p0.md`，从 **Task 2：共享类型与日期边界** 开始。
3. 每个 Task 结束跑 `npm test` 与 `npm run typecheck`，然后提交。
4. 完成后回到本文件追加一条记录。

### 交接时必须知道的三件事

- 设计文档是唯一需求来源；计划是实现顺序。两者冲突时以设计文档为准，并回来改计划。
- P0 的所有业务逻辑都在 `src/shared` 纯函数与 `src/main/services` 里，界面不碰数据库。
- 不要把「任务完成」当成强证据；真正的掌握度证据来自 P1 之后的做题记录。

### 后续阶段（不在 P0）

- **P1**：使用记录采集（前台窗口、浏览器历史、学习内容识别）、证据入库、每日时间线；开始写 `BehaviorPattern` / `HabitPattern`，所有派生结论带样本量与置信度。
- **P2**：AI 能力插件与多角色编排（出题、批改、讲解、诊断）、知识产物、追问；AI 只读知识层与用户确认的画像项。
- **P3**：做题工作台（限时/不限时/模考）、过程画像、错题与 FSRS 复习卡；知识画像快照按周生成。
- **P4**：动力系统落地（阻力画像、干预库、n-of-1 微实验）、日历式日记与习惯洞察；反思层原文始终本地隔离。

### 用户数据分层（核心理论，P0 已落策略）

- **知识层**：目标树、节点状态、证据、做题表现。规划器与 AI 可完整读取。
- **行为层**：前台窗口、时长、浏览记录、任务启动/切换。规划器与 AI 只读聚合，界面完整，导出脱敏。
- **反思层**：日记原文、一句话记录、自由文本。规划器/AI/默认导出均禁止，只给用户自己看。
- **画像层**：特质、习惯、行为模式、知识画像快照。派生数据必须带来源、置信度、样本量、时间窗；规划器/AI 只读 `user_confirmed=1` 且置信度足够的项。

P0 在 `src/shared/privacy.ts` 落地访问矩阵并在 `tests/privacy.test.ts` 验证；P1 起补 `UserTrait`、`BehaviorPattern`、`HabitPattern`、`UserProfileSnapshot`、`KnowledgeProfileSnapshot`、`DerivedInsight` 等表。

---

## 日志模板

```markdown
## YYYY-MM-DD · 一句话主题

### 做了什么
- 

### 验证
- `npm test`：X passed
- `npm run typecheck`：
- 手动验收：

### 决策 / 变化
- 

### 下次从这里开始
- 
```

---

## 2026-10-18 · Task 1：脚手架与工具链

### 做了什么
- 建立 Electron + React + TypeScript + Vitest 脚手架：`package.json`、`electron.vite.config.ts`、`tsconfig.json`、`tsconfig.node.json`、`vitest.config.ts`、`.gitignore`。
- 写入最小 Electron 入口（主进程 / preload / renderer），窗口可加载开发服务器或打包后的 `index.html`。
- 添加临时测试 `tests/date.test.ts`，验证 Vitest 可运行（Task 2 会替换为真实的日期边界测试）。
- 产品品牌按协调者决定改为 **ToKnow**：包名 `toknow`、窗口与页面标题 `ToKnow`、占位文案 `ToKnow · P0`；「主线」作为每日主线的功能概念不变。

### 验证
- `npm test`：1 passed（1 file）
- `npm run typecheck`：通过，无错误
- `npm run build`：主进程、preload、renderer 均构建成功
- 手动验收：`npm run dev` 成功启动 Vite 与 Electron（Electron 二进制首次缺失，手动执行 `node node_modules/electron/install.js` 后恢复）；本环境无法目视确认窗口内容

### 决策 / 变化
- `better-sqlite3` 安装时通过 `electron-rebuild` 成功重编译，无阻塞。
- Electron 包的 postinstall 未下载二进制（`path.txt`/`dist` 缺失），已手动补装；后续若重装依赖需留意。
- Task 1 提交只包含脚手架与 DEVLOG；计划文件的环境准备改动不属于该提交。

### 下次从这里开始
- Task 2：共享类型与 04:00 日期边界，替换 `tests/date.test.ts` 占位测试。

---

## 2026-10-18 · 结构优先与日历设计补全

### 做了什么
- 设计文档新增 3.5「结构优先，AI 自然融入」：核心对象有固定容器，核心操作不依赖 AI；AI 不设独立门户，只在任务卡、知识节点、题目、错题等决策点旁出现。
- 明确复杂度预算：每屏一个主操作、主导航 3 项 + 齿轮、默认视图要浅、三次点击完成核心动作、新增能力优先挂到既有对象。
- 将日历从“AI 快速记录”改为真正的月历：7 列 × 5–6 行网格、日详情、双击新建、拖拽改期、勾选完成、打卡圆点；AI 只保留日详情底部的“一句话记录”。
- P0 计划从 12 个任务扩为 13 个：新增 Task 12（日历服务 + 月历页 + 手动任务），原集成验收顺延为 Task 13。
- 修正 Task 1 日志中“DEVLOG 与计划文件一并提交”的不准确表述。

### 验证
- 计划自检：任务编号 1–13 连续；类型、服务、IPC、UI 的文件路径与接口一致。
- 尚未运行代码测试（本次只改设计与计划）。

### 决策 / 变化
- 结构不是目的，方向感才是：用户打开任一主界面，第一屏就能知道下一步做什么。
- AI 的“自然”= 上下文自动带上 + 动作就在手边 + 一次一个建议 + 可忽略；不是把聊天框做得更显眼。
- 结构上限：主界面只有今日 / 日历 / 知识树；设置收进齿轮；做题、错题、知识库作为次级入口，不占主导航。

### 下次从这里开始
- 从 Task 2 开始逐任务实现；Task 12 之前不要提前写日历代码，避免与 Task 11 的 Layout/App 改动冲突。

---

## 2026-10-18 · Task 2：共享类型与 04:00 日期边界

### 做了什么
- 新建 `src/shared/date.ts`：`getStudyDate(now, boundaryHour = 4)` 与 `daysBetween(fromDate, toDate)`。
- 新建 `src/shared/types.ts`：P0 全部领域类型，并加入日历相关类型（`CalendarDay`、`CalendarMonthView`、`CalendarDayView`、`CreateTaskInput`、`MoveTaskInput`）。
- 用 5 个真实日期边界用例替换 Task 1 的占位测试。

### 验证
- `npm test -- tests/date.test.ts`：5 passed（1 file）
- `npm run typecheck`：通过，无错误
- 提交 `2269102`，仅含 3 个任务文件

### 决策 / 变化
- 学习日边界固定为 04:00；`daysBetween` 对反向日期返回 0。
- 已知 minor（暂不处理）：日期函数使用本机时区（与 `Profile.timezone` 尚未打通）；非法日期会返回 `NaN` 而不是抛错。

### 下次从这里开始
- Task 3：SQLite 连接、Schema、迁移、行映射与 `src/shared/privacy.ts` 访问策略。

---

## 2026-10-18 · Task 3：SQLite Schema、迁移、行映射与数据访问策略

### 做了什么
- 新建 `src/main/db/migrate.ts`：12 张 P0 表（`study_profile`、`subject`、`module`、`knowledge_node`、`node_prerequisite`、`user_node_state`、`task`、`task_node`、`evidence`、`daily_log`、`setting`、`sync_outbox`）、5 个索引，以及基于 `PRAGMA user_version` 的幂等迁移（事务包裹）。
- 新建 `src/main/db/connection.ts`：`createDb`（打开即迁移、WAL、外键约束）与 `getDb` / `setDb` / `closeDb` 单例接口。
- 新建 `src/main/db/rows.ts`：`ProfileRow` / `SubjectRow` / `ModuleRow` / `NodeRow` / `StateRow` / `TaskRow` / `DailyLogRow` 及对应 `mapX` 映射函数。
- 新建 `src/shared/privacy.ts`：`DataDomain`、`DataPurpose`、`AccessLevel` 与纯函数 `accessLevel` / `canRead`，落地四层数据的访问矩阵（反思层不外流，行为层只给聚合，画像层只给确认项）。
- 新增测试 `tests/db.test.ts`（3）、`tests/privacy.test.ts`（4）与 `tests/helpers/db.ts`；全程按 TDD：先写测试确认 RED，再实现转 GREEN。

### 验证
- `npm test -- tests/db.test.ts tests/privacy.test.ts`：7 passed（2 files）
- `npm run typecheck`：通过，无错误
- `npm test`：12 passed（3 files，含 Task 2 的 5 个日期用例），无回归
- 修复轮 1：`daily_log` 补上 `deleted_at` / `device_id` 审计列（同步重放与删除对账所需），新增 `gives every syncable entity its audit columns` 测试；修复后目标测试 8 passed（db 4 + privacy 4），全量 `npm test` 13 passed

### 决策 / 变化
- `createDb` 自动执行迁移，测试用 `:memory:` 无需手动初始化。
- 未改动 `src/shared/types.ts` 与 `src/shared/date.ts`；未提前创建 repositories / services / seed / IPC / renderer 代码。

### 下次从这里开始
- Task 4：四科目标树种子（4 科 / 16 模块 / 47 章节），基于本任务的连接、迁移与行映射。

---

## 2026-10-18 · Task 4：目标树种子

### 做了什么
- 新建 `src/main/seed/targetTree.ts`：`SeedSubject` / `SeedModule` / `SeedChapter` 类型、`TARGET_TREE` 常量、`seedTargetTree(db, profileId)` 与 `countSeeded(db, profileId)`。
- 种子数据为 4 科 / 16 模块 / 47 章节：数学一（3 模块 / 19 章）、英语一（5 / 7）、政治（5 / 5）、825 电气科学基础（3 / 16；电路 7 章、电磁场 6 章、电机 3 章）。
- 种子事务写入 4 张表：`subject` → `module` → `knowledge_node`（`kind = 'chapter'`）→ `user_node_state`（初始全 0，`updated_by = 'self'`）。
- 幂等策略：若该 profile 已有任意 subject 记录，则直接返回。
- 新增 `tests/seed.test.ts`（3 个用例：数量、幂等、每个节点都有初始状态）。

### 验证
- `npm test -- tests/seed.test.ts`：RED（找不到 `../src/main/seed/targetTree`）→ GREEN，3 passed（1 file）
- `npm test`：16 passed（4 files），无回归
- `npm run typecheck`：通过，无错误

### 决策 / 变化
- 节点 ID 采用确定性格式 `node_<subjectIndex>_<moduleIndex>_<chapterIndex>`，便于后续任务稳定引用。
- 种子只创建章节级节点（47 个），不预建 `section` / `point` 层级，避免凭空发明内容。
- 未创建 repositories / services / IPC / renderer 等后续任务文件。

### 下次从这里开始
- Task 5：Onboarding 校验与服务，读取本任务的目标树并为用户建立初始状态。

---

## 2026-10-18 · Task 5：Onboarding 校验与服务

### 做了什么
- 新建 `src/main/repositories/profileRepo.ts`：`insertProfile(db, profile, deviceId = 'local')` 写入 `study_profile`；`getActiveProfile(db)` 读取 `active = 1 AND deleted_at IS NULL` 的最近一条 profile，并用 `mapProfile` 映射为领域类型。
- 新建 `src/main/services/onboardingService.ts`：
  - `validateOnboarding(input, today = getStudyDate(new Date()))` 校验姓名非空、考试日期格式与未过期、每日容量 60–900 分钟、自评 0–5。
  - `submitOnboarding(db, input)` 先校验（失败抛 `INVALID_ONBOARDING:<errors>`），再在单个事务内插入 profile、调用 `seedTargetTree` 建四科目标树、按学科 code 把自评同时写入 `user_node_state.self_rating` 与 `mastery`（`confidence = 0.5`、`updated_by = 'self'`）。
- 新增 `tests/onboarding.test.ts`：校验有效/无效输入，以及创建 profile、种子树、应用数学自评的集成用例。

### 验证
- `npm test -- tests/onboarding.test.ts`：RED（找不到 `profileRepo` / `onboardingService`）→ GREEN，3 passed（1 file）
- `npm test`：19 passed（5 files），无回归
- `npm run typecheck`：通过，无错误
- 提交仅包含 `src/main/repositories/profileRepo.ts`、`src/main/services/onboardingService.ts`、`tests/onboarding.test.ts` 与本 DEVLOG 条目。

### 决策 / 变化
- 按任务简报逐字实现，无接口偏离；`insertProfile` 的 `deviceId` 默认 `local`，暂不接入设备标识。
- 自评同时作为初始 `mastery`，符合 P0「用户自评即初始掌握度」的简化；后续由证据更新函数修正。
- 事务内嵌套 `seedTargetTree` 自带的事务，better-sqlite3 以 savepoint 处理，测试已验证可行。
- 校验未新增未知学科 code 的检查（简报未要求），保持与接口一致。

### 下次从这里开始
- Task 6：规划纯函数（urgency / forgetting / priority / selectDailyPlan）。

---

## 2026-10-18 · Task 5 修复轮 1

### 做了什么
- `submitOnboarding` 新增可选参数 `today = getStudyDate(new Date())`，并将其传入 `validateOnboarding(input, today)`；函数其余逻辑不变。
- `tests/onboarding.test.ts` 的集成用例改为 `submitOnboarding(db, validInput, '2026-10-18')`，让校验与固定的 `examDate: '2026-12-19'` 共享同一基准日，不再依赖真实时钟，避免 2026-12-20 起永久触发 `exam_date_past`。

### 验证
- `npm test -- tests/onboarding.test.ts`：3 passed（1 file）
- `npm test`：19 passed（5 files），无回归
- `npm run typecheck`：通过，无错误
- 提交仅包含 `src/main/services/onboardingService.ts`、`tests/onboarding.test.ts` 与本 DEVLOG 条目。

### 决策 / 变化
- 默认值仍取真实学习日，生产调用方无需改动；测试显式注入日期以获得确定性。
- 未新增依赖、未改 schema，未触碰其他任务文件。

---

## 2026-10-18 · Task 6：规划纯函数

### 做了什么
- 新建 `src/shared/planner.ts`：纯规划模块，不读数据库、文件系统或时钟，时间一律由 `nowMs` / 日期字符串传入。
  - `urgency(daysLeft)`：距离考试 90 天以上为 1，越接近考试越大，考试当天为 2。
  - `forgetting(lastStudiedAt, nowMs)`：从未学习返回 1，按距上次学习天数线性上升，14 天封顶为 2。
  - `priority(node, daysLeft, nowMs)`：`考试权重 × (弱点 + 目标差距) × 紧迫度 × 遗忘度`，弱点与目标差距均按 5 分制归一化。
  - `selectDailyPlan(input)`：先过滤已掌握节点（`mastery >= targetMastery`），按优先级降序排序，取前 `maxTasks`（默认 3）个，首个为主线、其余为辅助；`plannedMin` 按剩余任务均分每日容量，限制在 10–60 分钟；无可学节点返回 `null`。
- 新增 `tests/planner.test.ts`（7 个用例，纯函数，无数据库、无真实时钟）。

### 验证
- `npm test -- tests/planner.test.ts`：RED（`Cannot find module '../src/shared/planner'`）→ GREEN，7 passed（1 file）
- `npm test`：26 passed（6 files），无回归
- `npm run typecheck`：通过，无错误
- 提交仅包含 `src/shared/planner.ts`、`tests/planner.test.ts` 与本 DEVLOG 条目。

### 决策 / 变化
- 按任务简报逐字实现接口与公式，无偏离。
- 规划逻辑保持纯净：不依赖 `getStudyDate`，`today` 与 `nowMs` 由调用方注入，便于测试与后续服务层复用。
- `daysBetween` 已对负值取 0，考试日期已过时 `urgency` 取上限 2。

### 下次从这里开始
- 后续任务：把 `selectDailyPlan` 接入服务层，落库为 `Task`（主线 / 辅助）并暴露 IPC。

---

## 2026-10-18 · Task 7：掌握度更新

### 做了什么
- 新建 `src/shared/mastery.ts`：纯函数 `updateMastery(current, performance, expected, weight)`，按 `current + weight × (performance - expected)` 更新，限制在 0–5，并四舍五入到两位小数。
- 新建 `tests/mastery.test.ts`：3 个用例，覆盖向表现值移动且不越界、两位小数舍入、表现等于预期时保持稳定。
- 任务完成只作为弱证据：单次更新幅度由 `weight` 控制，不会一步跳到目标掌握度。

### 验证
- `npm test -- tests/mastery.test.ts`：RED（`Cannot find module '../src/shared/mastery'`）→ GREEN，3 passed（1 file）
- `npm test`：29 passed（7 files），无回归
- `npm run typecheck`：通过，无错误

### 决策 / 变化
- 按任务简报逐字实现，无接口或公式偏离。
- 模块保持纯净：不读数据库、文件系统或时钟，所有输入由调用方传入。
- 未改动其他任务文件，未新增依赖。

### 下次从这里开始
- 后续任务：在任务完成服务中调用 `updateMastery`，把完成记录写入 `evidence` 并更新 `user_node_state`。

---

## 2026-10-18 · Task 7 修复轮 1

### 做了什么
- 按设计文档 8.2 重写 `src/shared/mastery.ts`，替换首版公式：
  - 接口由 `updateMastery(current, performance, expected, weight)` 改为 `updateMastery(current, performance, alpha)`。
  - 预期表现不再固定为 3，而是 `expected = current / 5`；`next = clamp(current + alpha × (performance - expected), 0, 5)`，保留两位小数。
  - `performance` 明确为归一化到 0–1 的表现分（调用方负责把 0–5 的自评除以 5），已写入 JSDoc。
  - 新增 `EvidenceKind` 与 `EVIDENCE_ALPHA`：真题 0.35 / 普通练习 0.25 / 自测 0.2 / 看课完成 0.1 / 自评修正 0.15。任务完成使用固定弱权重，弱证据成为代码机制而非调用方约定。
- 按修订后的简报替换 `tests/mastery.test.ts` 为 5 个用例：`EVIDENCE_ALPHA` 权重表、表现等于预期时稳定、单次任务完成只小幅移动、0–5 边界、两位小数舍入。

### 验证
- `npm test -- tests/mastery.test.ts`：RED（`EVIDENCE_ALPHA` 未定义，旧签名返回 `NaN`）→ GREEN，5 passed（1 file）
- `npm test`：32 passed（7 files），无回归
- `npm run typecheck`：通过，无错误

### 决策 / 变化
- 与设计文档 8.2 对齐：掌握度的“预期”应随当前水平变化，而不是所有节点都假设预期为 3。
- `alpha` 仍作为参数传入，但唯一合法来源是 `EVIDENCE_ALPHA`；服务层必须按证据类型取值。
- 未改动其他任务文件，未新增依赖。

### 下次从这里开始
- 后续任务：任务完成服务使用 `EVIDENCE_ALPHA.task_completion` 调用 `updateMastery`，自评使用 `EVIDENCE_ALPHA.self_rating`，并同步写入 `evidence`。

---

## 2026-10-18 · Task 6 修复轮 1

### 做了什么
- `selectDailyPlan` 的任务数上限改为 `Math.min(3, Math.max(1, input.maxTasks ?? 3))`，并加注释说明「1 条主线 + 最多 2 条辅助」是硬契约，`maxTasks` 只能在此区间内收窄。此前只保证了下界，传入 `maxTasks: 5` 会产出 1 主线 + 4 辅助。
- `tests/planner.test.ts` 新增用例 `never returns more than one mainline and two supporting tasks`：传入 `maxTasks: 5` 并断言 `supporting.length <= 2`。

### 验证
- `npm test -- tests/planner.test.ts`：RED（`expected 4 to be less than or equal to 2`）→ GREEN，8 passed（1 file）
- `npm test`：30 passed（7 files），无回归
- `npm run typecheck`：通过，无错误
- 提交仅包含 `src/shared/planner.ts`、`tests/planner.test.ts` 与本 DEVLOG 条目。

### 决策 / 变化
- 按修订后的简报逐字实现，无其他改动；未新增依赖。

---

## 2026-10-18 · Task 8：计划服务、任务完成与知识树读取

### 做了什么
- `src/shared/types.ts` 追加 `TodayView`、`CompleteTaskResult`、`BackupResult`。
- 新建 `src/main/repositories/taskRepo.ts`：任务插入、任务-节点关联、按日查询、按 ID 查询、标记完成、读取关联节点；所有查询带 `deleted_at IS NULL`。
- 新建 `src/main/repositories/treeRepo.ts`：规划器节点读取（`mastery` 缺失补 0）、证据写入 `applyEvidence`（更新 `user_node_state` 并落 `evidence`）、科目 / 模块 / 节点 / 状态读取。
- 新建 `src/main/repositories/dailyLogRepo.ts`：本任务只实现只读 `getDailyLog`，`upsertDailyLog` 留给 Task 9。
- 新建 `src/main/services/planService.ts`：`generateDailyPlan` 调用纯函数 `selectDailyPlan` 落库为 1 主线 + 2 配套任务，同日幂等；`completeTask` 在事务内标记完成、写 `task_completion` 弱证据并更新掌握度，重复完成不重复写证据。
- 新建 `src/main/services/todayService.ts`：展示聚合层，读取计划、任务完成计数、剩余天数与打卡；不参与规划。
- 新建 `src/main/services/treeService.ts`：把科目 / 模块 / 节点组装为嵌套 `TreeSubject[]`，节点按 `orderIndex` 排序。
- 新增 `tests/planService.test.ts`（6 个用例）。

### 验证
- `npm test -- tests/planService.test.ts`：RED（`Cannot find module '../src/main/services/planService'`）→ GREEN，6 passed（1 file）
- `npm test`：38 passed（8 files），无回归
- `npm run typecheck`：通过，无错误

### 决策 / 变化
- 证据分制边界统一：`applyEvidence` 接收界面使用的 0–5 分 `performance`，除以 5 归一化一次后，`evidence.performance` 与 `evidence.expected` 都以 0–1 存储、可直接相减；`updateMastery` 消费同一个归一化值。（最初实现按 0–5 原样写库，与 `expected = current / 5` 混用两种量纲，Task 8 修复轮 1 已修正。）
- `targetMastery` 仍只作达标阈值，`applyEvidence` 不把掌握度夹到目标值，保留超额掌握信息。
- 隐私边界保持：`planService.ts` 不导入 `dailyLogRepo`，不读取日记 / 反思文本；`todayService.ts` 是唯一读取 `daily_log` 的服务。
- 未新增依赖、未改 schema、未提前实现 Task 9 的打卡写入。

### 下次从这里开始
- Task 9：每日打卡与本地备份，在 `dailyLogRepo` 补 `upsertDailyLog`，并实现备份服务。

---

## 2026-10-18 · Task 8 修复轮 1

### 做了什么
- `src/main/repositories/treeRepo.ts` 的 `applyEvidence` 统一证据分制：调用方仍传入 0–5 的 `performance`，但内部只做一次 `normalized = performance / 5`，同时用于 `updateMastery` 与 `evidence.performance`。`evidence.expected` 本就是 `current / 5`，现在 `performance` 与 `expected` 都是 0–1，可直接比较，避免 P1 回放证据时出现约 5 倍的偏差。插入处补充列含义注释。
- `listPlannerNodes`、`listModules`、`listNodes` 补齐父级软删除过滤：除节点自身 `n.deleted_at IS NULL` 外，还要求 `m.deleted_at IS NULL` 与 `s.deleted_at IS NULL`。软删除的科目或模块不再向规划器提供节点。
- `tests/planService.test.ts` 的完成证据断言改为 `performance ≈ 0.8`（4 / 5），并单独断言 `kind`。

### 验证
- `npm test -- tests/planService.test.ts`：6 passed（1 file）
- `npm test`：38 passed（8 files），无回归
- `npm run typecheck`：通过，无错误

### 决策 / 变化
- 证据表作为耐久审计与校准来源，内部一致性优先于「原样存原始分」；原始 0–5 语义由调用方契约承担，已在 JSDoc 与插入注释中写明。
- 软删除过滤与现有 repository 风格保持一致；未新增依赖、未改 schema。

---

## 2026-10-18 · Task 9：每日打卡与本地备份

### 做了什么
- `src/main/repositories/dailyLogRepo.ts`：保留 Task 8 的 `getDailyLog`，新增 `upsertDailyLog(db, profileId, input, nowMs)`，按 `(profile_id, date)` 唯一键 upsert，校验睡眠 0–24、精力/心情/专注自评 1–5（失败抛 `INVALID_DAILY_LOG`），写入 `device_id = 'local'`，更新时不改 `id` / `created_at` / `device_id`。另新增 `listDailyLogsBetween(db, profileId, from, to)`（含端点、按日期升序、过滤软删除），供 Task 12 日历使用。
- `src/main/services/backupService.ts`：`exportBackup(db, destDir, now?)` 用 better-sqlite3 在线备份写出完整 SQLite 文件，并写 JSON 导出（profile、subjects、nodes、states、tasks、dailyLogs）。
- **隐私边界**：JSON 导出中的 `dailyLogs` 保留数值字段，`note` 一律置 `null`，反思层原文只存在于 SQLite 文件副本；`daily_log` 读取同时按 `profile_id` 与 `deleted_at IS NULL` 过滤。
- 新增 `tests/dailyLog.test.ts`（2 个用例）与 `tests/backup.test.ts`（1 个用例），按简报逐字实现。

### 验证
- `npm test -- tests/dailyLog.test.ts tests/backup.test.ts`：RED（`upsertDailyLog` 不存在、`backupService` 模块缺失）→ GREEN，3 passed（2 files）
- `npm test`：41 passed（10 files），无回归（Task 8 后基线 38 passed / 8 files）
- `npm run typecheck`：通过，无错误

### 决策 / 变化
- 与简报的偏离：JSON 导出读取 profile 改用既有 `getActiveProfile`（自动过滤 `deleted_at` 与非激活行），`daily_log` 查询增加 `profile_id` 与 `deleted_at IS NULL` 过滤，以遵守「所有读都过滤软删除」的全局约束；简报原 SQL 为全表 `SELECT * FROM daily_log`。
- `daily_log.note` 不进入默认导出；只有用户主动保管的 `.db` 副本含原文，符合反思层「只给用户自己看」的定位。
- 未新增依赖、未改 schema、未改共享类型（`BackupResult`、`DailyLogInput` 等已存在）。

### 下次从这里开始
- Task 10：类型化 IPC 与主进程装配，把打卡、备份与既有服务暴露给渲染层。

---

## 2026-10-18 · Task 9 修复轮 1

### 做了什么
- `upsertDailyLog` 的 `ON CONFLICT ... DO UPDATE` 末尾增加 `deleted_at = NULL`：此前若同 `(profile_id, date)` 行已被软删除，`getDailyLog` 看不到它，upsert 写入新值却不清除删除标记，最后通过非空断言返回运行时的 `null`，调用方首次取属性就会崩溃。现在 upsert 会真正“复活”该行。
- `validate` 新增日期格式校验 `isCalendarDate`：要求严格 `YYYY-MM-DD` 且为真实日历日；`''`、`'2026-1-5'`、`'2026-02-31'` 等一律抛 `INVALID_DAILY_LOG`，避免脏日期进入文本区间查询。
- `tests/dailyLog.test.ts` 新增 2 个用例（软删除行复活、畸形日期拒绝）。
- `tests/backup.test.ts` 新增「never exports journal notes, but the database copy keeps them」：写入 `note: '今天很焦虑'` 后导出，断言 JSON 中 `dailyLogs[0].note === null`、整个 JSON 字符串不含原文，再打开备份的 `.db` 断言原文仍在，把隐私红线钉在测试里。

### 验证
- `npm test -- tests/dailyLog.test.ts tests/backup.test.ts`：RED（软删除行返回 `null`、畸形日期不抛错）→ GREEN，6 passed（2 files）
- `npm test`：44 passed（10 files），无回归
- `npm run typecheck`：通过，无错误

### 决策 / 变化
- 软删除采用“upsert 即复活”语义：用户重新打卡同一日期时，不应因历史删除标记而丢失新记录。
- 日期校验放在 repository 边界，所有写入路径共享；仍不接受 `Date` 对象或带时间的字符串。
- 备份测试同时验证两件事：默认 JSON 导出脱敏、SQLite 副本保留反思层原文，后者仅在用户主动保管的本地文件中存在。

### 下次从这里开始
- Task 10：类型化 IPC 与主进程装配，把打卡、备份与既有服务暴露给渲染层。

---

## 2026-10-18 · Task 10：类型化 IPC 与主进程装配

### 做了什么
- 新增 `src/shared/ipc.ts`：单一 `IPC` 通道常量对象（bootstrap / onboarding / today / completeTask / checkIn / tree / exportBackup / settings），`AppApi` 定义渲染层 `window.api` 的全部方法签名，另有 `Bootstrap` 与 `AppSettings` 两个返回形状；所有参数与返回值均来自 `src/shared/types.ts` 的领域类型。
- 新增 `src/main/ipc.ts`：`createHandlers({ db, dbPath, backupDir, version })` 把 onboarding、今日视图、任务完成、打卡、知识树、备份、设置装配到同一处理器对象；读路径统一经 `getActiveProfile` 取当前 profile，缺失时抛 `NO_PROFILE`。`registerIpc(ipcMain, handlers)` 逐一注册 8 个 `IPC` 通道，入参显式标注 `OnboardingInput` / `CompleteTaskInput` / `DailyLogInput`，处理器只返回领域类型，不暴露数据库行。
- 替换 `src/preload/index.ts`：以 `AppApi` 类型约束的单一对象封装全部 `ipcRenderer.invoke`，通过 `contextBridge.exposeInMainWorld('api', api)` 暴露；桥内无 `any`，渲染层无需直接接触 `ipcRenderer`。
- 新增 `src/renderer/src/env.d.ts`：为 `Window` 声明 `api: AppApi`，让渲染层获得端到端类型。
- 扩展 `src/main/index.ts`：在 `app.whenReady()` 中按 `userData` 创建 `toknow.db` 与 `backups/` 目录，`createDb` + `setDb` 后调用 `registerIpc` 完成装配；窗口背景色改为 `#F7F3EA`，并在 `before-quit` 关闭数据库连接。保留原有窗口创建、开发 URL / 生产文件加载与 macOS activate 行为。

### 验证
- `npm test -- tests/ipc.test.ts`：RED（`Cannot find module '../src/main/ipc'`）→ GREEN，1 passed
- `npm test`：45 passed（11 files），无回归（Task 9 后基线 44 passed / 10 files）
- `npm run typecheck`：通过，无错误
- 测试覆盖完整链路：空库 bootstrap → onboarding → 今日计划（3 条任务）→ 完成主线 → 打卡 → 今日视图回读 → 知识树 4 个科目 → 设置中的 `dbPath`；全程直接调用处理器对象，不依赖 Electron 运行时。

### 决策 / 变化
- 与简报一致，未偏离既有接口：`getTodayView` 使用其 4 参数签名（含 `nowMs`），`exportBackup` 使用 `(db, destDir, now?)`，`upsertDailyLog` 使用 `(db, profileId, input, nowMs)`。
- IPC 错误沿用既有领域错误码（`NO_PROFILE`、`TASK_NOT_FOUND`、`INVALID_ONBOARDING:*`、`INVALID_DAILY_LOG`），由 Electron 的 `ipcMain.handle` 序列化为错误消息字符串传给渲染层，不传堆栈；渲染层可按前缀归一化。
- 未新增依赖、未改 schema、未改领域类型；主进程启动路径与 Electron 构建配置保持原样。

### 下次从这里开始
- Task 11：渲染层接入 `window.api`，用类型化 IPC 完成今日页/树页的数据加载与状态刷新。

---

## 2026-10-18 · Task 10 修复轮 1

### 做了什么
- `src/main/index.ts` 的 `app.whenReady().then(...)` 回调改为 `try/catch`：数据库路径解析、`createDb`（含 `migrate`）、`setDb`、`registerIpc` 或窗口创建任一步抛错时，调用 `dialog.showErrorBox('ToKnow 启动失败', String(error))` 并 `app.quit()`，避免无窗口、无提示的挂起进程。`dialog` 从 `electron` 导入。
- 新增单实例锁：在 `whenReady` 之前调用 `app.requestSingleInstanceLock()`；未获得锁时 `app.quit()` 并跳过其余初始化，避免第二次启动并发打开同一 WAL 数据库、并行跑迁移。获得锁时注册 `second-instance`，将已有窗口从最小化恢复并聚焦。
- `createWindow()` 返回 `BrowserWindow`，供 `second-instance` 聚焦使用；窗口配置与加载逻辑不变。
- `window-all-closed` 与 `before-quit` 移入获锁分支，未获锁的进程不再注册这些生命周期副作用。

### 验证
- `npm run typecheck`：通过，无错误
- `npm test`：45 passed（11 files），无回归
- 启动失败与单实例属于 Electron 运行时行为，按简报不新增运行时测试；两条路径均只依赖 Electron 官方 API，无新增依赖。

### 决策 / 变化
- 单实例锁在模块顶层获取，早于 `whenReady`，符合 Electron 推荐顺序；`second-instance` 只处理“恢复 + 聚焦”，不在第二实例中重复创建数据库连接。
- 启动错误用 `String(error)` 展示，保留错误消息但不会让进程静默退出；`before-quit` 仍会关闭已创建的连接（未创建时 `closeDb()` 对 null 安全）。
- 未改 IPC 契约、渲染层或共享类型。

---

## 2026-10-18 · Task 11：渲染层界面

### 做了什么
- 新增 `src/renderer/src/api.ts`，以单一 `api` 导出 `window.api`，页面不直接散落全局访问。
- 替换 `src/renderer/src/main.tsx`：React 19 `createRoot` + `HashRouter`（适配 Electron `file://` 加载），并引入全局 `styles.css`。
- 替换 `src/renderer/src/App.tsx`：启动时调用 `bootstrap()`；无 profile 时只渲染 onboarding，onboarding 成功后把返回的 `Profile` 写回 boot 状态并进入主界面；主界面路由固定为 `/`（今日）、`/tree`（知识树）、`/settings`（设置），未知路径重定向回今日。
- 新增 `components/Layout.tsx`：顶栏显示品牌、学习日期与固定导航「今日 / 知识树 / ⚙」，不新增任何顶级入口。
- 新增 `components/MasteryBar.tsx` 与 `components/TreeNode.tsx`：掌握度条按 0–5 映射为填充宽度，树节点递归渲染标题、权重与掌握度。
- 新增 `pages/OnboardingPage.tsx`：称呼、考试日期、每日可用时间、四科 0–5 自评；把 `INVALID_ONBOARDING:<code,...>` 归一化为中文提示，保存中禁用按钮并显示「正在建立目标树…」。
- 新增 `pages/TodayPage.tsx`：首屏先呈现唯一主线卡（主线标签、计划分钟、实际分钟与完成质量输入、「标记完成」），其下是配套任务与今日打卡（睡眠 / 精力 / 心情 / 专注 / 一句话记录）；完成任务或打卡后重新调用 `getToday()`，计数与卡片状态随之刷新。
- 新增 `pages/TreePage.tsx`：四科整体掌握度使用其全部节点均值；模块显示分值，节点递归展示层级掌握度；无数据或读取失败都有明确文案。
- 新增 `pages/SettingsPage.tsx`：展示数据库路径、备份目录与版本，并调用 `exportBackup()`，成功时给出导出的 `.json` 路径。
- 新增 `styles.css`：暖纸色背景、单一墨绿 accent、衬线标题；无渐变装饰、无红绿黄状态色、无组件库；窄屏下打卡网格降为两列，常规窗口在 100–150% 缩放下仍保持单列可读。

### 验证
- `npm run typecheck`：通过，无错误
- `npm run build`：通过（main / preload / renderer 三段产物均生成，renderer 31 modules）
- `npm test`：45 passed（11 files），无回归
- 手动验收（`npm run dev`）未在本轮执行：当前环境无 DOM 测试与 GUI 自动化，需人工按简报 Step 12 走一遍 onboarding → 今日 → 完成 → 打卡 → 知识树 → 导出备份。

### 决策 / 变化
- 严格按简报实现，未新增依赖，未改主进程、preload 或共享类型。
- 与产品约束的偏差：主线性卡片旁的「换一个 / 锁定 / 标记卡住」在简报 Step 8 中未出现，且 `AppApi` 只暴露 `completeTask`，没有换任务 / 锁定 / 卡住的 IPC。为不引入无行为的占位按钮，本轮只交付「完成」；这三项需在后续任务中先扩展共享接口与主进程服务后再接入。已在任务报告中标注。
- 今日页与打卡按钮的提交失败沿用简报代码，仅 `finally` 复位 busy，未额外捕获错误；正常路径下 IPC 错误会表现为未处理的 Promise rejection，人工验收时应关注异常场景。
- onboarding 始终有默认考试日期 `2026-12-19`，与 P0 预估初试日期一致；真实日期仍以用户输入为准，不写死在主进程。

### 下次从这里开始
- Task 12：日历页（月视图 / 日视图），复用既有 `CalendarMonthView` / `CalendarDayView` 类型与主进程日历服务；完成后人工跑一遍全流程并检查备份文件。

---

## 2026-10-18 · Task 11 修复轮 1

### 做了什么
- **今日页写操作不再静默失败**：`TaskCard` 为 `completeTask` 增加 `catch` 与卡片内错误文案「完成失败：<原因>」，提交时清空旧错误；今日打卡的 `checkIn` 增加 `checkinBusy` 与 `checkinError`，失败显示「打卡失败：<原因>」，请求期间按钮禁用并显示「保存中…」。
- **睡眠输入在发送前校验**：`parseSleep` 将空字符串转为 `null`，非有限数或超出 0–24 的值直接返回 `undefined`，页面提示「打卡失败：睡眠小时需在 0–24 之间」并停止请求；实际分钟与完成质量输入也在 `onChange` 中夹取到允许区间。
- **错误原因不吞掉**：新增 `reasonOf`，剥掉 Electron `remote method` 外壳后保留领域错误码（如 `INVALID_DAILY_LOG`），校验失败不会被替换成泛化提示。
- **知识树补齐加载与空状态**：`TreePage` 增加 `loaded` 标志，读取中显示「正在读取知识树…」；`tree.length === 0` 时显示「暂无知识树数据，请重新完成引导。」，不再出现只有页头的空白页。
- **今日空态只在真的为空时出现**：主线为 `null` 但仍有配套任务时不再显示「今天的计划已清空」，该文案只保留给主线与配套都为空的场景。
- **设置读取失败可见**：`SettingsPage` 增加 `loadFailed`，`getSettings()` 拒绝时数据库、备份目录与版本三行都显示「读取失败」，而不是永久停留在「读取中…」或 `-`。
- **对比度修正**：导航激活态与「主线」标签的文字色由 `var(--accent)` 改为 `var(--ink)`，在 `--accent-soft` 背景上达到 AA；新增 `.form-error` 样式承接上述错误文案。
- 明确保留复审的 deferred 项：完成任意任务后 `load()` 会用已保存的 `dailyLog` 覆盖打卡表单，未保存的编辑仍会丢失；本轮未动。

### 验证
- `npm run typecheck`：通过，无错误
- `npm run build`：通过（main / preload / renderer 三段产物均生成，renderer 31 modules）
- `npm test`：45 passed（11 files），无回归（与修复前基线一致，未新增/修改测试）
- 写操作失败、空态与对比度仍属渲染层行为，当前无 DOM 测试与 GUI 自动化；需 `npm run dev` 人工复核：输入 25 小时睡眠应看到打卡错误、断网/异常 IPC 下完成失败应显示原因、空树与设置读取失败应有可见文案。

### 决策 / 变化
- 睡眠采用“发送前校验”而非静默夹取：用户输入 25 小时时明确告知合法区间，避免把错误值悄悄改成 24 后仍显示用户原来的数字。
- 完成失败与打卡失败使用各自的 section 级状态，互不遮蔽；`reasonOf` 保留原始领域码，便于人工排查。
- 仅改渲染层与开发日志，未触碰主进程、preload、共享类型或测试；无新增依赖。

### 下次从这里开始
- 最终复审：确认 deferred 的表单覆盖问题是否进入后续任务；人工跑 `npm run dev` 复核错误态、空态与主线性卡片的 150% 缩放显示。

---

## 2026-10-18 · Task 12：日历服务、月历界面与手动任务

### 做了什么
- **仓库层**：`taskRepo.ts` 新增 `listTasksForMonth`（按日期区间读取、过滤软删除，按日期 / 主线 / 优先级排序）与 `updateTaskDate`（改期并更新 `updated_at`）。`dailyLogRepo.ts` 在 Task 9 已有 `listDailyLogsBetween`，本任务直接复用，未重复实现。
- **服务层**：新增 `calendarService.ts`，提供 `monthBounds`、`getMonthView`、`getDayView`、`createManualTask`、`rescheduleTask`。月视图按天聚合 `taskCount` / `doneCount` / `plannedMin` / `hasCheckIn`，并返回整月任务；手动任务固定 `source = 'manual'`、`isMainline = false`、`status = 'todo'`；校验非法标题、分钟、日期与跨 profile 的任务改期。
- **IPC**：`shared/ipc.ts` 新增四个通道 `calendar:month`、`calendar:day`、`task:create`、`task:move` 及对应 `AppApi` 方法；`main/ipc.ts` 在既有 `createHandlers` 对象与 `registerIpc` 末尾接入；`preload/index.ts` 暴露同名方法。`env.d.ts` 因 `AppApi` 自动扩展无需改动。
- **渲染层**：新增 `pages/CalendarPage.tsx`：真实 7 列月历网格（周一开头、月初空格偏移）、今天 / 选中态、任务计数与打卡圆点、负荷条；右侧日详情展示任务、打卡状态、新建表单；双击日期把焦点移到新任务输入框；任务可拖到任意日期改期；勾选框完成并按计划分钟记录弱证据。`App.tsx` 增加 `/calendar` 路由；`Layout.tsx` 在「今日」与「知识树」之间加入「日历」，并在日历路由下使用 `content-wide`。
- **样式**：`styles.css` 追加月历网格、日详情、任务卡与窄屏单列布局（`max-width: 900px`），沿用暖纸色与单一墨绿 accent。
- **错误与忙碌态**：日历的创建 / 完成 / 改期均包裹 try/catch，失败时显示「添加失败 / 完成失败 / 改期失败：<领域错误码>」；创建按钮在途显示「添加中…」并禁用，勾选框在途禁用，拖拽在改期请求在途时禁用。改期失败不会乐观移动任务，因此任务停在原日期并同时显示失败原因，不会静默回弹。另用请求序号保证快速切月 / 切日时旧响应不会覆盖新视图。

### 验证
- `npm test -- tests/calendar.test.ts`：RED（找不到 `calendarService`）→ GREEN，4 passed（1 file；简报写 3 passed，实际测试文件含 4 个 it）
- `npm test`：49 passed（12 files），无回归（Task 11 后基线 45 passed / 11 files）
- `npm run typecheck`：通过，无错误
- `npm run build`：通过（main / preload / renderer 三段产物均生成，renderer 33 modules）
- 手动验收未在本轮执行：渲染层无 DOM 测试与 GUI 自动化，需人工 `npm run dev` 按简报 Step 9 复核网格偏移、双击聚焦、拖拽改期、勾选计数与今日页同步。

### 决策 / 变化
- `listDailyLogsBetween` 已在 Task 9 提前实现并带端点过滤，本任务复用而不重写；`dailyLogRepo.ts` 本任务无改动。
- 简报的 `CalendarPage` 示例没有忙碌态和错误文案，本轮按 Task 11 的约定补齐；同时把「读取失败」与「操作失败」分开，避免刷新错误遮蔽操作错误。
- 双击新建沿用简报行为：只把焦点移到输入框，不弹窗；提交仍使用右侧当前选中日期。
- 已完成任务仍可拖拽改期（与简报一致），未额外限制；若后续认为历史完成记录不应移动，可在服务层加状态校验。
- 未新增依赖、未改 schema、未改领域类型；`planService.ts` 仍未导入 `dailyLogRepo`，日历服务是独立读取路径。

### 下次从这里开始
- Task 13：集成测试、README 与最终验收。人工跑 `npm run dev` 时重点看：月初空格与周一对齐、150% 缩放下的 7 列可读性、拖拽期间失败提示、以及完成日历任务后今日页完成数是否同步。

---

## 2026-10-18 · P0 全部任务实现完成（自动验收通过，待人工验收）

### 做了什么
- P0 全部 13 个任务已实现：脚手架、SQLite、目标树、onboarding、规则规划、任务完成、打卡、知识树、备份、IPC、今日/日历/知识树三个主界面。P0 是否完成仍以计划 Task 13 Step 4 的人工验收为准，当前尚未执行。
- 新增端到端测试 `tests/integration.test.ts`：直接驱动 `createHandlers({ db, dbPath, backupDir, version })`，从空库 onboarding 一路验证今日计划、完成任务、打卡回读、手动任务新建/改期、月历计数与备份导出。完成主线时先记录任务关联节点的掌握度，再断言 `completeTask` 结果的 mastery 上升、且知识树读回同一新值；备份断言 JSON 中 `dailyLog.note` 为 `null`。不导入 Electron，不启动窗口。
- 新增 `README.md`：范围、环境、开发、测试、数据位置、备份与隐私、文档入口；补充导出路径（设置 → 导出备份）以及 `.db` 保留日记原文、JSON 将 `note` 置为 `null` 的契约。
- 复核 P0 计划勾选项：代码与自动化验证覆盖的步骤已勾选；依赖人工运行 Electron 的步骤保持未勾选，并在计划头部列为待人工验收。

### 验证
- `npm test`：50 passed（13 files）
- `npm run typecheck`：无错误
- `npm run build`：成功（main / preload / renderer 三段产物均生成）
- 手动验收：未在本轮执行。`npm run dev` 的窗口内检查（首次引导、主线视觉层级、150% 缩放、日历双击/拖拽、设置页导出、关闭重开数据仍在）仍需人工按计划 Task 13 Step 4 清单复核。

### 决策 / 变化
- 集成测试以简报为基础，日期夹具改为 2099-12-20 / 2099-12-21 并查询 2099-12，避免与真实当天的计划任务碰撞；掌握度断言改为比较完成前后同一节点的数值。备份脱敏断言保留：JSON 不含日记原文，`.db` 副本仍保留。
- 未新增依赖、未改 schema、未改业务代码；`planService.ts` 仍未导入 `dailyLogRepo`，代码中无网络请求与密钥。
- 计划文件只改勾选状态并追加一行待人工验收说明，未改写原有步骤与代码块。

### 下次从这里开始
- P1：使用记录采集与时间线；先单独写 P1 设计/计划，不要直接改 P0 schema。
- 在开始 P1 前，人工完成 P0 的 `npm run dev` 验收清单。

---

## 2026-10-18 · Task 13 修复轮 1

### 做了什么
- `tests/integration.test.ts` 的日期夹具从 2026-10-20 / 2026-10-21 移到 2099-12-20 / 2099-12-21，并改为查询 2099-12；避免真实当天生成的三条计划任务与手动任务同名同日，导致精确计数断言在特定日期失效。
- 掌握度断言改为先读取任务关联节点的完成前数值，再断言 `completeTask` 返回的 mastery 严格上升，随后从知识树读回同一节点并断言等于新值。原断言只看“存在 mastery > 0 的节点”，而 onboarding 自评已让大量节点大于 0，无法证明完成动作生效。
- `README.md` 新增「备份与隐私」：说明从「设置 → 导出备份」生成 `.db` 与 `.json`，`.db` 保留 `daily_log.note` 原文，JSON 将该字段置为 `null`。
- 修正上一节措辞：标题与正文改为「全部任务已实现、自动验收通过、待人工验收」，不再声称 P0 完成。

### 验证
- `npm test`：50 passed（13 files）
- `npm run typecheck`：无错误
- `npm run build`：成功

### 决策 / 变化
- 按复审意见只改测试与文案，不动业务代码、schema、计划文件勾选状态。
- 未处理复审 deferred 项：临时目录未清理、`db.close()` 未放入 `try/finally`；备份 `.db` 原文保留仍由 Task 9 测试覆盖。

### 下次从这里开始
- 人工执行 `npm run dev` 验收清单；通过后再把计划 Task 13 Step 4 的窗口内检查项勾选，并宣布 P0 完成。

---

## 2026-10-18 · P0 最终修复

### 做了什么
- **规划优先级分层**：`planService.generateDailyPlan` 不再因为“这一天有任何任务”而提前返回；幂等只以“已有真正主线”为准。没有主线但存在手动任务时，最早创建的手动任务被持久化为 `is_mainline = 1`；自动规划只使用 `dailyCapacityMin - 手动任务总分钟` 的剩余容量，最多补 2 条辅助任务，单条下限 10 分钟；剩余容量不足时只返回手动主线，绝不返回零任务。`buildPlan` 的 supporting 改为按 id 排除主线，避免存量双主线时静默吞掉一条任务。
- **晋升原子性（复审轮 2）**：手动任务晋升主线与自动补位写入在同一个 `db.transaction` 中完成；`selectDailyPlan` 只读、在事务外计算。任一步失败会整体回滚，日期保持“无主线”状态，下一次调用可干净重试，不会永久抑制自动规划。`markTaskMainline` 同时补上 `profile_id` 条件。
- **主线锁定**：`rescheduleTask` 对 `isMainline` 任务抛出 `MAINLINE_LOCKED`；日历页主线卡片不可拖拽，并在拖拽/改期失败时用既有错误条显示“主线任务不能改期”。普通手动任务与自动辅助任务仍可改期；已完成任务的可拖拽行为保持 P1 现状。
- **文案纠偏**：日历页不再声称勾选任务一定写弱证据，改为“只有关联了知识节点的任务才会写入学习证据”；引导页不再承诺“之后可以随时在设置里调整”，改为当前版本不支持修改。
- **重复引导**：`submitOnboarding` 在任何写入前检查已有非删除档案，命中时抛出 `PROFILE_EXISTS`；渲染层显示“本机已存在档案，不能重复完成引导”。
- **profile 隔离**：`getTaskById` 支持按 `profileId` 过滤，`completeTask` 与日历改期均传入调用方 profile；`linkTaskNode`、`createManualTask`、`applyEvidence` 沿 `knowledge_node → module → subject` 校验节点归属，跨档案节点抛 `NODE_NOT_FOUND`；备份 JSON 的 `knowledge_node`、`user_node_state`、`task`、`daily_log` 全部按当前 profile 过滤。
- **任务备注脱敏**：JSON 备份将 `task.notes` 置为 `null`，`.db` 副本保留原文，与 `daily_log.note` 规则一致。
- **文档**：计划中的 `planService` 代码块与仓库层/日历层相关代码块同步到修复后的实现，防止后续任务重新引入提前返回；设计文档 17 / 8.1 的 P0 验收差异按人工裁定标注为 P1 延后。

### 验证
- `npm test`：65 passed（13 files），新增 15 个回归测试覆盖手动主线与容量、晋升失败回滚与重试、主线锁定、证据条件、重复引导、跨 profile 完成与备份（含科目/节点不泄漏）、任务备注脱敏、IPC 通道完整性与双主线可见性。
- `npm run typecheck`：无错误。
- `npm run build`：成功。

### 决策 / 变化
- P0 只支持单档案，因此重复引导直接拒绝而非覆盖；不新增设置页编辑路径（P1）。
- 手动任务总量可以超过每日容量（用户明确选择），容量约束只作用于自动规划新增的任务。
- 既有 50 个测试保持通过，日记原文脱敏测试未削弱。晋升失败回滚测试用临时 SQLite trigger 注入真实写入失败，不依赖私有状态或测试专用分支。
- 未新增依赖、未改 schema、无网络请求；`planService.ts` 仍未导入 `dailyLogRepo`。

### 下次从这里开始
- 人工执行 P0 的 `npm run dev` 验收清单；P1 再实现设置页编辑、换一个/锁定/标记卡住、手动任务节点选择器与设计 17/8.1 的延后项。

---

## 2026-10-18 · Windows 打包（.exe）

### 做了什么
- **打包配置**：`package.json` 新增 `build` 段（electron-builder）：`appId: com.redratio.toknow`、`productName: ToKnow`、输出目录 `release/`；`files` 只收 `out/**/*` 与 `package.json`；`asarUnpack` 放行 `better-sqlite3`，让原生模块能从 `app.asar.unpacked` 加载。
- **产物**：`win.target` 同时产出 NSIS 安装包（可选安装目录、桌面与开始菜单快捷方式）和 portable 单文件 exe。
- **脚本**：新增 `npm run dist`（`electron-vite build && electron-builder --win`）；开发仍用 `npm run dev`。
- **数据目录连续性**：打包后 `productName` 会让 `app.getPath('userData')` 指向 `%APPDATA%\ToKnow`，而开发模式用的是 `%APPDATA%\toknow`。在 `src/main/index.ts` 顶部加 `app.setName('toknow')`，两种运行方式共用同一份 `toknow.db`，避免装了正式版之后开发期数据“消失”。
- **`.gitignore`**：加入 `release/`，构建产物不入库。

### 验证
- `npm run dist`：成功，生成 `release/ToKnow Setup 0.1.0.exe`（约 116 MB）、`release/ToKnow-0.1.0-portable.exe`（约 116 MB）、`release/win-unpacked/ToKnow.exe`。
- 直接启动 `release/win-unpacked/ToKnow.exe`：主进程与渲染进程均正常存活，`%APPDATA%\toknow\toknow.db` 被创建（4096 B），说明原生模块从 asar.unpacked 加载成功、`app.setName` 生效。验证后已关闭进程。
- `npm test`：65 passed（13 files）；`npm run typecheck` 通过。

### 决策 / 变化
- 只打 Windows x64（当前唯一目标平台），不引入自动更新与代码签名（P1 视需要）。
- 未配置应用图标，暂用 Electron 默认图标；补图标属于后续体验项，不阻塞验收。
- 打包不改变运行期行为：仍无网络请求、数据仍只在本地。

### 下次从这里开始
- 人工 GUI 验收：双击 `release/ToKnow-0.1.0-portable.exe`（免安装）走一遍引导 → 今日 → 日历 → 知识树 → 备份导出。P1 再考虑图标、安装包签名与自动更新。

---

## 2026-10-18 · P0.5 Task 1：数据库 v2 与仓库层

### 做了什么
- `src/main/db/migrate.ts`：`MIGRATIONS` 追加 v2。`study_profile` 新增 `intensity`（默认 `standard`）、`weekly_target_days`（默认 `6`）、`capacity_source`（默认 `user`）、`capacity_confidence`（默认 `0.5`）；新建 `material`、`task_step`、`ai_call_log` 三表及两个索引；`task` 新增 `material_id`（引用 `material`）、`material_ref`、`specificity`（默认 `coarse`）。`INIT_SQL` 未改动，`user_version` 仍按版本递增并保持幂等。
- `src/shared/types.ts`：新增 `Intensity`、`CapacitySource`、`MaterialKind`、`Specificity`、`Material`、`TaskStep`；`Profile` 增加四个强度/容量字段；`Task` 增加 `materialId`、`materialRef`、`specificity` 与可选 `steps`（本任务不填充）。
- `src/main/db/rows.ts`：`ProfileRow` / `mapProfile` 补四列，`TaskRow` / `mapTask` 补三列，新增 `MaterialRow` / `mapMaterial` 与 `TaskStepRow` / `mapTaskStep`。
- `src/main/repositories/profileRepo.ts`、`taskRepo.ts`：`insertProfile` 与 `insertTask` 写入新增列。
- 新建 `src/main/repositories/materialRepo.ts`：`listMaterials`（按 `profile_id` 与 `deleted_at IS NULL` 过滤，默认排除 `active = 0`，支持 `subjectId` / `includeInactive`）、`insertMaterial`、`updateMaterial`（按 `profile_id` 限定，缺失或已软删除抛 `MATERIAL_NOT_FOUND`）。
- 新建 `src/main/repositories/taskStepRepo.ts`：`listSteps`、`insertSteps`、`toggleStep`。三者都通过 `JOIN task` 校验 `t.profile_id = ? AND t.deleted_at IS NULL`；`toggleStep` 设置 / 清空 `done_at`，越权或任务已删除抛 `STEP_NOT_FOUND`。
- 既有 `Profile` / `Task` 构造点补齐新字段：`onboardingService`、`planService`、`calendarService`、`tests/helpers/db.ts`、`tests/backup.test.ts`、`tests/planService.test.ts`。
- 新增 `tests/migration-v2.test.ts`（v1 → v2 无损升级、幂等）与 `tests/materialRepo.test.ts`（资料过滤、软删除、跨 profile 更新、步骤顺序、跨 profile 读写与勾选）。

### 验证
- `npx vitest run tests/migration-v2.test.ts tests/materialRepo.test.ts`：RED（缺 `intensity`、仓库模块不存在）→ GREEN，8 passed（2 files）
- `npm test`：73 passed（15 files），无回归（P0 基线 65 passed / 13 files）
- `npm run typecheck`：通过，无错误

### 决策 / 变化
- 与简报签名的唯一偏离：`listSteps` 与 `insertSteps` 增加必填 `profileId` 参数（`listSteps(db, taskId, profileId)`、`insertSteps(db, taskId, steps, profileId)`）。`task_step` 没有 `profile_id`，若不传入档案就无法执行“必须按 `t.profile_id` 过滤”的全局约束；其余签名与简报一致。
- 迁移测试的 v1 fixture 补齐了 `subject` 与 `task` 最小表：真实 v1 数据库包含 `INIT_SQL` 全量 schema，而 v2 的 `ALTER TABLE task` 要求该表存在；测试意图（保留旧行、默认值、幂等）不变。
- `listMaterials` 排除 `deleted_at IS NOT NULL`；`active = 0` 默认隐藏但可用 `includeInactive` 取回。本任务未新增删除函数，软删除字段留给后续服务写入。
- `Task.steps` 保持可选且仓库不填充，Task 6 再接入步骤读取；未新增依赖。

### 下次从这里开始
- Task 2：资料库服务与 IPC（`materialService`、`material:*` 通道），直接复用 `materialRepo` 与本次新增类型。

---

## 2026-10-18 · P0.5 Task 2：资料库服务与 IPC

### 做了什么
- `src/shared/types.ts`：新增 `MaterialInput`（`subjectCode` 限定为 `math | english | politics | 825`，`title`、`kind`，可选 `edition` / `note`）、`MaterialPatchInput`（只含 `title`、`kind`、`edition`、`note`、`active`）与 `MaterialListOptions`（`subjectId`、`includeInactive`）。
- 新建 `src/main/services/materialService.ts`：
  - `listMaterials(db, profileId, opts?)`：直接委托 `materialRepo`，返回扁平数组，不做分组；默认排除停用与软删除资料；非对象 options 按“无选项”处理。
  - `createMaterial(db, profileId, input)`：先校验 payload 形状（非对象 / 非字符串标题一律抛 `INVALID_MATERIAL:title_required`），`title` 与可选文本字段再 `trim`；`kind` 在进入 SQLite 前按白名单校验，非法值抛 `INVALID_MATERIAL:kind_invalid`；按 `profile_id + code`（且未软删除）解析科目，找不到或 code 非字符串抛 `SUBJECT_NOT_FOUND`；随后交给 `insertMaterial`（跨档案科目校验仍由仓库层负责，未重复实现）。
  - `updateMaterial(db, profileId, id, patch, now?)`：只复制允许修改的字段到仓库补丁，`profileId` / `subjectId` 等多余字段在运行时被丢弃；空 / 非字符串标题抛 `INVALID_MATERIAL:title_required`，非法 `kind` 抛 `INVALID_MATERIAL:kind_invalid`，非布尔 `active` 抛 `INVALID_MATERIAL:active_invalid`；归属校验与软删除资料由仓库层抛 `MATERIAL_NOT_FOUND`。
- 接通三处 IPC：`src/shared/ipc.ts` 增加 `material:list` / `material:create` / `material:update` 常量与 `AppApi.listMaterials` / `createMaterial` / `updateMaterial`；`src/preload/index.ts` 转发；`src/main/ipc.ts` 增加 handler，三个方法都通过 `requireProfile()` 取当前档案。
- 测试：新增 `tests/materialService.test.ts`（创建时按 code 解析科目与 trim、空标题、非法 kind、畸形 payload、未知/跨档案科目、扁平列表、按科目过滤、停用与软删除默认隐藏、非对象 options、更新白名单字段与归属不可变、非法 kind/active、跨档案更新不可达）；扩展 `tests/ipc.test.ts`，在引导流程后走一遍资料创建/列表/更新，并锁定三个通道名。

### 验证
- `npx vitest run tests/materialService.test.ts tests/ipc.test.ts`：17 passed（2 files）
- `npm test`：91 passed（16 files），无回归（Task 1 基线 76 passed / 15 files）
- `npm run typecheck`：通过，无错误

### 决策 / 变化
- 服务函数保持“db、profileId 在前”的既有风格，而不是简报里省略上下文的 `listMaterials()` 形态；IPC 层的 `requireProfile()` 负责提供 profileId。
- `listMaterials` 透传可选的 `subjectId` / `includeInactive`：列表仍是扁平数组，仅把仓库已有的过滤能力暴露给设置页；分组仍留给 UI。
- `updateMaterial` 采用“只复制白名单字段”而非对多余字段抛错：满足“永不修改 profileId / subjectId”，也与仓库补丁类型保持一致。
- `createMaterial` 按评审意见移除未使用的 `now` 参数（`insertMaterial` 自行取 `Date.now()`）；`updateMaterial` 仍保留 `now` 以便注入时间。未改动 Task 1 的仓库层写入签名。
- `MaterialListOptions` 只在 `src/shared/types.ts` 声明，`materialRepo` 改为从 shared 导入，消除重复定义。
- 未新增依赖；未读取或导入 `dailyLogRepo`。

### 下次从这里开始
- Task 3 可继续复用 `materialService`；Task 5（引导）与 Task 9（设置页）通过 `window.api.listMaterials / createMaterial / updateMaterial` 接入。

---

## 2026-10-18 · P0.5 Task 3：AI 适配器、密钥与设置

### 做了什么
- **依赖**：新增 `zod@^4`（4.6.7），用于模型输出的运行时 schema 校验。
- **`src/main/repositories/settingRepo.ts`**：`getSetting<T>`（缺失或损坏的 JSON 回退默认值）、`setSetting`（UPSERT，写 `updated_at`）、`deleteSetting`。
- **`src/main/ai/secretStore.ts`**：`SecretStore` 接口（`available/encrypt/decrypt`）与 `createSecretStore(impl?)`。默认实现通过 `createRequire` 惰性加载 Electron `safeStorage`，模块顶层不 import `electron`；主进程在 `src/main/index.ts` 用注入的 `safeStorage` 适配器（base64 密文）构造真实 store，测试注入明文假实现。
- **`src/main/ai/modelAdapter.ts`**：`chatJson(cfg, apiKey, messages, schema, fetchImpl?, retryDelayMs?)`。OpenAI 兼容 `POST {baseUrl}/chat/completions`，请求体含 `model`、`messages`、`temperature: 0.2`、`response_format: { type: 'json_object' }`；`AbortController` + `timeoutMs`；429/5xx 只重试一次（退避可注入，默认 100ms）；错误仅暴露裸码 `AI_TIMEOUT`、`AI_HTTP_<status>`、`AI_INVALID_JSON`、`AI_SCHEMA_MISMATCH`（另有 `AI_NETWORK` / `AI_INVALID_RESPONSE`），不包含密钥与响应正文。
- **`src/main/ai/aiService.ts`**：`DEFAULT_AI_CONFIG`、`getAiConfig`、`getAiSettings`（`AiSettingsView` 只含 `hasKey`、`keyMask`、`secretsAvailable`）、`saveAiSettings`（配置写 `ai.config`，密文单独写 `ai.keyCipher`；`apiKey` 为 `undefined` 保持、`null` 清除、非空字符串替换；加密不可用时拒绝保存密钥但允许保存其他配置）、`getAiApiKey`（仅主进程内使用）、`testAiConnection`（无 Key 返回 `{ ok:false, errorCode:'NO_KEY' }`；最小 `{"ping":true}` 请求、10s 超时、不写配置/业务表/`ai_call_log`）。
- **IPC**：`src/shared/ipc.ts` 新增 `ai:settings:get`、`ai:settings:save`、`ai:test` 与 `AppApi.getAiSettings/saveAiSettings/testAiConnection`；`preload` 转发；`main/ipc.ts` 的 `HandlerContext` 增加 `secrets: SecretStore`，三个 handler 全部接通。`AiConfig`、`AiSettingsView`、`AiSettingsSaveInput`、`AiTestResult` 放入 `src/shared/types.ts`。
- **设置页**：新增「AI 模型」分区：启用开关、Base URL、模型、API Key（已配置时显示 `sk-••••ab12` 掩码与「更换」）、发送前确认、超时、保存与测试连接按钮。测试连接有 idle / testing / success（延迟 + 模型）/ failure（裸原因映射，无堆栈）状态；`secretsAvailable === false` 时显示“系统不支持加密存储”并禁用 Key 输入，其他设置仍可保存。只补充了分区堆叠与内联复选框的少量类，未做视觉改版。
- **测试**：新增 `tests/modelAdapter.test.ts`（合法 JSON、非法 JSON、schema 不匹配、超时、429 后成功、5xx 重试一次、4xx 不重试、错误不含 Key/正文、请求体与请求头断言）与 `tests/aiSettings.test.ts`（默认值、掩码与 `hasKey`、明文不落库不返回、`apiKey` 的保持/清除语义、加密不可用路径、已有密文但不可解密、无 Key 时 `NO_KEY`、测试连接成功与失败、不写业务数据、配置校验）。新增 `tests/helpers/secrets.ts`；`tests/ipc.test.ts` 与 `tests/integration.test.ts` 的 `createHandlers` 补 `secrets`，并在 IPC 流程中覆盖 AI 三个 handler。

### 验证
- `npx vitest run tests/modelAdapter.test.ts tests/aiSettings.test.ts`：RED（模块不存在）→ GREEN，17 passed（2 files）
- `npm test`：**108 passed（18 files）**，无回归（Task 2 基线 91 passed / 16 files）
- `npm run typecheck`：通过，无错误
- `npm run build`：成功（main 65.82 kB / preload 2.05 kB / renderer 694.32 kB）

### 决策 / 变化
- `AiSettingsView` 在简报的 `hasKey` / `keyMask` 之外增加 `secretsAvailable`：设置页需要区分“未配置 Key”和“系统不支持加密存储”，否则无法提示用户选择不保存。
- `chatJson` 增加第 6 个可选参数 `retryDelayMs`（默认 100ms），让测试传 0，满足“测试不等待长睡眠”的约束；正常调用方无需关心。
- `apiKey` 的保存语义定为：`undefined` 保持、`null` 清除、空/纯空白字符串视为保持；避免设置页空输入框误删已保存密钥。
- 测试连接返回联合类型 `{ ok:true, latencyMs, model } | { ok:false, errorCode }`，渲染层只显示映射后的原因，不解析错误对象或堆栈。
- 测试连接使用已保存配置而不是页面未保存的草稿，设置页明确标注“测试连接使用已保存的配置”。
- 未新增网络访问；所有测试注入假 fetch，超时用例只等待 10ms，重试用例退避为 0。

### 下次从这里开始
- Task 4：能力注册表与上下文白名单。可复用 `getAiConfig` / `getAiApiKey` / `chatJson`；`aiService.run` 在无 Key 或未启用时走 fallback，并新增 `ai:run` IPC。

---

## 2026-10-18 · P0.5 Task 3 修复轮（评审：1 Critical / 2 Important / 7 Minor）

### 做了什么
- **Critical：首次输入 Key 被丢弃**。设置页不再用「更换」状态门控密钥提交；新增纯函数 `src/renderer/src/lib/aiSettingsForm.ts` 的 `buildAiSettingsSavePayload(draft, current)`：只要输入框有非空值就发送 `apiKey`，空白则省略（保留旧 Key），显式清除才发送 `null`。设置页改为保存 `AiSettingsDraft`，保存与「清除 Key」都走该纯函数。新增 `tests/aiSettingsForm.test.ts`（6 个 Node 用例）覆盖首次输入、已配置空白、更换后输入、显式清除与草稿不回填掩码。
- **Important：DeepSeek JSON 模式 400**。`chatJson` 在 messages 不含 `json` 时追加一条 system 指令，并默认发送 `max_tokens: 2048`（`ChatJsonOptions.maxTokens` 可覆盖）；测试连接探针改为 `请只返回 json：{"ping":true}`。测试连接的假 fetch 在 prompt 缺少 `json` 或 `max_tokens < 1024` 时返回 400，旧实现会直接失败。
- **Important：超时未覆盖响应体读取**。`requestOnce` 现在让同一个 `AbortController` 与定时器贯穿 `fetch` 和 `response.json()`，并用 `Promise.race` 兜底不响应 abort 的 body；新增「headers 立即返回、body 200ms 后才完成、timeout=30ms」用例，断言 `AI_TIMEOUT` 而不是挂起。
- **Minor 4**：已配置 Key 时显示「清除 Key」按钮（`secretsAvailable === false` 也显示），通过 `apiKey: null` 删除密文与掩码。
- **Minor 5**：`http:` 仅允许 `localhost` / `127.0.0.1`，其余抛 `INVALID_AI_CONFIG:insecure_url`；`https:` 不受影响。
- **Minor 6**：保存时把非敏感掩码写入 `ai.keyMask`；`getAiSettings` 只读掩码、不再解密。新增“读取设置不调用 decrypt”的测试。`getAiApiKey` 仍是唯一解密入口。
- **Minor 7**：`ai.config`、`ai.keyCipher`、`ai.keyMask` 的写入/删除包在单个 `db.transaction` 内。
- **Minor 8**：渲染层 `codeFromError` 无法解析时返回 `UNKNOWN`，保存/测试失败统一显示通用文案，不再回显原始 IPC 错误。
- **Minor 9**：`testAiConnection` 优先返回响应里的 `model`（经 `ChatJsonMeta` 捕获），缺失时回退到配置模型。
- **Minor 10**：`tests/aiSettings.test.ts` 改用 `tests/helpers/secrets.ts`，删除重复的弱实现；测试计数与报告同步更新。

### 验证
- `npx vitest run tests/modelAdapter.test.ts tests/aiSettings.test.ts tests/aiSettingsForm.test.ts`：26 passed（3 files）
- `npm test`：**117 passed（19 files）**（修复前 108 / 18）
- `npm run typecheck`：通过
- `npm run build`：成功（renderer 695.46 kB）
- **GUI 实测**（隔离 `--user-data-dir`，CDP 驱动）：全新档案进入设置页 → 输入 `sk-gui-test-ab12` → 不点「更换」直接保存 → 页面显示 `sk-••••ab12` → 点「清除 Key」→ 回到密码输入框。截图：`.superpowers/sdd/2026-10-18-ai-first-p05/task-3-settings.png`。验证进程已退出，临时数据目录已清理。

### 决策 / 变化
- `chatJson` 第 6 个参数仍是 `retryDelayMs`，第 7 个新增可选 `ChatJsonOptions`（`maxTokens` / `meta`）；Task 4 现有的 5 参数调用不受影响。
- 旧数据库若已有 `ai.keyCipher` 但没有 `ai.keyMask`，设置页显示 `••••`；下次保存或更换 Key 时会补写掩码。未做启动时回填，避免读取设置时解密。
- 未改动 `AiSettingsView` 的 `secretsAvailable` 扩展与 `testAiConnection` 的 `{ok:false,errorCode}` 返回形态（评审未要求改）。

### 下次从这里开始
- Task 4：能力注册表与上下文白名单；复用 `getAiConfig` / `getAiApiKey` / `chatJson`。

---

## 2026-10-18 · P0.5 Task 4：能力注册表与上下文白名单

### 做了什么
- **`src/main/ai/aiContext.ts`**：唯一 AI 上下文构建入口。从 `profileId + locator` 重新读取数据，逐字段手工挑选 `profile`、`materials`、`node`、`task`（含步骤）、`recentCompletion` 与当周任务标题；模块顶部注释完整列出设计文档 §3.5 的白名单。绝不 import `dailyLogRepo`，`daily_log.note`、`task.notes`、`material.note` 均不会进入上下文。
- **`src/main/ai/capabilities/types.ts`**：`Capability<I, O>` 契约（id / input / output / systemPrompt / buildUserMessage / fallback）。
- **`src/main/ai/capabilities/schemas.ts`**：五个能力的输入/输出 Zod schema；`onboard.interview` 与 `task.concretize` 的字段和边界严格按简报，其余三个保持同构。
- **`src/main/ai/capabilities/prompts.ts`**：统一系统提示词：只输出 JSON、使用简体中文、不得编造材料、材料必须来自给定列表。另提供 `truncate` / `clampInt` / 强度中文标签。
- **`src/main/ai/capabilities/{onboardInterview,taskConcretize,taskDebrief,nodeAsk,logQuickCapture}.ts`**：五份能力契约，每份都有规则回退。`task.debrief` 的回退用关键词做基础卡点分类；其余回退保持保守、可解释。
- **`src/main/ai/capabilities/registry.ts`**：`register` 在注册时校验六个必需字段与 zod schema，缺失/重复立即抛错；`getCapability` 未注册抛 `UNKNOWN_CAPABILITY`；`listCapabilities()` 返回设计地图全部 12 项，本轮 5 项 implemented。
- **`src/main/ai/aiService.ts`**：新增 `run(db, secrets, profileId, { capability, input, locator }, fetchImpl?, retryDelayMs?)`。先校验能力与输入，再用 `buildContext` 重建上下文；未启用/无 Key 短路为 `source:'fallback', errorCode:'AI_DISABLED'` 且不写日志；真实调用失败（超时/网络/非法 JSON/schema 不匹配）记录一行 `ai_call_log` 后返回 fallback，永不把 AI 错误抛给渲染层。`task.concretize` 成功后若 `materialId` 不在本次材料列表，置 `null` 并保留 `suggestedMaterial`。
- **IPC 三层**：`src/shared/types.ts` 增加 `AiLocator` / `AiRunRequest` / `AiRunResult` / `AiCapabilityInfo`；`IPC.aiRun = 'ai:run'` 与 `AppApi.runAi`；preload 转发；`main/ipc.ts` 的 handler 用 `requireProfile().id` 提供 profileId，渲染层传入的上下文被完全忽略。
- **辅助**：`profileRepo.getProfileById`，以便按当前档案读取画像（`getActiveProfile` 只返回最新活跃档案）。

### 验证
- `npx vitest run tests/aiContext.test.ts tests/capabilities.test.ts`：13 passed（2 files）
  - 上下文不含 `SECRET_DIARY_SENTINEL` / `SECRET_NOTE_SENTINEL` / `material.note`；profile A 的上下文（包括伪造跨档案 locator）不含 profile B 的材料、节点或任务。
  - 未注册能力、非法输入（fetch 前抛错）、无 Key 不 fetch、非法 JSON 回退、未知 `materialId` 置空、五个 fallback 均通过自身 schema、12/5 能力地图、`ai_call_log` 每次真实尝试恰好一行且禁用路径零行。
- `npm test`：**130 passed（21 files）**，无回归（Task 3 基线 117 / 19）
- `npm run typecheck`：通过
- `npm run build`：成功（main 92.53 kB / preload 2.14 kB / renderer 695.46 kB）

### 决策 / 变化
- `run` 的第二个参数是 `SecretStore`（与 `getAiSettings` / `saveAiSettings` / `testAiConnection` 一致），简报中的四参形式无法解密 Key，因此显式注入；IPC handler 从 `HandlerContext.secrets` 传入。
- `aiContext` 为读取任务步骤 import 了 `taskStepRepo`（简报的 import 列表未提，但设计文档要求 `task.debrief` 看到步骤）；仍不 import `dailyLogRepo`。
- `AiContext` 增加可选 `weekTaskTitles`，仅用于 `log.quickCapture` 的“当周任务标题”白名单；不包含备注或日记。
- 每次 `run` 只在真正发起 `chatJson` 后写一条日志；HTTP 429/5xx 的内部重试仍属于同一次尝试，不重复记录。模型名优先取响应 `meta.model`，缺失时用配置模型。
- 输入 schema 违规抛 `INVALID_CAPABILITY_INPUT:<id>`，未知能力抛 `UNKNOWN_CAPABILITY`；这两类之外，AI 侧失败一律回退。
- 未新增依赖；时间仍为 Unix ms；未写任何请求/响应正文到日志。

### 下次从这里开始
- Task 5：引导第 4 步通过 `window.api.runAi({ capability:'onboard.interview', input:{ answers }, locator:{} })` 获取可编辑草案；无 Key 时隐藏该步即可，不会收到异常。

---

## 2026-10-18 · P0.5 Task 5：引导重做（强度档位 / 动态资料库 / AI 追问）

### 做了什么
- **共享档位**：新增 `src/shared/intensity.ts`，严格按简报落地 `floor`（180 分钟 / 5 天）、`standard`（300 / 6）、`sprint`（420 / 7）三档及 `hint`；`resolveIntensity` 让预设覆盖客户端容量与每周天数（`capacitySource='intensity'`），`custom` 使用用户值（`capacitySource='user'`）。
- **输入 v2**：`OnboardingInput` 增加 `intensity` / `weeklyTargetDays` / `materials: OnboardingMaterialDraft[]` 与可选 `interview`；`OnboardingResult` 返回 `{ profile, warnings }`，空资料返回 `materials_empty`。IPC 增加 `profile:onboarding:preview`、`getOnboardingPreview` 与 preload 暴露。
- **服务事务**：`submitOnboarding` 在单个事务内先查重（`PROFILE_EXISTS`，早于校验与写入）→ `validateOnboarding` → 插 profile（`capacityConfidence=0.5`）→ seed 目标树 → 按 `subject.code` 映射写入 materials（`note=null`）→ 更新四科自评 → 有确认的 AI 数据时写 `setting` 键 `profile.traits`。`interview.answers` 不落库。校验覆盖简报全部错误码：真实日历日期（`isCalendarDate`）、预设档位跳过容量/天数校验、自评只允许四科且为 0–5 有限数、资料标题/类型/科目/数量、三问答案与 AI 接受容量。
- **规则预览**：新增 `src/main/services/onboardingPreviewService.ts`，纯函数，选择自评最低科目（`math/english/politics/825` 固定平局顺序），构造草稿 `AiContext` 后调用 `taskConcretize.fallback`；不联网、不读设置/密钥、不写 DB。
- **五步引导页**：`OnboardingPage.tsx` 重写为 `01 身份 / 02 强度 / 03 资料 / 04 AI 追问 / 05 确认`。档位卡 + 自定义输入；按科目分组的预设 chips、自由添加、就地编辑/删除；只在首次进入第 4 步检查一次 AI 设置；发送前内联确认（逐条展示资料的名称、类型与科目以及三问答案）；AI 草案的容量滑块（-60..60）、风险科目与画像条目均可取消；AI 不可用时显示规则草案并**不**提交 interview；重试保留答案；第 5 步摘要 + 规则预览 + 中文错误映射；Enter 前进/提交（textarea、按钮、链接、select 与 IME 组合输入除外），`focus-visible` 样式。
- **测试**：重写 `tests/onboarding.test.ts`，新增 `tests/onboardingPreview.test.ts`，并同步 `tests/ipc.test.ts` / `tests/integration.test.ts` 的新输入与返回形状。

### 验证
- RED（实现前）：`tests/onboardingPreview.test.ts` 失败于 `Cannot find module '../src/main/services/onboardingPreviewService'`；`tests/onboarding.test.ts` 10 个失败，含 `exam_date_invalid` 被旧实现报成 `exam_date_past`、`submitOnboarding` 仍返回 `Profile` 导致 `profile/warnings` 为 `undefined`、缺少档位/资料/interview 支持。
- `npm test`：**169 passed（23 files）**（基线 144 / 21）
- `npm run typecheck`：通过
- `npm run build`：成功（main 104.93 kB / preload 2.28 kB / renderer 737.08 kB，CSS 14.05 kB）
- **GUI 实测**（隔离 `--user-data-dir` + CDP）：无 Key 路径完整走完五步（4 张档位卡、4 条材料、无 Key 提示、预览卡、完成引导，落库 `intensity=standard`、`capacitySource=intensity`、材料 `note=null`）；AI 路径用 `127.0.0.1` 本地 mock OpenAI 服务（未使用真实 Key/网络），确认面板逐条显示 `标题（中文类型）· 科目`，mock 返回容量 -30 / 风险 825 / 两条画像，落库 `dailyCapacityMin=270`、`capacitySource=ai`、`profile.traits` 含 `riskSubjects`、`acceptedCapacityMin` 与 `source:'ai'`，三个答案哨兵在所有表中均不存在。截图：`task-5-ai-draft.png`、`task-5-preview.png`。

### 决策 / 变化
- `materials` 的草稿类型命名为 `OnboardingMaterialDraft`（`subjectCode` 而非 `subjectId`），引导期还没有 subject id；服务在 seed 后按 code 映射。
- 预设档位不校验客户端容量/每周天数，因为会被预设覆盖；非法档位仍按自定义路径校验，避免越界值进入落库逻辑。
- 预览服务只返回 `OnboardingPreview` 声明的五个字段（显式 pick），不再暴露 `taskConcretize.fallback` 的 `materialId` / `materialRef` / `suggestedMaterial`。
- `profile.traits` 在存在已确认的 traits、风险科目或 acceptedCapacityMin 时写入；未确认的 AI 草案与 interview 原文均不落库。
- 未修改 `src/main/ai/**`，未新增运行时依赖，未做 Task 6/7。

### 修复轮 1（评审）
- **发送门控与竞态**：新增纯模块 `src/renderer/src/lib/onboardingInterview.ts`（reducer + selectors）。首次发送、重试 AI、错误重试都只能先 dispatch `confirm`，确认面板的「发送」是唯一触发 `api.runAi` 的入口。每次请求分配递增 `requestId` 和上游签名；跳过、重试、上游变化或旧 requestId 的响应一律丢弃。发送中隐藏/禁用跳过与“下一步”，只有 `phase='draft'`、`source='ai'` 且草案签名与当前强度/容量/资料/回答一致时 `selectAcceptedInterview` 才返回数据。
- **确认面板**：逐条列出 `标题（中文类型）· 科目`，并明确发送不含备注、版本或日记。
- **上游失效**：修改档位、容量、资料或三问回答会让旧草案显示失效提示，旧容量与画像不会落库。
- **风险科目**：`OnboardingInterviewInput` 增加 `acceptedRiskSubjects`；服务去重、按固定科目顺序写入 `profile.traits.riskSubjects`；第 5 步摘要显示；取消 chip 后不再提交。
- **其他**：`localToday` 改用 `getStudyDate`；trait 按 key 去重且渲染使用 `key-index`；预览显式 pick 五个字段；`validateOnboarding(null)` 返回 `['input_invalid']`，提交抛 `INVALID_ONBOARDING:input_invalid`；Enter 排除 `SELECT`，第 3 步自由输入 Enter 添加资料，删除资料清除资料错误并补 `aria-label`，第 5 步提交中禁止重复点击；删除未使用的导出与多余类型断言。
- 新增 `tests/onboardingInterview.test.ts`（7 个用例）及服务/预览补充用例；新增预览在 DB 已启用 AI 时仍不调用 fetch 的测试。RED：模块不存在导致 3 个测试文件失败，另有 `input_invalid`、`riskSubjects`、预览 `Object.keys` 断言失败。

### 下次从这里开始
- Task 6：任务具体化、计时与复盘；可复用 `onboardingPreviewService` 的规则回退入口和 `profile.traits` 画像。
- 渲染层尚无 DOM 级自动化测试；五步交互目前依赖手工 CDP 验收，后续可补 Playwright/Testing Library。

---

## 2026-10-18 · P0.5 Task 6：任务具体化、步骤、计时与完成复盘

### 做了什么
- **DB v3**：新增 `ALTER TABLE task ADD COLUMN done_criteria TEXT`；`MIGRATIONS` 增加 v3，v1/v2 原样保留。`Task` / `TaskRow` / `mapTask` / `insertTask` 同步 `doneCriteria`；旧 v2 库升级后 `user_version=3`，旧任务 `done_criteria` 为 `NULL` 且可写。
- **规则草稿单一来源**：新增 `src/main/ai/capabilities/concretizeRule.ts` 的 `buildRuleDraft(ctx, input)`。材料优先级为「任务已绑定材料 → 同科目第一条 → 材料库第一条」；标题为 `材料名 · 节点/任务标题`（截 60），计划时长 `clamp(task.plannedMin ?? capacity/4, 10, 120)`，两步约 70%/剩余。`taskConcretize.fallback` 与引导首日预览都委托它，不再保留第二套规则。
- **`taskDraftService`**：
  - `concretizeTask` 只按 profile 校验任务、取 `listNodeIdsForTask()[0]` 后调用 `task.concretize`，不写 task/task_step；未知 `materialId` 由既有后处理置空。
  - `confirmTaskDraft` 事务内更新 `title/material_id/material_ref/planned_min/specificity='concrete'/done_criteria/updated_at`，删除旧步骤后按顺序插入；标题 1–60、计划 10–180、步骤 1–6（文本 1–60、分钟 1–120）、引用 ≤60、完成标准 1–80；跨档案资料抛 `MATERIAL_NOT_FOUND`，零写入；其余校验抛 `INVALID_TASK_DRAFT:<field>`。
  - `debriefTask` 走 `task.debrief`，`run` 失败只返回 fallback；`applyDebrief` 把 `blockerType` 写入该任务最新一条 evidence 的 `meta_json`，`nextAction` 写入 `task.notes`（≤200，不进 AI 上下文），无 evidence 时 no-op。
- **今日笔记**：`todayService.appendDailyLogNote` 读取学习日（04:00 边界）当天日志，`note` 追加一行并保留 sleep/energy/mood/focus；无日志时其余字段为 null，文本截 600。`todayService` 仍是 daily_log 的唯一读取者。
- **仓库**：`deleteStepsForTask`（profile 校验）、`getLatestEvidenceForTask` / `updateEvidenceMeta`（新增 `evidenceRepo.ts`）、`setTaskNotes`、`updateTaskDraft`。
- **IPC / 类型**：新增 `TaskDraft`、`ConfirmTaskDraftInput`、`ApplyDebriefInput`、`AppendDailyNoteInput`、`ConcretizeDraft`、`DebriefDraft`；通道 `task:concretize`、`task:confirmDraft`、`task:toggleStep`、`task:debrief`、`task:applyDebrief`、`log:appendNote`，四处同步并由 `requireProfile()` 保护。`getTodayView` 给主线/配套任务附上有序 `steps`。
- **渲染层**：新增 `TaskSteps`（逐条勾选、单项 busy、失败保留状态并可重试）、`TaskTimer`（开始/暂停/结束、`mm:ss`、`sessionStorage` 键 `toknow.timer.<taskId>`、刷新恢复、结束向上取整分钟并清存储）、`TaskDebrief`（留空只完成；非空先完成再复盘；AI 成功展示可编辑卡点/下一步；fallback 追加今日笔记并提示；失败保留原文可重试）。`TodayPage` 任务卡展示材料引用、完成标准、步骤、计时与完成区；粗任务可展开规则/AI 草稿，确认前不写库。
- **测试**：新增 `tests/taskDraft.test.ts`（12）与 `tests/taskSteps.test.ts`（3），更新 `tests/migration-v2.test.ts` 到 v3，并同步 `tests/onboardingPreview.test.ts` 的标题断言（规则统一后的有意变化：`真题 · 传统阅读`、`1000 题 · 函数、极限与连续`）。

### 验证
- RED（实现前）：`npx vitest run tests/migration-v2.test.ts` 2 failed —— v3 列写入报 `SQLITE_ERROR: no such column: done_criteria`，且 `user_version` 仍为 2（expected 3）。
- `npm test`：**184 passed（25 files）**（基线 169 / 23）
- `npm run typecheck`：通过
- `npm run build`：成功（main 116.85 kB / preload 2.99 kB / renderer 755.71 kB，CSS 16.45 kB）
- **GUI 实测**（隔离 `--user-data-dir` + CDP，无 Key 路径）：引导建档案 → 今日页粗任务（`主线 · 传统阅读`）→「细化这条」出现「规则草稿」（标题 `1000 题 · 传统阅读`）→ 确认后 `specificity=concrete`、2 条有序步骤、材料引用 `1000 题 · 自选范围`、完成标准显示 → 勾选第一步（落库 `done=1`）→ 计时约 2 秒 → 结束得到实际 1 分钟 → 填写「时间来不及，最后两道没写完」并标记完成 → 提示「AI 暂时不可用，原文已记入今日笔记。」→ 任务卡显示「已完成 · 实际 1 分钟」，`daily_log.note` 为原文、`completedCount=1/3`。AI 成功路径未使用真实 Key/网络，由已有 capabilities/aiService 测试覆盖。
- 临时进程与数据目录已清理。

### 决策 / 变化
- 规则草稿的返回类型是 `ConcretizeOutput & { specificity:'coarse' }`：额外字段只用于渲染层标注；`ConcretizeOut.safeParse` 仍然通过，IPC 输出不改变既有契约。
- 规则材料优先级严格按简报：任务绑定 → 同科目 → 材料库第一条；因此当节点科目没有资料时，可能选中其他科目的第一条材料（标题可见，确认前用户仍可改引用）。
- `toggleStep` 的 IPC 通道 `task:toggleStep` 是简报 UI 要求的必要补充，仓库层已按 profile 校验。
- 未新增运行时依赖；页面加载/切页不联网，只有「细化这条」「标记完成（含复盘）」会调用 AI；`planService` 仍不 import `dailyLogRepo`，`task.notes` 不进入 AI 上下文。
- 未做 Task 7 的设计系统与 Task 8 的今日页重排。

### 下次从这里开始
- Task 7/8：在现有任务卡局部样式之上再做设计系统与今日页结构，不要回退步骤/计时/复盘契约。

---

## 2026-10-18 · P0.5 Task 7：编辑风设计系统与 AI 交互原语

### 做了什么
- **设计令牌与排版**：重写 `src/renderer/src/styles.css`，以纸面/墨色/细线/单一重点绿为骨架，加入 12/13/15/17/22/32 字阶、`--radius: 2px`、7 档间距、`font-variant-numeric: tabular-nums`、全局 `:focus-visible`、160ms 动效与 `prefers-reduced-motion` 关闭。旧页面使用的 `--paper-2`、`--accent-soft` 保留为兼容别名。
- **旧样式零删除**：用 `git show HEAD:...styles.css` 与新版类名做集合比较，旧选择器无缺失；任务卡、引导五步、材料、知识树、日历、设置与 Task 6 的步骤/计时/复盘样式均改为令牌重写，视觉更收敛但仍保留原有结构。
- **基础组件**：新增 `components/ui/Button.tsx`（`primary|ghost|danger`、`busy` 双标签叠放固定宽度、默认 `type="button"`、透传原生属性）、`Field.tsx`（label 包裹、hint/error、error `role="alert"`）、`Rule.tsx`、`SectionLabel.tsx`（衬线两位数序号）、`Skeleton.tsx`（`aria-hidden`、尺寸由 props 决定、仅 160ms opacity）、`EmptyState.tsx`（标题/说明/action 槽）。均为命名导出。
- **`AiAction<T>`**：实现 `idle → confirming → running → draft → saving → idle`。点击后才 `await api.getAiSettings()`；`confirmBeforeSend === true` 或读取失败进入确认态，逐条展示 `sends`，`Escape` 取消；`false` 直接运行。规则回退显示「当前是规则结果」，AI 显示「AI 草稿，确认后生效」。run 失败行内提示「这次没拿到结果，可以再试或手动填写」并允许重试；onConfirm 失败保留草稿与编辑内容；成功后回调 `onDone`。挂载时不调用 `run`。
- **Layout 报头**：左侧 `ToKnow` 衬线字标 + `YYYY-MM-DD` 日期，右侧纯文字导航，当前项用下划线（`aria-current` / `.active`），底部 1px 通栏细线，移除 ⚙。保留 `content-wide`；`main` 增加 `id="main"` 与键盘跳转链接（HashRouter 下只移动焦点，不改路由）。

### 验证
- `npm run typecheck`：通过。
- `npm test`：**189 passed / 25 files**（未新增测试）。
- `npm run build`：通过（main 117.27 kB / preload 2.99 kB / renderer 756.73 kB，CSS 27.77 kB）。
- **隔离 Electron + CDP 实测**（独立 `--user-data-dir`，未触碰真实数据；结束后进程与临时目录已清理）：
  - 1024×700 下引导、今日、日历、知识树、设置五页 `scrollWidth === clientWidth`，无横向滚动；报头字标字体为 Georgia、日期 `tabular-nums`、当前导航下划线、无 ⚙、日历页 `content-wide` 生效。
  - 键盘 Tab 首个焦点为「跳到正文」，Enter 后焦点落到 `main` 且 hash 不变；再 Tab 到「今日」时焦点环 2px。
  - 150% 缩放用 683×467 CSS 视口（1024×700 的 1.5 倍）复核设置页，无横向滚动。Electron 桌面页上 `Emulation.setPageScaleFactor(1.5)` 的 `visualViewport.scale` 仍为 1，故以视口尺寸等价检查为准。
  - 控制台无 error，无未捕获异常。截图：`task-7-today-1024.png`、`task-7-settings-1024.png`、`task-7-settings-150.png`。
- AiAction 尚未被页面消费，因此本轮无页面级交互截图；行为由类型检查与代码路径核查覆盖，待 Task 8/9 接入时做真实点击验收。

### 决策 / 变化
- `AiAction` 的 `sends` 由调用方逐条声明，确认面板只展示这些字段；设置读取异常按「需要确认」处理。
- 跳过链接落点 `main` 为 `tabIndex={-1}`，并用 `#main:focus { outline: none }` 避免整块内容出现巨大焦点框；可交互元素仍统一使用全局焦点环。
- 未新增 IPC、数据库访问或运行时依赖；未修改 `pages/**`、`src/main/**`、`src/shared/**`。

### 下次从这里开始
- Task 8：用 `SectionLabel` / `Rule` / `EmptyState` / `Skeleton` / `AiAction` 重排今日页；接入时确认发送前确认、失败重试与 `onDone` 刷新路径。

---

## 2026-10-18 · P0.5 Task 8：编辑风今日页与进度状态条

### 做了什么
- **统计类型与服务**：`src/shared/types.ts` 新增 `StatsOverview`（`weekMinutes`、长度 7 的 `weekByDay`、`streakDays`、按 `SubjectCode` 的四科掌握度）。新增 `src/main/services/statsService.ts` 的 `getStatsOverview(db, profileId, nowMs)`：
  - 今日用 `getStudyDate(new Date(nowMs))` 取学习日（04:00 边界），窗口 `[today-6, today]`；日期加减用 UTC 日序号，避免本地时区/DST 偏移。
  - `weekMinutes` / `weekByDay` 只统计 `status='done'`、`actual_min` 非空且未删除的任务，按 `scheduled_date` 求和；窗口外的已完成日期不计入柱状。
  - `streakDays` 只在今天有已完成任务时向前连续计数，遇到首个缺口停止；今天没有完成则为 0。
  - `subjects` 从 `subject → module → knowledge_node` 左连接 `user_node_state`（均按 `profile_id` 与软删除过滤），按 `subject.order_index` 排序；掌握度为该科目**全部节点**的平均值，缺失状态按 0，无节点时为 0；服务保留原始精度，页面显示一位小数。
  - 只读 `task` 与 `user_node_state`，不 import `dailyLogRepo`，不访问 `daily_log`。
- **IPC**：`IPC` 增加 `statsOverview: 'stats:overview'`，`ToKnowApi` 增加 `getStatsOverview(): Promise<StatsOverview>`；preload 同步暴露；主进程用 `requireProfile()` 后以 `Date.now()` 调用服务。通道名唯一，`tests/ipc.test.ts` 的唯一性/注册检查继续通过。
- **日期格式化**：新增纯函数 `src/renderer/src/lib/format.ts` 的 `formatChineseDate()`，严格校验 `YYYY-MM-DD` 并按本地日历解析，输出 `十月十八日 · 星期日`；不会把 `new Date('YYYY-MM-DD')` 当 UTC 导致日期前移。新增 `tests/format.test.ts` 覆盖 1/10/11/20/31 日、星期日、年初年末与非法日期。
- **今日页重排**（`TodayPage.tsx`）：
  - 报头 `十月十八日 · 星期日` + 右侧 `D-{daysLeft}`；`Rule`；`SectionLabel 01 主线`（右侧计划分钟）；衬线 22px 标题、13px 材料名 · 引用、步骤复选列表、计时与完成区。
  - `SectionLabel 02 配套` 改为紧凑三行，行内 `aria-expanded` 展开后复用完整的材料引用、细化、步骤、计时、完成与复盘。
  - 状态条：`本周 X.Xh`、7 日柱（高度与 `aria-label`/`title` 同时表达分钟，不只靠颜色）、`连续 N 天`、四科掌握度（名称 + 一位小数 + 细条）。统计读取失败只替换状态条为行内「统计暂时读不到。重试」，不影响主线和打卡。
  - 空态使用刊头文案「今天没有排任务。」+「加一条」；展开为行内表单（`api.createTask`，标题必填，计划分钟 5–600 整数），Enter 提交、Escape 取消、打开后聚焦标题、保存中禁用、失败保留输入。不跳转日历。
  - 加载态按报头/主线/步骤/计时/状态条的真实块形状输出骨架；主数据错误使用行内条 + 重试。
  - 删除旧 `draft-panel/draft-*` 自定义草稿实现与仅其使用的 CSS，改用 `AiAction` 的确认、运行、草稿、保存状态；`sends` 与主进程 `taskConcretize.buildUserMessage` 白名单同步为五项：「当前任务的标题、计划分钟、材料 ID 与材料引用（自由文本） / 所属知识节点的 ID、标题、科目代码与权重 / 材料库每条的 id、名称、类型、科目代码与版本 / 当前强度档位与每日容量分钟 / 最近 7 天完成时长聚合」；`hint` 当前恒为 null，注释中注明将来启用需同步。
  - 草稿字段仍可编辑；提交前把标题截 60、完成标准截 80、步骤截 6 条且每步 1–120 分钟、总计划 10–180 分钟，全部 `Math.round` 为整数，避免服务端 `INVALID_TASK_DRAFT` 直接抛给用户；确认后以新的 `plannedMin` 重置计时区的分钟初值。

### Task 6 能力保留
- 细化：由 `AiAction<ConcretizeDraft>` 调用 `api.concretizeTask(taskId)`，确认后 `api.confirmTaskDraft({ taskId, draft })`，仅在 `specificity === 'coarse'` 且未完成时显示「细化这条」。
- 步骤：`TaskSteps` 保留，逐项勾选落库；计时：`TaskTimer` 保留开始/暂停/结束与刷新恢复；完成：`TaskDebrief` 保留留空只完成、完成后 `onNoteAppended` 把追加的 `DailyLog` 笔记同步到打卡表单；复盘 AI 不可用时仍显示「AI 暂时不可用，原文已记入今日笔记。」并保留原文；材料名映射与 `hasCheckin(view.dailyLog)` 的「保存打卡/更新打卡」文案不变。
- 页面加载不调用 `api.runAi` / `concretizeTask` / `debriefTask`；`daily_log` 原文不进入任何 AI 上下文。

### 验证
- RED：先写 `tests/stats.test.ts`、`tests/format.test.ts`，实现前分别因模块不存在失败。
- `npm run typecheck`：通过。
- `npm test`：**207 passed / 27 files**（基线 189 / 25；新增 `stats` 9 例与 `format` 9 例——8 组日期参数 + 1 组非法日期；既有 IPC 通道唯一性检查自动覆盖新通道）。
- `npm run build`：成功（main 120.13 kB / preload 3.10 kB / renderer 784.16 kB，CSS 33.10 kB）。
- **隔离 Electron + CDP 实测**（独立 `--user-data-dir`，未触碰真实数据；验证后进程与临时目录已清理）：
  - 1024×700 真实点击「细化这条」→ 确认面板逐条列出五项发送内容 → 显示「当前是规则结果」→ 草稿出现；把计划分钟改为 `47.6` 后保存，任务变为 `plannedMin: 48`、`specificity: 'concrete'`，步骤落库并刷新。
  - 勾选第一步 → `done=true`；计时约 1 秒后结束 → 实际分钟 `1`；填写复盘「验收复盘：公式会背，计算还是慢」并标记完成 → 任务 `status=done`、`actualMin=1`，`daily_log.note` 与打卡表单同步为该原文，按钮变为「更新打卡」。
  - 空态：清空当日任务后显示「今天没有排任务。」与「加一条」；打开表单焦点在标题，Escape 关闭；输入「验收行内任务」/30 分钟后按 Enter，创建成功并成为主线。
  - 1024×700 与 683×467（约 150% 缩放等价）下 `scrollWidth === clientWidth`，无横向滚动；两次运行控制台 error 均为空。
  - 截图：`task-8-today-1024.png`、`task-8-today-done-1024.png`、`task-8-empty-1024.png`、`task-8-today-683.png`（均在 `.superpowers/sdd/2026-10-18-ai-first-p05/`）。

### 决策 / 变化
- 统计失败与主数据失败分离：前者只影响状态条并保留「重试」；后者显示页面级行内错误。
- 掌握度服务返回原始均值，渲染层统一显示一位小数；四科按 `order_index` 顺序展示，名称过长时截断并保留可读前缀。
- 旧草稿面板样式已删除；引导页的 `draft-block/label/list` 与 `.debrief-panel` 仍被其他页面使用，未改动。
- 未新增运行时依赖；所有数据库读写按 `profile_id` 隔离；`planService` 未新增 `dailyLogRepo` 依赖。

### 修复轮 1（评审）
- **发送确认白名单**：`CONCRETIZE_SENDS` 从四项补齐为五项，覆盖 `taskConcretize.buildUserMessage` 的 `profile.intensity/capacityMin`、`materials[].id/title/kind/subjectCode/edition`、`node.id/title/subjectCode/examWeight`、`task.title/plannedMin/materialId/materialRef` 与 `recentCompletion`；数组上方注明必须与主进程白名单同步，且 `hint` 当前恒为 null、启用时需补充。
- **连续天数口径**：`doneDates` 增加 `actual_min IS NOT NULL`，与 `weekByDay` 对齐，避免 `done` 但无实际分钟的历史数据虚增连续天数。
- **测试补强**：新增「done + 空 actual_min 夹在连续天中」与「todo / 已删除任务夹在连续天中」两例；科目均值用例给 politics 增加第二个无状态节点，使 `INNER JOIN` 退化会得到 4.0 而非期望的 2.0。
- **回归**：`npm run typecheck` 通过；`npm test` **207 passed / 27 files**；`npm run build` 成功（main 120.13 kB / preload 3.10 kB / renderer 784.16 kB，CSS 33.10 kB）。

### 修复轮 2（复审）
- 节点条目补上实际随 `context_json` 发送的 `node.id`：`CONCRETIZE_SENDS` 现为「所属知识节点的 ID、标题、科目代码与权重」。
- 常量注释显式写明 `hint` 当前恒为 null；当前调用链不传 hint，将来启用时必须同步列表。
- 文档不再声称“逐项一致”，改为按实际字段列举；`hint` 作为当前固定为 null 的例外单独说明。
- **回归**：`npm run typecheck` 通过；`npm test` **207 passed / 27 files**；`npm run build` 成功。

### 下次从这里开始
- Task 9：在今日页之外继续接入 `AiAction` 与编辑风组件；保持状态条只读、统计失败隔离和 Task 6 的步骤/计时/复盘契约。

---

## 2026-10-18 · P0.5 Task 9：细线月历、知识树目录、节点详情与设置五栏

### 做了什么
- **节点详情服务**：新增 `src/main/services/nodeDetailService.ts` 的 `getNodeDetail(db, profileId, nodeId): NodeDetailView`。
  - 节点经 `knowledge_node → module → subject` 连接，按 `profile_id` 过滤且节点/模块/科目均未软删除；缺失时抛 `NODE_NOT_FOUND`，不泄露是否存在。
  - `state` 直接取 `user_node_state` 行，缺失返回 `null`，不合成零状态。
  - `evidenceCount` 统计该节点证据；`tasks` 经 `task_node` 关联，按 `profile_id` 与 `deleted_at IS NULL` 过滤，`scheduled_date DESC, id DESC` 取 20 条；`taskCount` 为不限量的总数。
- **共享类型与 IPC**：`src/shared/types.ts` 新增 `NodeDetailView`、`NodeAnswer`；`CalendarDay` 增加 `subjectCodes: SubjectCode[]`，`CalendarMonthView` 增加 `subjects: { code; name; color }[]`。
  - `IPC.nodeDetail = 'node:detail'`，`ToKnowApi.getNodeDetail(nodeId)`；preload 暴露；`src/main/ipc.ts` 用 `requireProfile()` 后调用服务并注册通道。
- **日历学科标记**：`calendarService.getMonthView` 用一次连接查询 `task → task_node → knowledge_node → module → subject`（任务可见、节点未删除、按 `profile_id`），按日期去重、依 `subject.order_index` 排序并截到 3 个；`subjects` 来自 `listSubjects`，顺序与颜色完整返回。
- **`AiAction` 只读模式**：`onConfirm` 改为可选；`onConfirm === undefined` 即只读。只读草稿显示内容、不显示保存按钮与保存错误，底部仅「关闭」并回到 idle；运行中标签为「已生成回答」，来源为「AI 回答」；规则结果仍显示「当前是规则结果」。确认模式行为未改，`save()` 在只读模式下直接返回。
- **日历页重排**：`CalendarPage.tsx` 改为细线月历——星期表头、前置空格、1px `--line` 分隔、无卡片边框；今天为 `inset` 1px `--accent` 环，选中为抬起纸色，二者可同时存在。每格显示日号、最多 3 个学科圆点（`aria-hidden`）、完成/总数、按当月最大计划分钟归一化的细工作线。保留 ‹ ›、今天、点选、双击聚焦新任务标题、HTML5 拖放改期与主线不可拖拽；主线锁定改为行内「主线不可改期」，不再使用 `title`。右侧日面板复用 `formatChineseDate`、`hasCheckin`、任务复选与分钟、行内新建表单及跳转「今日」。
- **知识树目录**：`TreePage.tsx` 读取 `api.getTree()`，以衬线大标题列出科目、模块标题与递归节点行；`TreeNode.tsx` 改为 `{ node, depth }` 的整行 `<Link to={'/tree/' + node.id}>`，按深度缩进，显示标题、掌握度细条、一位小数与次要的权重。无编辑与卡片；加载骨架、错误重试、空态。
- **节点详情页**：新增 `src/renderer/src/pages/NodeDetailPage.tsx` 与 `App.tsx` 的 `/tree/:nodeId` 路由。固定四段 `01 掌握度`、`02 证据`、`03 关联任务`、`04 AI 追问`：面包屑、标题、掌握度 `/ 5`、目标、细条、上次学习中文日期或「还没有学习记录」、复习次数；证据条数；任务标题/日期/状态/计划分钟与「共 N 条」上限说明；`node.ask` 以只读 `AiAction` 呈现，`sends` 与 `nodeAsk.ts` 白名单逐项一致（节点 ID、标题、科目名、模块名、权重、掌握度、目标掌握度、上次学习时间、你的问题）。AI 关闭或未配置密钥时隐藏输入并提示「在设置里开启 AI 后可追问。」；设置读取失败只降级该段。页面加载不发网络请求。
- **设置页五栏**：`SettingsPage.tsx` 重排为 `01 档案`、`02 资料库`、`03 AI 模型`、`04 备份`、`05 关于`，均本地读取。
  - 档案：姓名、考试日期、剩余天数（`getStudyDate` + `daysBetween`）、强度、每日容量、每周目标、容量来源与置信度，只读。
  - 资料库：仅列 `listMaterials()` 的启用项；科目筛选来自 `getTree()`；新增/行内编辑；移除走 `updateMaterial(id, { active: false })` 两步行内确认；每次变更后刷新，保存失败保留表单值。
  - AI 模型保留原有 `SECRETS_UNAVAILABLE`、`changingKey`、首次密钥、遮罩、测试连接与超时处理，仅改版式；密钥不进入 DOM 明文、不记录日志。
  - 备份保留导出与提示并显示备份目录；关于显示版本、数据库路径、备份目录与本地优先隐私说明。
- **样式**：`styles.css` 以细线月历、目录行、设置表单/资料行、节点详情段替换旧卡片块；沿用既有 tokens 与 `Button`/`Skeleton`/`EmptyState`/`SectionLabel`/`Rule`。

### 验证
- `npm test`：**218 passed / 28 files**（新增 `tests/nodeDetail.test.ts` 6 例；`tests/calendar.test.ts` 增 5 例：单节点得出科目代码、同科两节点去重、四科截为三科、`subjects` 顺序与颜色、无节点任务为空）。
- `npm run typecheck`：通过。
- `npm run build`：成功（main 123.06 kB / preload 3.20 kB / renderer 819.13 kB，CSS 38.97 kB）。
- **隔离 Electron + CDP 实测**（`--user-data-dir` 指向临时目录，脚本先校验 `dbPath` 含 `toknow-task9-profile`；未触碰真实数据；验证后进程与临时目录清理）：
  - 月历 31 格；今天与选中同格，选中背景 `rgb(251, 248, 241)`，今天内阴影 `rgb(47, 90, 78) 0px 0px 0px 1px inset`；最多 2 个圆点（3 个上限由测试覆盖）；主线行内锁定存在；`.cal-task [title]` 数量 0；月历仅上边框，格子无边框，网格 1px `rgb(214, 207, 191)`。
  - 双击 10-18 后焦点落在新建表单标题输入；拖拽配套任务 10-18 → 10-25 成功，再通过 API 移回。
  - 知识树 4 科、16 模块、47 行；点击首行进入 `#/tree/node_0_0_0`，标题「函数、极限与连续」。
  - 节点详情 `node_1_0_0`：面包屑「英语一 / 阅读理解」、四段齐全、掌握度 2.1、目标 4.0、上次学习「十月十八日 · 星期日」、证据 1 条、4 条任务（状态待开始/已完成）。
  - 首钥流程：保存后 `keyMask: sk-••••1234`，正文无明文；开启 AI 后节点详情出现追问输入与只读确认面板，9 项发送说明齐全；取消后无请求；两轮 `httpRequests` 均为 `[]`。
  - 截图：`task-9-calendar.png`、`task-9-tree.png`、`task-9-node-detail.png`、`task-9-settings-top.png`、`task-9-settings-materials.png`（均在 `.superpowers/sdd/2026-10-18-ai-first-p05/`）。

### 决策 / 变化
- 日历学科标记在服务端一次查询完成去重与排序，渲染层只按颜色映射；不新增运行时依赖。
- `AiAction` 以 `onConfirm` 是否传入区分只读与确认模式，避免新增布尔参数导致两种调用方式分叉。
- 设置页以纵向栏目替代原分区卡片，AI 逻辑原样保留；资料移除语义为停用而非删除，无新增 IPC。
- 知识树行使用整行链接，键盘焦点可见；掌握度条 `aria-hidden`，数值以文本提供。
- 未触碰 `planService`、`todayService`、`dailyLogRepo`；`src/main/ai/**` 未新增 `dailyLogRepo` 依赖。

### 下次从这里开始
- P0.5 页面全部落地，进入人工验收；若后续增加 AI 能力，继续复用只读 `AiAction` 并逐项同步白名单。

---

## 2026-10-18 · P0.5 Task 10：容量校准、备份补全与结构修复重试

### 做了什么
- **容量校准服务**：新增 `src/main/services/calibrationService.ts` 的 `getCalibration(db, profileId, nowMs)` 与 `applyCalibration(db, profileId, accept, nowMs)`。
  - 窗口为学习日意义上的「今天前 7 个自然日」，即 `today-7` 至 `today-1`；不含今天。`planned = SUM(planned_min)` 覆盖窗口内该档案未删除任务；`actual = SUM(actual_min)` 只统计 `status = 'done'` 且 `actual_min IS NOT NULL` 的任务；`sampleDays` 为 `planned_min > 0` 的天数。
  - `actualRatio = round(actual / planned, 2)`；`sampleDays < 4`、`|ratio - 1| < 0.05` 或建议值与当前值相同均返回 `null`。
  - `delta = round(current × (ratio - 1))`，先夹到当前容量的 ±10%，再 `round(current + delta)` 并夹到 60–900 分钟；结果写入 `daily_capacity_min`，同时置 `capacity_source = 'observed'`、`capacity_confidence = 0.7`。
  - 拒绝或采用后写 `setting` 的 `calibration.dismissedAt`，7 天内不再提示；采用路径会以当前数据重新计算，若期间已无建议则抛 `NO_CALIBRATION`，界面提示「安排已变化，本次校准已跳过。」。
  - 文案固定为「近 7 天完成计划的 78%，建议把日容量从 300 调到 270。」这一格式。
- **共享类型与 IPC**：`CalibrationSuggestion` 加入 `src/shared/types.ts`；`IPC.calibrationGet = 'calibration:get'`、`IPC.calibrationApply = 'calibration:apply'` 加入 `src/shared/ipc.ts` 与 `AppApi`；preload 暴露 `getCalibration()` / `applyCalibration(accept)`；主进程用 `requireProfile()` 后调用服务。校准完全本地，不发起任何网络请求。
- **今日页提示条**：`TodayPage.tsx` 在挂载时静默读取校准建议，不阻塞页面、不改变骨架流程；提示条位于日期状态行之下、`01 主线` 之上，显示建议原因与「采用」「先不用」两个文字按钮，无弹窗、卡片或 toast。请求中两按钮禁用；采用成功显示「已采用新的日容量。」并刷新今日计划；拒绝直接隐藏；`NO_CALIBRATION` 与其它失败均行内提示并保留可重试入口。Task 8 的细化、步骤、计时、复盘与打卡文案未改。
- **备份 JSON 补全**：`backupService.ts` 的默认 JSON 新增 `materials` 与 `taskSteps`。`materials` 导出当前档案未软删除的全部资料（包含 `active = 0` 的停用项），按科目、创建时间、ID 排序；`taskSteps` 只导出属于当前档案且任务未软删除的步骤，按任务、`order_index`、ID 排序。任务 `notes` 与日记 `note` 继续置空；设置（含 `ai.keyCipher`）、`ai_call_log` 与任何密钥材料仍永不进入 JSON；`.db` 副本保持完整数据库。
- **结构修复重试**：`src/main/ai/aiService.ts` 的 `run` 改为最多两次真实请求。仅当第一次错误码为 `AI_SCHEMA_MISMATCH` 时追加一条用户消息后重试一次，消息含字面量 `json`：「上一次回复不符合约定的 JSON 结构。请只输出 json，字段与类型严格符合系统提示中的要求，不要任何解释。」；每次真实尝试各自写一行 `ai_call_log`，记录本次耗时、成功与否与错误码。网络、超时、HTTP、非法 JSON 失败不重试。
- **统计巡检**：核对 `statsService.ts` 的档案隔离、`deleted_at` 过滤与 `actual_min IS NOT NULL` 口径，未发现与校准相关的正确性缺口，未作改动。

### 验证
- `npm run typecheck`：通过。
- `npm test`：**232 passed / 29 files**。新增 `tests/calibration.test.ts` 10 例：`returns null when there are fewer than 4 sample days`、`suggests 270 when four days complete 78% of a 300-minute capacity`、`excludes today and tasks older than the window from amounts and sample days`、`returns null inside the 5% dead band`、`suppresses suggestions for 7 days after declining, then returns`、`applies the suggestion and suppresses the next one for 7 days`、`throws NO_CALIBRATION when accepting without a current suggestion`、`isolates another profile tasks from the sample`、`clamps the low bound at 60 minutes`、`clamps the high bound at +10% and at 900 minutes`。
- `tests/capabilities.test.ts` 新增 3 例：`retries exactly once with a json repair message and logs both attempts`、`falls back after two schema mismatches and reports the final code`、`does not retry non-schema transport failures`；既有的逐次日志用例更新为两次 `node.ask` 结构失败各记一行。
- `tests/backup.test.ts` 新增 `exports materials and task steps without leaking keys or ai_call_log`：断言停用资料与步骤形状、软删除任务/跨档案步骤不导出、`notes`/`note` 为 null、明文密钥/密文/`keyCipher`/`apiKey`/`ai_call_log` 均不出现、`.db` 非空且保留密文与调用日志。
- `npm run dist`：成功（main 128.17 kB / preload 3.44 kB / renderer 821.52 kB，CSS 39.64 kB），生成 NSIS 安装包与 portable exe。
- **隔离 Electron + CDP 实测**（`--user-data-dir` 指向临时目录，未触碰真实数据；验证后进程与临时目录已清理）：
  - 引导输入容量 300 → 今日页真实点击「细化这条」，确认面板列出 5 项发送内容 → 规则回退「当前是规则结果」→ 保存；勾选第一步落库 `done=1`；计时约 1 秒结束得实际分钟 1；复盘原文在无 Key 时回退「AI 暂时不可用，原文已记入今日笔记。」并同步到 `daily_log.note`；任务完成。
  - 直接向隔离库种入 `today-7..today-4` 四天样本（计划 100，实际 100/100/100/12）后重载：提示条文案精确为「近 7 天完成计划的 78%，建议把日容量从 300 调到 270。」；1024×683 截图见 `task-10-calibration.png`。
  - 点「采用」：容量 270、来源 `observed`、置信度 0.7，并写入 `dismissedAt`，提示条消失并显示「已采用新的日容量。」；重置后重载点「先不用」：容量保持 300、`dismissedAt` 写入、提示条消失。
  - 日历 31 格、知识树 4 科 47 行、设置五栏齐全；导出 JSON 键为 `exportedAt,profile,subjects,nodes,states,tasks,dailyLogs,materials,taskSteps`，包含停用资料「验收资料」与步骤「验收步骤」，任务备注/日记原文均为 null，明文密钥、密文、`keyCipher`、`apiKey`、`ai_call_log` 均未出现，`.db` 副本 167936 字节。
  - 1024×683 与 683×455（约 150% 缩放等价）均无横向滚动；控制台 error/异常事件为 0。

### 决策 / 变化
- 提示条放在日期状态行与 `01 主线` 之间：Task 8 的底部 `.today-stats` 状态条在结构上位于主线之后，若严格按其位置会落到页面底部，因此以「状态行」理解为顶部日期/剩余天数行，保证建议出现在当天主任务之前。
- `calibration.dismissedAt` 按任务书使用全局 `setting` 表；当前应用只有一个活动档案，暂无按档案区分的影响。
- 采用时重新计算而非直接信任渲染层建议，避免界面停留期间计划变化导致写入过期值；重新计算为空时按 `NO_CALIBRATION` 处理。
- 结构修复重试只针对 schema 不匹配，保留既有的 `bot` 消息序列与每次真实请求的日志口径；禁用/无 Key 仍不写日志。
- 未新增运行时依赖；未触碰 `planService`、`todayService`、`dailyLogRepo`；`src/main/ai/**` 未新增 `dailyLogRepo` 依赖。

### 评审修复
- **备份测试去抖**：新增备份用例中的 `profile-other` 插入后立即置 `active = 0, created_at = 1`，避免同毫秒插入时 `getActiveProfile` 按 `created_at DESC` 选中另一档案；`npx vitest run tests/backup.test.ts` 连续 10 次均 5/5 通过。
- **样本日口径**：`sampleDays` 改为统计窗口内所有按日期分组的行，即有至少一条未删除任务的自然日；计划分钟为 0 的日期也计入。新增「三天 100/78 + 一天 0/10 → planned 300、actual 244、ratio 0.81、sampleDays 4、建议 270」用例。
- **资料备注脱敏**：默认 JSON 的 `materials[].note` 统一置空，与任务备注、日记原文同属反思层原文；`.db` 副本保留原文。备份测试断言 `note = null`、序列化文本不含「资料备注」，并断言副本仍保留该备注。
- **拒绝时间异常值**：抑制仅在 `raw` 为有限数字且 `raw <= nowMs` 且 `nowMs - raw < 7 天` 时生效；新增 malformed string 与未来时间戳两例，均不抑制。
- **边界测试**：新增死区 4%（null）与 6%（建议 282）、四舍五入后等于当前容量（60 分钟、0.95 → null）、样本日恰为 `today-1`（10-14..10-17）、数据变化后陈旧采用抛 `NO_CALIBRATION` 五组用例。
- **备份排除项**：新增另一档案资料与软删除资料，断言两者均不导出；同时断言序列化文本不含 `api.test`、`test-model`、`log.quickCapture`，而不只检查键名。
- **AI 成功日志顺序**：先执行 `finalizeOutput` 再写 `ok = 1` 日志；后处理抛错时该次尝试只留下失败行，不会同时出现成功与失败两行。
- **回归**：`npx vitest run tests/backup.test.ts` 10/10 次通过（每次 5/5）；`npm test` 连续 3 次 **240 passed / 29 files**；`npm run typecheck` 通过；`npm run dist` 成功（main 128.23 kB / preload 3.44 kB / renderer 821.52 kB，CSS 39.64 kB）。

### 下次从这里开始
- P0 十三项任务全部实现并完成自动化与隔离实机验证，进入人工验收；后续如需多档案并行，应把校准拒绝时间按 `profile_id` 迁移。

---

## 2026-10-18 · P0.5 最终评审统一修复

### 做了什么
- **复盘隐私门**：`TaskDebrief` 接收 `taskTitle` / `stepTexts`，文案改为「这次卡在哪？（会发送给 AI；不想发送就留空）」。任务完成后若原文非空，先读 `confirmBeforeSend`（读取失败按需确认），开启时进入确认面板，逐项列出任务标题、步骤、实际用时与本次复盘；提供「发送并分析 / 只记入今日笔记 / 取消」。本地保存只调用 `appendNote`，不调用 `debriefTask`；取消与 Escape 回到 idle、保留原文并把焦点归还「标记完成」；确认面板可聚焦，错误用 `role="alert"`，并用挂载/请求 id 守卫迟到响应。
- **强度预设真正影响规划**：`selectDailyPlan` 的单任务分钟改为 `max(10, min(180, floor(容量 / 选中任务数)))`，保留 1 主线 + 最多 2 条辅线契约。90/180/300/420/480 分钟容量现在分别得到 30/60/100/140/160 分钟学习块（3 条任务时）。三档 hint 改为只描述已实现行为。**P0.5 明确不做**每周休息日与连续三天自动缩容；`weeklyTargetDays` 仍是只读的每周目标，不参与规划。
- **日历错日与陈旧网格**：日/月 payload 与当前选择不一致时显示骨架并禁用完成；`handleComplete` 忽略非选中日期的任务；选中日期同时移动月光标并清空提示；非主线任务增加带 `改期 ${task.title}` 无障碍标签的日期输入；月网格补齐行尾空格；日期格无障碍名包含完成数；学科圆点靠右下。
- **今日跨 04:00**：表单初始化改为按学习日跟踪；切换任务重置实际分钟、完成质量与完成态，并按 `key` 重挂载计时器；采用校准后用服务端返回值显示新容量；统计读取增加请求 id 守卫；追加笔记时保留用户未保存的打卡草稿；新增表单取消/Escape 后焦点回到「加一条」。
- **引导预览一致性**：`OnboardingPreviewInput` 新增可选 `acceptedCapacityMin`，预览优先使用已确认的容量（夹到 60–900，非法值回退档位解析）；第 5 步请求携带 `finalCapacity`。
- **引导与设置无障碍**：引导根元素改为 `<main>`，标题说明区分本机保存与用户确认发送给 AI 的内容；AI 确认面板补 `role="group"` / `aria-labelledby`、聚焦、Escape 与焦点归还。设置页 API Key 输入获得真实 `<label>` 与错误说明关联；保存错误与成功提示分流；编辑/保存配置会清空并作废旧连接测试结果；`loadMaterials` 返回 Promise，调用方先刷新再提示成功。
- **引擎与数据完整性**：`applyDebrief` 在单事务中合并 evidence `meta_json`（损坏 JSON 从 `{}` 开始）并写入/清空 `task.notes`；`completeTask` 在任何夹取前拒绝非有限 `actualMin` / `performance`；`confirmTaskDraft` 拒绝已完成任务；`getTodayView` 与 `generateDailyPlan` 均按传入 `profileId` 读取档案；备份 `states` 与节点导出一样联表排除软删除节点。
- **文档**：修正计划验收表中「引导不出现分钟数输入」的过时表述，与 Task 5 的自定义容量输入一致。

### 验证
- `npm test`：**248 passed / 29 files**。新增/更新：planner 容量档位与 180 上限、引导预览 360 覆盖与非法回退、v2→v3 迁移保留完整任务行、`applyDebrief` 合并/清空/事务回滚、`completeTask` 非有限值、`confirmTaskDraft` 已完成任务、非活动档案的 `getTodayView` 天数。
- `npm run typecheck`：通过。
- 未运行 `npm run dist`；打包由控制者在复审后进行。

### 决策 / 变化
- 复盘确认文案只列出实际发送的四个字段，不新增 AI 目的地或独立 AI 页面。
- 「只记入今日笔记」是显式本地路径，与 AI fallback 的提示文案区分。
- 延迟项：迁移前异步磁盘备份不在本轮实现，由控制者记录为已知遗留。

### 下次从这里开始
- 最终评审问题已修复，等待控制者复审与打包；`progress.md` 由控制者更新。

---

## 2026-12-19 · 考研结束后的产品重新定位与设计归档

### 做了什么

- 将本轮对话整理成 [设计总览与九篇专题](design/README.md)，保留关键原话、改向理由、具体案例、技术候选、未决问题与场景走查。更新根目录 AGENTS.md 和精简产品原则的阅读入口。
- 未修改旧版程序、用户数据或根目录 README，未配置采集、定时任务或模型执行。

### 验证

- 用 Markdown 解析器检查总览与九篇专题的标题、表格和代码块，连同三个接续入口共核对 63 处本地链接，并检查总览与各章节双向可达。文档检查通过，未跑应用测试。
- 技术能力核查、未验证项和未来要跑的场景分别见 [后台与会话](design/08-runtime.md) 与 [场景走查](design/09-scenarios.md)。旧版测试数字不能作为新版验收结果。

### 决策与变化

- 旧版 P0、P0.5 用作历史参考。用户希望直接与 Codex 交互，依靠可纠正的动态个人档案、按需检索与后台准备减少重复劳动。用户先讨论产品与使用方式，再决定是否动代码。

### 下次从这里开始

- 先读 [设计总览](design/README.md)。最近讨论到 [探索引擎](design/07-exploration.md) 的方向选择、研究深度和主动介入。用户计划再聊其他部分，尚未指定下一主题。按新消息继续，不沿用旧打包任务作为当前目标。

## 2026-12-19 · 资源策略讨论

- 新增 [资源策略](design/10-resources.md)，记录低 GPU 占用、长期存储优化、分层检索和按任务选择模型的要求。已核对 CLI 模型参数与官方说明，未测试账号可用型号、实际额度、负载或成本。
- 只更新设计文档。缓存阈值和模型是候选，未更改软件或账户配置。当前继续资源讨论，UI 留到后面。

## 2026-12-19 · 个人知识压缩与复用

- 在 [第 11 章](design/11-knowledge.md) 记录语境追溯、观点变化与误读纠正，补充多轮压缩后的走查场景。原文保留方式和期限待定，未启用任何数据收集。后续从 [总览](design/README.md) 进入。

## 2026-12-19 · 项目对话偏好与首轮 UI 讨论

- 本项目对话默认保留原文，用户特别说明不记录时排除，AI 检索和云端使用分别管理。同步总览和第 8、9、11 章。只记录偏好，并未配置实际归档。
- [UI 讨论草案](design/12-ui.md) 以接续具体工作、跨主题约定和原话纠错为例。布局与视觉风格未定稿，下一步继续讨论使用情境与默认入口，本轮未改动应用代码。

## 2026-12-19 · 动态界面的统一性与成品工具

- 用户确认工作台、伴随工具与信息中心按情境共存。更新 [第 12 章第 6–9 节](design/12-ui.md) 和 [总览](design/README.md)，记录按专业任务复用成品、限制生成范围与验证布局的提案。未改动应用代码，未安装或接入候选资源。

## 2026-12-19 · 视觉偏好与流畅性

- 在[第 12 章第 10–12 节](design/12-ui.md) 和[总览](design/README.md) 区分用户的审美参考、两种实验界面提案与待验证的性能要求。尚未确定配色，也未修改应用或实测性能。

## 2026-12-19 · 从单个工具到整套桌面

- 用户认为两版局部示例都偏保守，喜欢 P3 的蓝色调。更新[第 12 章第 13 节](design/12-ui.md) 和[总览](design/README.md)，记录整套桌面、特绘数字和空间分界的提案。设计讨论阶段，应用代码未变。

## 2026-12-19 · 蓝色桌面稿被否决

- [第 12 章第 14 节](design/12-ui.md) 区分用户反馈与设计复盘，补充界面改版、排版和构图参考。同步[总览](design/README.md)，未改动应用代码。

## 2026-12-19 · 桌面视觉探索

- [潜流、校样、留痕](design/concepts-01/README.md) 各提供一张回看和一张现场静态稿，保留提示词。尚未定稿，没有改动应用代码。

## 2026-12-19 · 交互优先

- 用户质疑三项抽象导航。对照心海共学 v0.2.35 发布说明与标签源码，新增[第 13 章](design/13-interaction.md)，用一次学习、临时提醒、跨日恢复与纠正走查交互。未安装软件或开发新版。

## 2026-12-20 · 新版第一阶段

- 在独立 [v2](../v2/README.md) 中搭建 Node、SQLite 和官方 MCP SDK 验证工程，保留原应用和旧库。
- 6 项测试通过。Windows 沙箱最初拒绝 Codex 启动子进程，获准重试后用两条临时线程验证显式工具调用。限制模型端点为本机回环地址后复验通过。未发起模型回合。
- 仅验证合成数据。原文保真测试使用给定文本。日用采集保持关闭，后续验证自然语言触发、完整消息来源及不记录排除。

### 同日 · 自动归档与会话接续复验

- 新增[对话适配器](../v2/src/dialogue.mjs)，按 Codex 消息完成事件收集文字，成功结束才归档。轮次结束摘要实测缺用户原话，不能单独用于完整归档。
- 11 项自动测试和两个 Codex 探针通过。新线程只发“你好”，本机固定回复服务收到最新纠正与下一题，没有旧判断或私密文本。验证库升级保留旧记录。
- 暂定排除本轮及本线程后续，避免复述泄漏。仅保留排除线程编号，规则识别存在误判与漏判。现有桌面入口未接入，无个人数据采集。见[范围与复验](../v2/README.md)。

### 同日 · ChatGPT 订阅实测

- 经授权用已登录的订阅运行[独立探针](../v2/test/subscription.mjs)，两次真实请求完成。相同图片与问题，两端都读图正确，ToKnow 新线程使用了自动注入的模拟纠正，收到流式回复。未传模型 Key。
- 比较对象为 codex exec 与 app-server。图文归档仍会暂停，桌面专属功能未验证。未开发前端，未启用日用采集。见[验证记录](../v2/README.md)。

### 同日 · 图文归档与输入开销

- 已确认采用 ToKnow 创建 Codex 线程的路线。验证库 v3 对原图去重，按顺序保存消息与图片引用。15 项测试、本机对话和订阅对照通过。没有修改旧库或开发前端。
- 精简进度后，同一 app-server 两次真实请求使用相同图文，输入 12,993 与 13,043，均命中 9,984。单例记忆增加 50 个输入 token。两轮都完成图文归档，详见[结果与限制](../v2/README.md)。

### 同日 · 两个对话入口

- 暂停 token 研究。[Codex 独立学习项目](../v2/learning/AGENTS.md)与 [ToKnow 终端](../v2/README.md)共用学习进度，原文不跨入口同步。未更改全局配置。
- 实测非交互 exec 写入因无法确认而取消。ToKnow 接入单次保存确认，临时库模拟同意后，Codex 新会话准确复述更正与下一题。反向通过工具级验证。17 项测试通过，未操作现有桌面聊天。

## 第二阶段 · 工程架构与数据库内核

- 拆分 SQLite 迁移、对象与事件、关系、索引及学习、对话、资料模块。版本 4 按工作区升级，未操作用户库。旧判断可回查，证据过期的关联不再进入默认结果。
- 在独立临时库运行 26 项测试、Codex 接入探针和对话探针，全部通过。修复了拆分后从对话派生进度时丢失排除检查的错误。
- [百万条短文本实测](../v2/KERNEL.md)首次迁移 35.19 秒，全文重建 12.50 秒，最终主库约 451 MB。尚未验证真实长文与并发峰值，未增加模型权限。

### 基础工作第一批 · 恢复与权限

- 增加[在线备份、恢复检查和副本升级](../v2/MAINTENANCE.md)，用临时库验证损坏、并发恢复、旧授权、图片和事件位置。
- 版本 5 拆分保存、模型使用、外部处理权限。学习工具使用受限入口，ToKnow 终端在授权变化时隔离旧线程。已通过 42 项测试及本机模拟对话，未发起订阅请求。
- 需用户拍板的事项集中在[讨论清单](../v2/DECISIONS.md)。

### 基础工作第二批 · 时间与来源

- 版本 6 增加主题与时间组合检索，版本 7 加入成功回执。取有限候选并支持续查，纠正后排除旧证据。原文归属依靠来源或经确认的工具结果。未扩展 MCP 的读取范围。
- [十年跨度合成样本](../v2/KERNEL.md)百万条日期加错误码检索 P95 约 22 毫秒。回执使用本地合成事件验证。权限、备份、组合检索和中断恢复均有回归测试。

### 基础工作第三批 · 记忆依据和增量检查

- 版本 8 增加本地陈述、自述与反例、版本证据和来源影响预览。未自动提取档案或开放模型读写。
- 版本 9 复用事件日志实现可中断的[手动增量检查](../v2/MAINTENANCE.md)。验证崩溃接管、失败隔离、旧凭据失效与复制后恢复。64 项测试通过。

### 基础工作第四批 · 查询隔离和数据可迁移性

- 增加只读工作线程、受限自动翻页、索引修复副本、历史和图片绑定检查。支持离线导出带版本及证据的 JSONL 与图片原件，支持 gzip 和文件校验。未接入其他数据库的导入器。
- 版本 10 对可无损还原的长消息去重。旧消息可在独立副本中整理，原库不变。新增一万轮混合样本基准，结果见[内核记录](../v2/KERNEL.md)。

### 基础工作第五批 · 跨模块纠错、接续与验收

- 对话检索按角色逐字定位，保留版本和原文偏移。修复进度纠正后经个人判断间接引用的资料仍出现在主题推荐中的问题。候选或已失效判断不可用于新推荐。
- ToKnow 终端增加可选的已有主题限制。默认接续仍按最近学习记录。授权、接续选择和失效提示的产品问题集中在[待讨论清单](../v2/DECISIONS.md)。
- 增加空间占用分组、只读状态检查、内核依赖和模型工具边界检查。100 项本地测试通过，两个本地 Codex 探针通过。未在本轮重新调用订阅模型。十轮进程中断与并发测试通过。没有接入真实用户数据库。
- v10 百万条合成短对话下，日期加错误码查询 P95 为 21.147 毫秒，日期、主题和高频词组合 P95 为 4.318 毫秒。另用一万轮混合长消息核对了整理前后逻辑导出各文件的行数、字节数和内容摘要。
- 下次先核对[内核](../v2/KERNEL.md)和[维护说明](../v2/MAINTENANCE.md)，再讨论授权与遗忘边界。尚未启动自动提取、真实旧库迁移、后台任务或前端开发。

### 第二阶段 · v11 七项决定实施

- 用户已确认[七项决定](../v2/DECISIONS.md)。终端接入隔离停记、明确恢复和疑似敏感输入确认。内核新增授权、时间、停用与遗忘、候选分析及学习调整。加密恢复点可通过命令行使用，实际边界见[实施记录](../v2/PHASE2.md)。
- 114 项测试通过，本机模拟 Codex 对话探针通过。百万条合成短记录上，补记时间采用稀疏索引，主库较全量时间索引实验少约 76 MB。没有调用真实模型或修改原用户数据。
- 后续重点是缩小遗忘粒度、把受信任宿主接口接入日常工作流、验证备份调度和真实交互。未创建系统定时任务，未修改前端。

## 2026-12-20 · 第二阶段双入口接续

- Codex 学习项目与 ToKnow 终端共用六项学习工具。已接入有限回顾、时间补记、计划提议和确认。重大调整等待本人确认。详见[开发记录](../v2/dev-notes/2026-12-20-conversation.md)。
- 120 项测试通过。真实订阅在临时样本库完成 ToKnow 写入纠正、独立 Codex 读取和间隔调整验证。新增离线接续基准。普通开发会话未全局注册服务。
- 外接盘仅存研发资料。下次从[交互确认与来源失效验证](../v2/dev-notes/ROADMAP.md)开始。

## 2026-12-20 · Study 项目对话与日常事务

- 新增项目级接入和受限的旧会话备用入口。笔记与待办进入统一对象模型。明确记事、查询、改期、完成和撤销已实现。开发示例不进入个人库。
- 127 项测试通过，Codex CLI 识别项目配置。已用临时目录验证工具互通，尚未验证桌面新会话自动启用。详见[验收记录与后续计划](../v2/dev-notes/2026-12-20-daily.md)。

## 2026-12-20 · 桌面新会话验证与提醒

- 新建 Study 桌面会话自动加载 toknow_status 并调用成功。v13 加入独立提醒时间、后台队列、普通建议的预算及安静时段。没有安装登录启动项。
- 135 项测试通过。独立进程改期和 Windows 静默投递验证通过，补报使用模拟时钟。详见[记录、限制与复验命令](../v2/dev-notes/2026-12-20-reminders.md)。

## 2026-12-20 · 当前用户登录恢复

- 已安装并核对 Windows 启动快捷方式。无待发提醒时不常驻。登录检查与学习指引、对话客户端解耦。
- 139 项测试通过，实测启动项空库退出、隔离用户目录下父进程退出后继续等待及过期补报。未执行真实重启。详见[运行与移除方法](../v2/dev-notes/2026-12-20-login.md)。

## 2026-12-20 · 档案、纠正与验收模型

- [档案第一轮接入](../v2/dev-notes/2026-12-20-profile.md)复用证据、版本、权限和失效机制，托管归档和原生摘录分开标记。未导入真实记录。
- 153 项离线测试通过。隔离订阅验收验证跨会话纠正。后续验收使用 Luna low，空线程核实分配。一次并发初建库锁冲突未能稳定复现，已为连接初始化增加有界重试。

## 2026-12-20 · 偏好适用范围

- 增加中文对比句、限定范围和过去阶段停用。限定后的判断保留两份依据，撤权逐一检查。已有同主题记录时不强制覆盖。
- 160 项离线测试通过。未调用订阅模型。详见[本轮用例、边界与计划](../v2/dev-notes/2026-12-20-scope.md)。

## 2026-12-20 · 轻量模型判断档案语义

- ToKnow 终端和原生 Codex 工具已接入 GPT-6 Luna low。只处理部分直接规则未识别的低敏自述与指代，确认后提交，限制额外调用。
- 167 项离线测试通过。真实订阅验证了一条合成指代，未读写个人库。下一步验证桌面确认与歧义拒判，见[开发记录](../v2/dev-notes/2026-12-20-semantic.md)。

## 2026-12-21 · 桌面档案确认

- [验收记录](../v2/dev-notes/2026-12-21-desktop.md)区分后端模拟选择和桌面实际点击。首次桌面请求未显示，第二轮实际拒绝、同意与回读均通过，临时项目配置已恢复。
- 170 项离线测试通过。增加取消保护、纯回应过滤与终端可选耗时显示，三次尝试上限保持不变。后续观察首次请求不可见的复现条件。

## 2026-12-21 · 动态预算

- 将额外档案判断从每次启动固定三次改为[滚动预算](../v2/dev-notes/2026-12-21-budget.md)。保留上轮补充机会，异常和慢响应触发冷却。新示例使用国家电网二批电工类考试，不建立真实计划。
- 175 项离线测试和独立 Codex 后端表单回归通过。未调用真实模型。下次核对日常终端中用量通知的可用性，继续关注跳过与误判。

## 2026-12-21 · 真实用量通知与跨端进度

- [本轮记录](../v2/dev-notes/2026-12-21-continuity.md)包含真实订阅单轮验收、档案历史失效原因和跨端进度更新。收到一次轮内通知，两窗口均可用。没有额外轮询。
- 181 项离线测试通过。下一步关注同名课程消歧及教材来源、版本和定位，不将考试示例写入个人档案。

## 2026-12-21 · v14 教材与引用

- [使用说明和测量记录](../v2/dev-notes/2026-12-21-library.md)。完成本地导入、版本追溯、章节索引和双入口查询。内容生成最低 GPT-6.1 Sol。旧项目和个人库未作为样本。
- 186 项离线测试、两页 PDF 定位和真实订阅合成对话验收通过。1 万段本地查询 P95 约 3.19 至 5.69 毫秒。下一步把教材版本引用绑定到每次练习。

## 2026-12-21 · v15 练习依据与换版

- [本轮记录](../v2/dev-notes/2026-12-21-citations.md)涵盖教材原句与练习双向查询、版本自动比较、旧依据保留、待核对清单、改名换版、权限与修复。未改个人库。
- 191 项离线测试通过。1,000 处合成引用中预设变化的 10 处全部命中，未多报。下一步讨论用户核对结论如何持久保存，同一变化如何跨多次练习复用。

## v16 教材换版复核

- [本轮记录](../v2/dev-notes/2026-12-21-reviews.md)涵盖跨练习确认、单题重开、撤权与历史导出。未改个人库。

## v17 新版依据匹配与练习修订

- [本轮记录](../v2/dev-notes/2026-12-21-exercise-edits.md)涵盖本地全文匹配、确认改编、继续下一题及再次换版。合成数据验收，未改个人库。

## v18 图表与多处依据

- [本轮记录](../v2/dev-notes/2026-12-21-figures.md)涵盖 PDF 页面指纹、整页独立授权、局部对照、跨书修订和失效处理。使用合成教材，未改个人库。
