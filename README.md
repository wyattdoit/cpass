# CPA 学习空间

面向中国注册会计师专业阶段六科的学习单页应用。题库、核心领域、本地事件存储、Auth/同步、完整学习页面、离线下载和发布流水线代码均已接通。真实线上服务和完整浏览器验收的准确边界见 [实施状态](docs/superpowers/plans/IMPLEMENTATION_STATUS.md)。

## 技术栈

- React 19、TypeScript 严格模式
- Vite 8，`base: './'`，支持部署到域名根路径或项目子路径
- Tailwind CSS 4
- React Router `HashRouter`
- `vite-plugin-pwa` 与 Workbox
- Vitest、Testing Library、jsdom
- ESLint

## 环境准备

使用 Node.js 24 LTS 和 npm 11 或更新版本。仓库中的 `.nvmrc` 固定主版本：

```bash
nvm use
npm ci
npm run dev
```

开发服务器地址由 Vite 输出。生产构建使用：

```bash
npm run build
npm run preview
```

构建结果位于 `dist/`。不要将 `dist/`、`node_modules/` 或本地 `.env` 文件提交到仓库。

## 公开配置

复制 `.env.example` 为 `.env.local`，按需填写：

```dotenv
VITE_SUPABASE_URL=
VITE_SUPABASE_PUBLISHABLE_KEY=
```

这两个值是会进入浏览器构建产物的**公开配置**，不是秘密。配置完整时 AuthProvider 可初始化 Supabase PKCE 客户端；配置缺失时不会创建伪会话。学习页面已经实现，真实 GitHub OAuth 与线上 Supabase 仍需在生产环境验收。

`secret`、`service_role`、数据库密码、访问令牌以及 OAuth Client Secret 均不得写入任何 `VITE_` 变量、前端源码或本仓库的示例环境文件。

## 常用命令

| 命令 | 用途 |
| --- | --- |
| `npm run dev` | 启动开发服务器 |
| `npm run build` | 类型检查并生成生产构建 |
| `npm run preview` | 本地预览生产构建 |
| `npm run lint` | 运行 ESLint |
| `npm run typecheck` | 运行 TypeScript 严格类型检查 |
| `npm test` | 运行 Vitest 行为测试 |
| `npm run test:watch` | 监听模式运行测试 |
| `npm run test:e2e` | 构建生产产物，启动 Vite Preview 并使用 Chromium 验证 PWA、相对资源与路由 |
| `npm run validate:content` | 调用 `scripts/validate-content.mjs`，由题库内容阶段提供 |
| `npm run db:test` | 使用真实本地 Supabase/Postgres 验证迁移、RLS、约束与并发配额 |
| `npm run smoke:dist` | 检查 dist 相对资源、PWA、release 归档和 `.nojekyll` |
| `npm run check:migrations` | 检查历史迁移不可修改、删除或重命名 |

`test:e2e` 首次运行前需执行 `npx playwright install chromium`；测试会先执行生产构建，再自动启动 `127.0.0.1:4173` 的 Vite Preview，不依赖开发服务器。`validate:content` 校验静态题库与 release 内容，`db:test` 使用本地 Supabase CLI 与 Docker 启动真实 Postgres，应用迁移后运行 RLS/约束测试和双连接配额并发证明。两个命令都要求对应阶段的文件与本地环境已就绪；环境不可用时命令会明确失败，而不是用 mock 冒充通过。

## 本地数据库与安全边界

仓库在 `supabase/migrations/` 维护版本化 SQL，`supabase/config.toml` 只包含本地开发栈配置，不含任何秘密。本地演练使用真实的 Supabase Postgres，而非 mock：

```bash
# 首次需要 Docker；CLI 通过 devDependency 提供
npx supabase start        # 启动本地栈
npx supabase db reset     # 应用全部迁移
npm run db:test           # 重置 → 迁移 → 真实 RLS/约束测试 → 双连接配额并发证明
```

允许名单由管理员通过 Supabase Studio 的 SQL Editor 或 `npx supabase db query` 维护，普通用户不能写入：

```sql
insert into public.allowed_users (user_id) values ('<auth.users.id>');
-- 移除成员后，其下一次读取/写入请求即被 RLS 拒绝
delete from public.allowed_users where user_id = '<auth.users.id>';
```

安全边界要点：

