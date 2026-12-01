# CPA 学习空间完整首版 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 按已确认设计交付六科 CPA 学习 SPA，包含完整学习流程、离线事件存储、Supabase 同步、备份、PWA、响应式 UI、数据库约束和自动部署。

**Architecture:** React 页面只调用应用服务和领域接口；不可变事件经同一 Dexie 事务写入事件表、Outbox 和投影。Supabase 仅保存身份与学习事件，静态题库按不可变 release 发布。所有合并、判分、统计、计划和考试终态均放在不依赖 React 或浏览器的 TypeScript 领域模块中。

**Tech Stack:** React 19、Vite、TypeScript、Tailwind CSS、React Router HashRouter、Dexie、Supabase JS、Zod、Workbox/vite-plugin-pwa、Vitest、Testing Library、Playwright、axe、Supabase CLI/Postgres、GitHub Actions。

---

## 文件边界

- `src/domain/`：Schema、稳定规范化、判分、事件归并、投影、统计、计划、考试；无 I/O。
- `src/data/local/`：按用户隔离的 Dexie 数据库、事务写入、备份；唯一本地事实入口。
- `src/data/supabase/`：PKCE Auth、允许名单、事件分页拉取与幂等推送。
- `src/data/sync/`：去抖/节流调度、重叠 keyset 游标、全量对账、退避和隔离。
- `src/data/questions/`：静态 manifest、release 归档读取与显式离线下载。
- `src/features/`：页面和页面 hooks，不复制领域规则。
- `src/components/`、`src/app/`：设计系统、应用壳、路由、Provider、错误边界。
- `content/`、`scripts/`：六科示例内容、不可变 release 生成和完整内容校验。
- `supabase/`：版本化 SQL、本地配置和真实 RLS/约束测试。
- `tests/`、`e2e/`：领域/集成回归和浏览器验收。

## Task 1：基础工程与可构建应用壳

**Files:** `package.json`, `package-lock.json`, `tsconfig*.json`, `vite.config.ts`, `index.html`, `src/main.tsx`, `src/app/App.tsx`, `src/app/providers.tsx`, `src/components/ui/*`, `src/index.css`, `.env.example`, `README.md`

- [ ] 固定 Node 24 LTS（`.nvmrc`）与 npm lockfile；定义 `dev/build/lint/typecheck/test/test:e2e/validate:content/db:test` 脚本。
- [ ] 配置 Vite `base: './'`、HashRouter、Tailwind、路径别名和 PWA；公开 Supabase 环境缺失时显示明确配置状态而非写入伪会话。
- [ ] 建立按钮、输入、卡片、对话框、抽屉、徽标、进度、空/错/加载状态组件；所有交互控件有中文标签、清晰焦点和至少 44px 触控目标。
- [ ] 验证：`npm ci && npm run typecheck && npm run build`，预期无类型错误且产出 `dist`。

## Task 2：题库 Schema、六科内容与不可变 release

**Files:** `src/domain/content.ts`, `content/subjects/*.json`, `content/exams/*.json`, `scripts/build-content.mjs`, `scripts/validate-content.mjs`, `tests/content.test.ts`

- [ ] 用 Zod 定义科目、章节、术语、三类题目、评分点、来源、资源、试卷配置；示例使用固定 UUID、稳定 option ID 和明确“示例”来源。
- [ ] 测试客观答案引用、多选集合、主观 rubric 总分、术语/章节/资源引用、重复 UUID 和考试分值；先断言非法样本被拒绝。
- [ ] 构建脚本规范化内容并计算 SHA-256，产出当前 manifest 与永久保留的 `public/content/releases/<release>/`；首屏仅 `import` 摘要，完整题目按 release 动态获取。
- [ ] 校验 100 道主观题、每题 5000 字的合法/越界会话，保证创建前拒绝超限而不是交卷时失败。
- [ ] 验证：`npm run test -- tests/content.test.ts && npm run validate:content`，预期全部通过。

## Task 3：事件、判分和确定性投影

**Files:** `src/domain/events.ts`, `src/domain/canonical.ts`, `src/domain/grading.ts`, `src/domain/projection.ts`, `src/domain/exam.ts`, `src/domain/stats.ts`, `src/domain/planner.ts`, `tests/domain/*.test.ts`

- [ ] 定义六类事件的 Zod Schema，覆盖 `schema_version` 1/2 读取；`attempt_id === attempt.submitted.event_id`；自评范围、评分点合计、答案长度和题量均校验。
- [ ] 实现递归键排序的 JSON 规范化与 SHA-256，hash 覆盖用户、ID、类型、聚合、payload、版本、设备和 client_at；任何导入/同步比较均重算。
- [ ] 以 `(client_at,event_id)` 排序最新 attempt、同 attempt 自评、收藏和计划；最新 attempt 未自评时不得继承旧自评。
- [ ] 实现最早有效 `session.finalized` 终态，普通 checkpoint 永不重开；模拟统计仅采纳终态引用的 attempt，缺失关联 attempt 显示“同步未完成”。
- [ ] 客观题严格集合判分；主观自评与客观正确率分离；时长按题型封顶；上海学习日、覆盖度、连续学习和周趋势共用有效 attempt 集合。
- [ ] 计划按未做题、未掌握错题和当日考试分配，不重复造题；逾期考试直到完成或改期。
- [ ] 验证：`npm run test -- tests/domain`，覆盖逆序到达、并发交卷、三题 10/30 未作答、跨日和旧版本事件。

