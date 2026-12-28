# 数据维护与权限

Windows 安装版日常换机请先看[图形入口说明](WINDOWS.md)。本文的 npm 命令面向有源码和开发环境的维护者，安装版无需为换机额外安装 Node.js。

v11 增加了[独立密钥的加密恢复点与受管遗忘](PHASE2.md)。本页原有 backup、restore 和 export 命令继续使用明文。恢复副本时清除长期模型专项许可，普通规则仍需核查。

以下命令只在你运行时执行。开发验证只用了系统临时目录中的合成样本。没有为你开启后台备份、扫描旧数据或改写全局设置。

## 恢复演练

假设需要在新目录确认昨天的备份能否恢复学习进度。使用 v2 目录中的终端，先检查当前库，再备份。路径仅为演示，真实使用时选择仅本人可见的目录。

~~~powershell
npm.cmd run data -- check --root "D:\ToKnowData" --workspace learning
npm.cmd run data -- backup --root "D:\ToKnowData" --workspace learning --path "E:\ToKnowOffline"
~~~

第二条命令输出一个新建快照目录的绝对路径。用该路径代替下面的示例。目标工作区名称必须全新，已存在的空目录也不覆盖。

~~~powershell
npm.cmd run data -- restore --path "E:\ToKnowOffline\snapshot-example" --root "D:\ToKnowReview" --workspace review
npm.cmd run data -- check --root "D:\ToKnowReview" --workspace review
~~~

- 恢复后运行 `npm.cmd run desk -- --review "D:\ToKnowReview\review"`。传入恢复命令返回的工作区目录，里面应有 `toknow-probe.sqlite`。桌面以只读连接打开，不创建新库、不迁移、不启动闲时索引、不运行模型或提醒。检查草稿、题图、阅读位置、历史与日程，Ctrl+C 退出。停记副本仍隐藏内容。此操作不会替换日常库。加密恢复点也可在解密恢复到新目录后这样核对。
- 备份通过 SQLite 在线备份接口读取已提交的数据，包括 WAL 中尚未合并的内容。当前图片在同一 SQLite 文件内，无需另配文件复制。未导入的外部链接、Codex 登录、客户端本身和项目代码不在快照内。备份和恢复会检查草稿题图是否缺失、损坏或未被引用。失败时保留原库和上一个可用恢复点。
- 独立快照包含主库与 manifest.json。校验文件大小、SHA-256、应用标记、架构版本、SQLite 完整性、外键、对象当前版本、索引行、图片指纹等。摘要可发现意外损坏，无法鉴别同时被替换的清单和数据库。只恢复可信来源。
- 检查返回计数和事件位置，不输出原话。检查索引的结构和行对应关系，不能证明每个词都被正确分词。
- 恢复只在新目录进行，不切换当前客户端。旧快照可能含后来删除的资料或已过期的授权。恢复后在本地检查，不要自动连接到模型。数据和备份均为明文，请不要将其放入代码仓库或公共同步目录。
- 所有操作会占用磁盘空间。正常失败会清理本次暂存目录。断电等意外可能留下 .incomplete- 或 .restore- 开头的目录，不要作为完整快照使用。

## 旧版本的副本升级

如果需要保留旧进度库字节不变，可先在关闭旧客户端后执行下列命令，源文件必须属于新版 ToKnow，不能指定考研旧项目文件。

~~~powershell
npm.cmd run data -- upgrade-copy --path "D:\ToKnowData\learning\toknow-probe.sqlite" --root "D:\ToKnowReview" --workspace review
~~~

复制完成后只在候选副本执行顺序迁移和完整性检查，失败不会发布候选。正常客户端首次打开原路径仍会就地升级，升级前应先做好独立备份。副本演练不会代替原路径或启动应用。

## 查看空间占用

~~~powershell
npm.cmd run data -- storage --root "D:\ToKnowData" --workspace learning
~~~

只读统计。logicalBytes 是库的逻辑页数乘以页大小。freeBytes 表示可复用整页，仍计入逻辑大小。buckets 按原文、学习、资料、全文检索等类别分组，其中 indexBytes 和 unused 都包含在 bytes 内。SQLite 不提供 dbstat 时分组为 null。disk 分列主文件、WAL 和共享内存文件的观察大小，写入时各项可能变化。逻辑大小不能与磁盘大小相加。reusedBytes 只估计跨对话复用图片所节省的图片原件字节。统计可能遍历数据库，未放进日常启动路径。

## 修复索引与节省空间

同样指定一个源文件和一个全新工作区。两条命令各自独立运行，不会切换当前客户端。

~~~powershell
npm.cmd run data -- repair-copy --path "D:\ToKnowData\learning\toknow-probe.sqlite" --root "D:\ToKnowReview" --workspace repaired
npm.cmd run data -- compact-copy --path "D:\ToKnowData\learning\toknow-probe.sqlite" --root "D:\ToKnowReview" --workspace compact
~~~

