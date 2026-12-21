# 第二阶段 · 七项决定在数据库 v11 的实现

[产品决定](DECISIONS.md) · [核查和备份](MAINTENANCE.md) · [内核基线](KERNEL.md)

学习进度、有限回顾、路线、复习间隔和时间补记已接入[两个对话入口](README.md)。真实订阅在临时库中完成了纠正与跨入口接续，其他验证边界见[开发记录](dev-notes/2026-12-20-conversation.md)。日常数据库、手动快照和开放格式导出仍是明文。首次打开旧 v2 工作区会自动升级，先关闭旧客户端并备份原库。尚未注册系统服务、修改全局 Codex 或运行环境采集。

## 可以直接使用

### 停记和恢复

在 ToKnow 终端输入 /pause 暂停，/resume 恢复。也识别“这段不记录”和“可以继续记录了”。持续停记会在该工作区保存一个开关，重启后继续生效，进度工具同时停止读写。恢复时丢弃临时线程，不回填停记内容。其他已进入隐私模式的终端仍需各自退出隐私模式。

明确的“这句话别记”或 /once 后接内容，会隔离整轮及回复，下一轮新建线程。无法在一条复合消息内只排除某个子句，也不能可靠识别用户在新会话里主动复述的内容。停记不等于不向模型发送。命中常见密码、验证码或密钥格式时本轮阻止发送。少数敏感表达会在发送前单独询问，只允许一次隔离发送。规则会误判和漏判，不能用作通用敏感信息过滤器。原生 Codex 自身的历史和日志由客户端控制。

### 加密恢复点

在 v2 目录运行。替换路径，密钥和备份库务必分开保管。密钥文件为 32 字节随机值，不能用账户密码替代。丢失密钥后无法通过本工具找回数据。第一次生成密钥时指定全新文件，之后重复使用同一密钥。

~~~powershell
npm.cmd run data -- vault-key --key "F:\Keys\study.toknow-key"
npm.cmd run data -- vault-save --root "D:\ToKnowData" --workspace learning --path "E:\Offline\study.toknow-vault" --key "F:\Keys\study.toknow-key"
npm.cmd run data -- vault-list --root "D:\ToKnowData" --workspace learning --path "E:\Offline\study.toknow-vault" --key "F:\Keys\study.toknow-key"
npm.cmd run data -- vault-restore --root "D:\ToKnowReview" --workspace learning --destination review --point "<列表中的 id>" --path "E:\Offline\study.toknow-vault" --key "F:\Keys\study.toknow-key"
~~~

每个源工作区使用独立文件和密钥。按 UTC 日去重，保留最近 7 个自然日、4 个自然周、12 个自然月的最新点，多个周期可共用一个点。在受信任宿主中按空闲时机调用 backupDue，传 upgrade 为 true 可额外固定当前支持版本的恢复点。没有启动常驻调度，也没有接管旧版升级前的备份。

每次仍需读取全库，在系统临时目录创建明文一致性快照，分成 256 KiB 块，压缩并用 AES-256-GCM 加密，只追加不同块。正常退出清理暂存文件，异常断电可能残留。恢复只发布到新目录，清除历史模型专项许可及进行中任务凭据。不同恢复点共享块，一处损坏可能影响多个点，应另有独立副本。

## 供受信任宿主使用的接口

以下接口从 openStore 返回的服务调用。MCP 仍只有两项学习工具。应用应向模型提供经过筛选的结果，不能直接传递所有者服务。

| 场景 | 行为与边界 |
| --- | --- |
| 敏感授权 | access.classify 根据 uid 标记 ordinary、private 或 sensitive。access.authorize 与 revoke 绑定对象、提供方、模型、用途和 expectedEpoch。用途为 learning、personalization 或 reference。更换接收方或撤回授权即时阻断后续读取。由宿主明确提供身份，现有未绑定身份的模型不能自动使用敏感数据。 |
| 私人片段 | context.forRecipient 返回 quote 和 preferences。前者仅返回当前版本的指定引文与两侧各约 48 个字符，后者核对判断及每条来源的授权。显式禁用的权限优先。尚未把私人原文搜索开放给模型。 |
| 停用与删除 | retention.change 按期望权限版本设置 inactive、trash、restore。停用保留数据，移入回收区后 30 天内可恢复，到期禁止恢复。expired 每次列出最多 50 项供维护程序处理，不在后台自行擦除。 |
| 遗忘 | 先用 retention.inspect 与 affected 核对影响范围，再以当前确认摘要提交。retention.forget 只清理当前库。需要处理受管备份时优先调用 maintenance/vault.mjs 的 forgetManaged，传入同一源工作区、唯一受管备份库、密钥、对象 UID 和确认摘要。逐个重写恢复点，最后处理当前库。只覆盖指定备份库，不覆盖其他副本、导出、日志和第三方，也不保证物理介质擦除。 |
| 长期记忆 | context.explore 按需检查最近 24 条练习，按来源去重，保留反例、替代解释与核实问题。观察到多次帮助记录才提出候选，遇到明确纠正停止向前推断。preferences 以三个独立支持来源且没有反例作为暂定的稳定推断门槛。重要决定仍要核实。没有自动生成人格或心理结论。 |
| 时间 | time.annotate 写入带版本的发生时间、生效区间、依据与修订时间，estimated 必须有结束边界。time.recall 按发生时间检索，缺失时回退到录入时间并标明来源。time.history 查修订。时间段采用左闭右开，估计区间由调用方提供，尚未实现自然语言日历解析。 |
| 会话接续 | core/continuity.mjs 的 matchEnvironment 只处理宿主已授权传入的单次环境信号，按应用白名单匹配文件名或标题，最多 64 条规则。chat 可接收 context，优先采纳明确意图和当前活动。存在多条环境线索且选错影响较大时才澄清。不监听桌面。 |
| 学习调整 | plans.propose 首次建立基准。新进度会对已有计划调整间隔、练习顺序及有效资料。重大调整只进入 pending，plans.decide 须复核进度和资料版本，拒绝或过期不覆盖原方案。没有自动开课或创建日程通知。 |

**重要限制**　目前学习进度按主题形成修订链。移除直接支持进度的原话时，保守地连同整个依赖主题、相关判断和关系一起隐藏。确认彻底遗忘后也会清除这些对象的全部版本。先逐页核查 affected，不能把这一操作当作逐句删除。多个停用原因独立，恢复一个不会绕过其他限制。离线所有者导出仍含未彻底遗忘的记录，并附带停用原因、不可转授的授权历史和 annotations.jsonl 时间与计划记录。

**暂定阈值**　以最近确认的基准比较。终点变化、原路线保留少于四分之三、长度超过基准的 1.5 倍、复习间隔变化超过两倍或全部原资料被替换时，需要先商量。阈值属于工程初值，可按真实体验校准。

## 实测

Windows、Node 24.20.0、十年跨度百万条合成短对话。运行 npm.cmd run bench -- 1000000，预热 10 次后统计 100 次。最初单独复制全量时间索引，主库 564,436,992 字节。仅索引补记记录后主库 488,595,456 字节。后一次按发生时间回看 P95 为 1.036 ms，空日期 1.054 ms，日期加错误码 50.445 ms，日期、主题和高频词组合 10.817 ms。前一次日期加错误码为 20.181 ms，机器负载和计时波动明显，不视为稳定上限。