## Task 4：按账号隔离的本地事务与恢复

**Files:** `src/data/local/database.ts`, `src/data/local/schema.ts`, `src/data/local/event-store.ts`, `src/data/local/session-service.ts`, `src/data/local/backup.ts`, `tests/local/*.test.ts`

- [ ] Dexie 数据库存 events/outbox/projections/meta/quarantine/import_marker；数据库名和每条记录均绑定 owner_user_id，设备 ID 独立保存。
- [ ] `appendEvents` 在一个事务中校验 owner、追加不可变事件、合并仅未上传的普通 checkpoint Outbox、重算投影；最终交卷与 attempts 同事务提交。
- [ ] checkpoint 保存 release、题目版本/顺序、位置、完整草稿、累计前台时长和 deadline；恢复时按当前时间计算剩余毫秒，过期走同一幂等交卷函数。
- [ ] 每页云端事件去重、投影应用和游标推进同事务；失败整体回滚。禁止自动清库，迁移失败开放只读导出。
- [ ] 导出全部保留事件、未同步事件和 release 诊断；导入先完成 100 MiB/Schema/账号/hash/全部重复冲突预检，再分批事务合并并保留中断标记。
- [ ] 清数据前检测 Outbox，未同步时要求同步或导出并二次确认；退出默认锁定而非删除。
- [ ] 验证：`npm run test -- tests/local`，断言中断后事件/投影/游标一致、重复导入幂等、篡改答案拒绝。

## Task 5：Supabase 数据库、Auth 与同步

**Files:** `supabase/migrations/20261201000000_initial_study_events.sql`, `supabase/tests/001_rls_and_constraints.sql`, `supabase/config.toml`, `src/data/supabase/client.ts`, `src/features/auth/*`, `src/data/sync/*`, `tests/sync/*.test.ts`

- [ ] 建 `allowed_users` 和复合主键 `study_events`；最小列权限、RLS、event_type/schema/JSON 约束、4 MiB 上限、200,000 配额触发器，authenticated 无 UPDATE/DELETE/server_at 写权限。
- [ ] 数据库验证结构约束和归属，不声称可验证浏览器声明的答案/hash 是否真实；前端仍必须重算 hash。
- [ ] SQL 测试使用两个允许用户、一个未允许用户和匿名角色，覆盖双向隔离、匿名拒绝、非法自评分/体积/配额和不可变事件。
- [ ] PKCE GitHub OAuth 固定根回调，交换后清除 code 并保留 hash；允许名单决定开通状态；BroadcastChannel 同步多标签换号/退出。
- [ ] 推送每批 100/8 MiB，主键冲突忽略后回读完整行重算比较；不同内容隔离且不删除 Outbox。
- [ ] 拉取按 `(server_at,event_id)` keyset、200/页、重叠 5 分钟，每 24 小时全量对账；网络退避 1–60 秒，8 次后 5 分钟，权限/hash/schema 错误不盲重试。
- [ ] 新事件 2 秒去抖，普通 checkpoint 每会话 15 秒节流；交卷/退出优先，启动/聚焦/恢复网络/60 秒周期触发。
- [ ] 验证：`npm run test -- tests/sync` 与 `npm run db:test`；后者使用本地真实 Postgres/RLS，Docker 不可用必须明确报告而不能用 mock 代替。

## Task 6：静态题库离线与 PWA 更新

**Files:** `src/data/questions/repository.ts`, `src/data/questions/downloads.ts`, `src/sw.ts`, `vite.config.ts`, `tests/questions/*.test.ts`

- [ ] 首屏读取摘要；练习按 release/章节加载，校验响应 Schema/hash；下载按用户操作执行并展示状态。
- [ ] 应用壳预缓存，公共题库运行时缓存；永不缓存 Supabase 私有响应。当前/历史 release 归档通过 manifest 可寻址。
- [ ] 活跃会话或 Outbox 非空时 SW 等待确认，多标签统一切换；更新不触碰 IndexedDB 和仍被引用的归档。
- [ ] 验证：构建后检查 manifest、SW scope、相对资源；离线刷新和旧 release 恢复由 E2E 覆盖。

## Task 7：设计系统、学习台、题库与计划

**Files:** `src/app/App.tsx`, `src/components/layout/*`, `src/features/home/*`, `src/features/bank/*`, `src/features/plan/*`, `src/components/markdown/*`, `tests/ui/*.test.tsx`