repair-copy 在候选副本中重建全文和主题索引。按版本自带的建库脚本补齐缺失的普通索引和触发器，同名但定义异常时拒绝发布。校验历史版本、当前版本、图文绑定、引用边界及文件内容，必要数据缺失时拒绝发布。无法凭索引找回已丢失的原文，也不能判断一段引用的语义是否正确。

compact-copy 分批整理旧消息，核对还原结果后在副本内执行 VACUUM。repacked 为改用文本位置保存的记录数。操作需要额外临时磁盘空间，不能保证小库体积下降。两种命令都不执行遗忘、撤销授权或清理旧备份。

## 导出开放格式

用于自己换系统时保留数据。导出包含本地所有者能看到的历史、旧结论、对话和图片，包括未授权给模型的内容。**明文，仅供本人保管，不能直接发给 AI。** 这个命令不会发送文件。

~~~powershell
npm.cmd run data -- export --root "D:\ToKnowData" --workspace learning --path "E:\ToKnowOffline" --gzip
npm.cmd run data -- verify-export --path "E:\ToKnowOffline\toknow-export-example"
~~~

校验时换成上一条命令输出的目录。默认 UTF-8 JSONL，每行一个 JSON 对象。可选 --gzip 对除图片清单之外的 JSONL 分别压缩，保留相对目录结构。原件不重新编码。导出使用同一读事务，边读边写，避免另拷整库。大量并行写入时可能延迟 WAL 回收，建议在空闲时运行。

| 文件 | 接收方如何理解 |
| --- | --- |
| manifest.json | 格式 toknow-records-v1，数据库版本、数量、末尾事件、各流编码、行数、字节和 SHA-256 |
| objects.jsonl | 稳定 uid、类型、来源键和当前修订号。不能由标题判断两个对象相同 |
| versions.jsonl | 按 seq 排列的事件及该版 data。用 uid 和 version 查找具体版本。receipt 是已核实回执关联的原话 UID。消息保留角色、阶段、分段与图片顺序 |
| aliases.jsonl | 对象别名，允许多个对象同名 |
| permissions.jsonl | 类别当前上限、规则历史与停记线程。对象规则只能收紧类别许可，未理解的规则应拒绝访问。迁往新客户端前另行确认授权 |
| images.jsonl 和 images/ | digest 同时是原件文件名和内容校验值。按 digest 关联，文件名不使用用户原文。外链不下载 |

关系 uses 表示学习主题使用资料，cites 表示资料引用对话。复用前核查当前状态、有效期及 proofVersion。陈述证据 start 和 end 为从零起算的 UTF-16 半开区间。user、assistant、body 各自对应原文列，progress 由 topic、attempt、nextExercise 用单个换行符连接。陈述有效期为 Unix 毫秒，事件 recordedAt 和关系 validUntil 使用 ISO 8601。

verify-export 检查清单格式、文件字节数、摘要、图片及清单中的总数对应关系。不能鉴别来源、验证其他引擎能否正确导入或判断陈述是否属实。没有打包模型凭据、运行中任务、消费进度及可重建索引。要原样恢复 ToKnow 数据库仍使用 backup 和 restore。

## 权限约束

本地所有者服务 store.access 提供 inspect、configure、epoch。规则按类别及单个对象设置。每次变更携带当前规则的 expectedVersion，冲突后需要重新读取。单个对象只能收紧类别权限。store 控制新增记录，assist 控制模型能否使用，send 控制是否允许外部处理。只有同时允许 assist 和 send 才能将进度交给外部模型。拒绝保存不会自动删除历史。

默认普通学习进度延续已经启用的两个入口。对话原文、资料和关系默认限本地。MCP 仍只注册学习进度两个工具，没有搜索原文、修改授权或执行备份的工具。具备 codex: 来源编号的学习进度，还会复核原文对象是否存在并获得对应授权。自主提交的普通进度没有可靠原话映射，无法通过内容相似度推断所有派生关系。授权只约束 ToKnow 服务，不替代系统账户权限，也不能撤回已经交给客户端或模型的内容。

ToKnow 终端在授权变化后开始下一轮前，会丢弃旧线程并按最新许可接续。授权在等待确认时变化，会拒绝该次确认。原生 Codex 已打开的客户端历史由客户端管理，无法通过这些接口抹除。

## 手动增量检查

运行一次 audit 最多检查 32 个变更位置。status 查看已确认位置、末尾位置和异常数量。仅处理现有工作区，不启动定时器或模型。

~~~powershell
npm.cmd run data -- status --root "D:\ToKnowData" --workspace learning
npm.cmd run data -- audit --root "D:\ToKnowData" --workspace learning
npm.cmd run data -- recheck --root "D:\ToKnowData" --workspace learning --seq 42
~~~

同一消费者最多一批在处理。领取有效期为 30 秒。失败后下次可重试时间按 1 秒、2 秒递增，需要再次执行命令。第三次失败会隔离该条并允许后续变更先处理。异常列表只含位置、原因码和时间，不持久化错误正文。recheck 只在复核通过时移除异常。新建副本会保留已确认位置和异常，清空进行中的领取凭据。增量检查面向新增或修改的对象，无法发现已检查对象后续发生的磁盘损坏，仍需完整 check。