- `study_events` 是追加式事件表，复合主键 `(user_id, event_id)`；`server_at` 只由数据库默认值生成，`authenticated` 只有列级 `SELECT`/`INSERT`（不含 `server_at`），没有 `UPDATE`/`DELETE`。
- 所有业务表强制 RLS。允许名单成员只能读取/写入自己的事件；未纳入名单的已登录用户和 `anon` 均无业务权限，内部配额表对 API 角色完全不可见。
- 每用户上限 200,000 个事件，通过内部计数表和行锁在触发器内并发安全地执行；第 200,000 个成功、第 200,001 个失败，重复 `event_id` 在满额时仍可 `ON CONFLICT DO NOTHING` 后回读核对。
- 数据库校验事件结构、类型、答案变体、自评分 0..max 与评分点合计、5000 字符、100 题、重复 ID、会话配置和 4 MiB 体积等关键约束，但不声称能验证浏览器上报的答案或 hash 是否“真实”；`event_hash` 是规范化 SHA-256 的诊断辅助，不是数字签名。
- 浏览器只持有 publishable/anon key。`secret`、`service_role`、数据库密码、访问令牌和 OAuth Client Secret 永不写入前端、示例环境文件或本仓库。
- 所有结构变更必须走 `supabase/migrations/` 流水线。迁移通过 `ALTER DEFAULT PRIVILEGES FOR ROLE current_user ... REVOKE` 先撤销 `anon`/`authenticated` 的默认表/序列/函数权限，再查 `pg_default_acl` fail-closed 校验；以后新增的每张业务表仍须在迁移内显式 `REVOKE` 并仅授予所需列级权限，不能依赖 Data API 自动暴露。

## 当前结构

```text
src/
  app/                 # 路由、Provider、公开配置和错误边界
  components/ui/       # 通用 UI 组件
  main.tsx             # 应用入口与 PWA 注册
  index.css            # 全局设计基础
 tests/                # 应用与组件行为测试
```

通用组件包括 Button、Input、Card、Badge、Progress、Dialog、Drawer、Empty、Loading 和 ErrorState。统一采用系统中文字体、明亮紫色、清晰焦点、至少 44px 的主要交互目标，并遵循 `prefers-reduced-motion`。对话框与抽屉提供中文可访问名称、Escape 关闭、基础焦点约束和关闭后的焦点恢复。

## PWA 与路由

PWA 使用确认后更新的注册方式，应用壳由 Workbox 预缓存。Supabase 请求显式使用 `NetworkOnly`，不进入运行时缓存。不可变题库 release 使用 CacheFirst，当前 manifest 使用 NetworkFirst；设置页可显式下载完整题库并清理未引用缓存。更新前会通过 BroadcastChannel 检查所有已打开学习标签，存在活跃会话或 Outbox 时阻止统一刷新。`start_url` 和 `scope` 使用相对路径，避免写死 GitHub Pages 项目名。

路由使用 URL hash，例如 `/#/`；未知页面显示中文错误状态并允许返回首页。登录后的页面包括学习台、题库、练习/考试、成绩与自评、错题/收藏、统计、计划和设置。页面按路由懒加载，完整题库只在需要时按 release 加载并校验 SHA-256。

## CI 与发布

- `.github/workflows/verify.yml`：PR 和可复用验证流水线，执行安装、lint、类型、题库、单测、构建、dist 烟雾、Playwright 和真实本地数据库测试，不使用生产秘密。
- `.github/workflows/deploy.yml`：`main` 串行执行受控 production environment；迁移和 Pages 部署前均检查 SHA 仍为最新 `origin/main`。
- 迁移历史只可追加。破坏性 SQL 需要近期备份证明、人工 environment 批准和 `MIGRATION_BACKUP_APPROVED=yes`。
- Pages 使用验证阶段上传的同一份 `dist`，不写死 `/cpass/`。真实生产迁移、OAuth 和 Pages 发布状态见实施状态文档。

推送 `main` 后可以自动构建发布，但需要先在 GitHub 完成一次性配置：

1. **Settings → Secrets and variables → Actions → Variables** 新增 `VITE_SUPABASE_URL` 和 `VITE_SUPABASE_PUBLISHABLE_KEY`。它们是浏览器公开配置，应放在 Repository Variables，不能只放在 production environment。
2. 创建 **production environment**，配置 `SUPABASE_ACCESS_TOKEN` 和 `SUPABASE_PROJECT_REF` 两个 Secrets；建议开启 required reviewers。破坏性迁移另需 `MIGRATION_BACKUP_APPROVED=yes` 和备份证明。
3. **Settings → Pages → Build and deployment → Source** 选择 **GitHub Actions**。

之后，PR 只运行验证；推送 `main` 会依次执行验证、Supabase 迁移和 Pages 发布。任何验证、最新 SHA 检查或迁移失败都会阻止发布。

## 测试约定

测试覆盖产品介绍与缺失云端配置提示、HashRouter 未知路由、按钮和输入语义、对话框键盘关闭与焦点恢复、题库 release 哈希、断网缓存读取、题库筛选组卷，以及既有事件、投影、存储和同步契约。

```bash
npm run lint
npm run typecheck
npm test
npm run test:e2e
npm run build
```

后续业务实现应继续遵守实施计划中的模块边界，不在 UI 中复制领域规则，不伪造云端同步成功。