- [ ] 明亮紫色、16px 卡片、系统中文字体；渐变只用于今日任务和主行动；360/768/1024/1440 响应式无意外横溢。
- [ ] 未登录仅产品介绍；学习台展示今日新题/错题/考试、继续上次、答题时长、周正确率、连续学习和六科进度。
- [ ] 题库支持科目/章节/题型/难度/来源/状态/关键词及中英文术语搜索；筛选与批量组卷共用有效投影。
- [ ] Markdown 默认禁 HTML，经过 sanitize 后渲染；KaTeX 和本地资源离线可用；术语可点击及键盘聚焦。
- [ ] 计划编辑考试日、每日新题/错题、目标科目和考试日程，站内展示逾期任务。
- [ ] 验证：Testing Library 行为测试、键盘测试和 axe 严重/关键问题扫描。

## Task 8：练习、主观题、模拟考试与成绩

**Files:** `src/features/practice/*`, `src/features/exam/*`, `src/features/review/*`, `src/features/stats/*`, `src/hooks/use-session-timer.ts`, `tests/ui/*.test.tsx`, `e2e/learning.spec.ts`

- [ ] 顺序/随机/章节/错题/收藏练习均创建稳定 session；恢复不重新抽题，客观提交即时反馈，收藏独立。
- [ ] 主观草稿 500ms 去抖，失焦/切题/隐藏立即 checkpoint；提交生成 attempt，自评生成独立事件并支持修正。
- [ ] 考试使用单调时钟显示、墙钟 deadline 恢复；后台不计有效时长但持续倒计时，归零和过期恢复共用交卷。
- [ ] 交卷同事务写所有非空 attempt 与 finalized；空白题保留 0 分、未作答，不产生 attempt/待自评；已交卷只读。
- [ ] 成绩展示客观得分、主观待自评、总分、逐题解析；错题/收藏支持历史记录和再练习。
- [ ] 统计严格使用 Task 3 口径，不把自评包装为自动正确率。
- [ ] 验证：桌面/手机完整学习 E2E、跨浏览器上下文恢复、刷新/离线/超时交卷。

## Task 9：设置、同步反馈和备份交互

**Files:** `src/features/settings/*`, `src/components/sync-status.tsx`, `e2e/settings.spec.ts`

- [ ] 显示账号、设备、最近同步、待同步/离线/需处理状态、手工同步和分科下载。
- [ ] 导出 Blob JSON；导入显示事件数/时间范围并确认，无效文件绝不修改数据，冲突明确列出。
- [ ] 退出保留并锁定账号空间；清理本机数据执行 Outbox 防护；公共题库缓存可单独清理。
- [ ] 验证：E2E 导出→清理→导入→重复导入，刷新后投影不重复，断网状态不伪报云成功。

## Task 10：CI/CD 与发布安全

**Files:** `.github/workflows/deploy.yml`, `.github/workflows/verify.yml`, `scripts/smoke-dist.mjs`, `scripts/check-migrations.mjs`, `README.md`

- [ ] PR 仅验证且无生产秘密；main 串行执行 npm ci、lint/typecheck、单测、内容校验、本地 Supabase/RLS、Playwright、构建和 dist 烟雾。
- [ ] 生产迁移与 Pages 使用受控 environment、并发组 `cancel-in-progress: false`，两个生产步骤前检查 SHA 仍为 `origin/main` 最新头部。
- [ ] 上传并部署同一 dist；包含 `.nojekyll`；默认 Pages 不写死 `/cpass/`；秘密只用于 CLI 迁移，公开 key 仅 Repository Variables。
- [ ] 校验历史迁移不可删改；破坏性 SQL 无近期备份证明和人工 environment 批准则停止；回滚文档要求新提交和补偿迁移。
- [ ] 验证：actionlint（可用时）、本地 dist 烟雾、workflow 静态检查；真实 OAuth/生产迁移/线上 Pages 未执行时明确列为未验证。

## Task 11：完整验收、审查与交付

**Files:** 所有上述文件及 `README.md`

- [ ] 执行 `npm ci && npm run lint && npm run typecheck && npm run validate:content && npm test && npm run build`。
- [ ] 执行 `npm run db:test`、`npm run test:e2e`、四档视口溢出检查、键盘与 axe；失败必须修复或明确记录环境阻断。
- [ ] 运行独立代码审查，重点检查终态不可逆、同步原子性、hash 冲突、账号隔离、未同步数据删除和生产秘密。
- [ ] 最后运行 `postman status`，记录本地契约/测试设置；不把额外 Postman 初始化作为本 SPA 的无关范围。
- [ ] 查看最终 diff 和状态，提交含约定署名的 commit；经用户已确认的目标执行 `git push origin HEAD:main`，如实报告 workflow 和线上人工验收状态。
