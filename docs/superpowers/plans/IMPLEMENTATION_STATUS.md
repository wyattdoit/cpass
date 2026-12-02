# 实施状态（2026-12-02）

本文记录当前工作区的真实边界；详细设计仍以 `../specs/2026-11-27-cpa-quiz-design.md` 为准。

## 已完成代码

- **基础工程**：React、Vite、TypeScript、Tailwind、HashRouter、通用 UI、生产 PWA 应用壳与基础测试。
- **题库与发布**：六科原创示例、严格 Schema、内容校验、确定性 SHA-256 release 和不可变归档。
- **核心领域**：不可变事件、规范化与 hash、判分、自评、确定性投影、统计、计划和考试规则。
- **本地数据**：账号隔离 Dexie、原子事件/Outbox/投影事务、跨标签 fencing、会话恢复、交卷、备份导入导出和迁移只读恢复。
- **数据库**：Supabase 迁移、RLS、列权限、事件约束、并发配额和真实本地 Postgres/PostgREST 测试。
- **Auth 与同步实现**：GitHub PKCE 流程、允许名单、账号切换、幂等推送、重叠 keyset 拉取、全量对账、退避和调度。
- **题库运行时**：manifest 摘要、按 release 加载完整 bank、Schema/release SHA-256 校验、历史归档读取、显式 Cache Storage 下载、断网回退和未引用缓存清理。
- **完整学习流程**：学习台、七类题库筛选与中英文术语搜索、顺序/随机练习、稳定会话恢复、客观反馈、主观草稿与自评、模拟考试、成绩解析、错题/收藏、历史、统计、计划和设置。
- **备份与设置**：手工同步、账号/设备/Outbox 状态、JSON 导出、导入预检和确认、Outbox 清理防护、退出保留数据。
- **PWA**：应用壳预缓存、Supabase NetworkOnly、题库运行时缓存、活跃会话/Outbox 更新门禁和 BroadcastChannel 多标签更新确认。
- **交付流水线**：PR 验证、真实本地数据库测试、dist 烟雾、迁移历史保护、main 串行生产 environment、最新 SHA 检查和同产物 Pages 部署。
- **首屏性能**：学习页面按路由懒加载，完整题库不进入首屏静态 import。
- **Liquid Glass 与交互验收**：全站统一明亮紫雾玻璃材质、响应式导航和减少动态/透明度回退；手机题库折叠筛选、重置与选择状态完善；计划、自评和设置反馈语义统一，导入、退出与清理使用可访问确认框。

## 已执行验证

- `npm run typecheck`：通过。
- `npm run lint`：通过。
- `npm run validate:content`：通过，6 科、12 章、18 题、1 卷。
- `npm test`：28 个测试文件、182 项测试通过，其中新增真实 release 哈希、篡改拒绝、断网缓存和题库组卷测试。
- `npm run build` 与 `node scripts/smoke-dist.mjs`：通过，release 归档、相对资源、Service Worker 和 `.nojekyll` 均存在。
- `npm run test:e2e`：扩展到 13 项，覆盖公开页面、练习/考试恢复与交卷、主观题自评、四档公开页视口、关键页 axe、减少动态效果和离线刷新；各用例均在对应修复后通过，最后未再做整套重跑。
- `npm run db:test`：本次在 `npx supabase start` 阶段被环境阻塞，已确认 Docker daemon 未运行；未执行 SQL 测试，不能记为本次通过。

## 尚未完成或尚未验收

- 个人学习页的完整浏览器 E2E、跨浏览器上下文恢复和备份中断场景仍需补足；当前浏览器流程主要覆盖访客学习，个人页使用本地组件集成测试。
- 360/768/1024/1440 四档公开页视口、关键页 axe 和减少动态效果已有自动化；完整键盘、个人页视觉和真实多浏览器验收仍需补足。
- GitHub Actions 文件已实现，但尚未在真实 GitHub Actions 运行；actionlint 仅在本地工具可用时验证。
- 真实 GitHub OAuth、生产 Supabase 迁移、线上 Pages、真实双设备同步和生产发布烟雾仍需对应外部环境，不能由本地代码或 mock 冒充完成。
- 构建仍有主 chunk 超过 500 kB 的警告；路由拆包已降低首屏体积，但 Supabase/Auth 等共享依赖仍需后续按实际加载数据优化。
- `npm install` 报告 4 个 low severity 依赖漏洞；未执行可能引入破坏性升级的 `npm audit fix --force`。

因此，本地首版功能代码已经接通，但完整浏览器验收和真实生产上线验收不能标记为完成。
