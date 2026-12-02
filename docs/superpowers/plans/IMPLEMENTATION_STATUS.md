# 实施状态（2026-12-02）

本文记录当前提交的真实边界；详细设计仍以 `../specs/2026-11-27-cpa-quiz-design.md` 为准。

## 已完成

- **基础工程**：React、Vite、TypeScript、Tailwind、HashRouter、通用 UI、生产 PWA 应用壳与基础测试。
- **题库与发布**：六科原创示例、严格 Schema、内容校验、确定性 SHA-256 release 和不可变归档。
- **核心领域**：不可变事件、规范化与 hash、判分、自评、确定性投影、统计、计划和考试规则。
- **本地数据**：账号隔离 Dexie、原子事件/Outbox/投影事务、跨标签 fencing、会话恢复、交卷、备份导入导出和迁移只读恢复。
- **数据库**：Supabase 迁移、RLS、列权限、事件约束、并发配额和真实本地 Postgres/PostgREST 测试。
- **Auth 与同步实现**：GitHub PKCE 流程、允许名单、账号切换、幂等推送、重叠 keyset 拉取、全量对账、退避和调度。

## 部分完成

- **PWA**：应用壳预缓存和 Supabase `NetworkOnly` 已配置；题库显式下载、历史归档保留、活跃会话更新门禁和多标签 Service Worker 协调未完成。
- **学习 UI 准备**：已加入 Markdown/KaTeX 依赖和题库测试夹具；学习页面、真实题库运行时加载和学习 Provider 尚未实现。

## 未完成

- 学习台、题库筛选、练习、主观自评、模拟考试、成绩、错题/收藏、统计、计划和设置的完整页面与用户流程。
- 完整响应式/键盘/axe 验收及四档视口回归。
- 离线刷新、跨浏览器上下文恢复、备份中断等完整 Playwright E2E。
- GitHub Actions 验证、生产迁移、Pages 部署、迁移历史保护和发布烟雾检查。
- 真实 GitHub OAuth、生产 Supabase 迁移、线上 Pages 和真实双设备同步人工验收。

因此当前应用首页仍展示基础产品介绍，不能视为完整 CPA 学习平台首版交付。
