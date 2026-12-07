# Personal Home Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show an actionable personal dashboard with editable plan subjects and truthful per-subject progress on the signed-in home page.

**Architecture:** Reuse `Workspace`, `LearningProvider`, `Plan` events and `Projection`. Add a pure subject-progress selector and a focused subject-management component, then adapt the existing dashboard and routes without changing persistence formats.

**Tech Stack:** React 19, TypeScript, React Router, Tailwind CSS 4, Vitest, Testing Library, Playwright.

---

### Task 1: Preserve the existing case-study work

**Files:**
- Existing modified and untracked case-study files only; exclude `归档.zip` and `题库/`.

- [ ] Run `npx vitest run tests/domain/case-content.test.ts tests/domain/case-progress.test.ts tests/learning/case-page.test.tsx tests/sync/case-progress.test.ts tests/learning/session-page.test.tsx tests/learning/smart-practice-page.test.tsx tests/domain/events.test.ts tests/local/event-store.test.ts`; expect all tests to pass.
- [ ] Run `npm run lint && npm run typecheck && npm run db:test`; expect exit code 0.
- [ ] Stage only case-study implementation, migration and tests, then commit with `feat(module): [PRO-10000] Add case study progress`.

### Task 2: Calculate subject progress with TDD

**Files:**
- Create: `src/features/home/subject-progress.ts`
- Create: `tests/learning/subject-progress.test.ts`

- [ ] Write tests that call `buildSubjectProgress(testManifest, projection, ['accounting'])` and assert coverage, objective accuracy and unmastered counts. Include repeated attempts, subjective attempts, zero attempts, withdrawn questions and manifest order.
- [ ] Run `npx vitest run tests/learning/subject-progress.test.ts`; expect failure because the module does not exist.
- [ ] Implement this interface and derive attempts by mapping `aggregate_id` to the current manifest question:

```ts
export interface SubjectProgress {
  subjectId: SubjectId
  covered: number
  total: number
  coverage: number
  objectiveCorrect: number
  objectiveAttempts: number
  objectiveCorrectRate: number | null
  unmastered: number
}
export function buildSubjectProgress(
  manifest: Manifest,
  projection: Projection,
  subjectIds: readonly SubjectId[],
): SubjectProgress[]
```

- [ ] Run the same test; expect all cases to pass.

### Task 3: Edit plan subjects with TDD

**Files:**
- Create: `src/features/home/subject-settings.tsx`
- Create: `tests/learning/subject-settings.test.tsx`

- [ ] Write component tests for first-use selection, the at-least-one validation, and editing an existing plan. Assert `savePlan` receives `{ ...saved, subject_ids, plan_version: saved.plan_version + 1 }` and no other plan field changes.
- [ ] Run `npx vitest run tests/learning/subject-settings.test.tsx`; expect failure because the component does not exist.
- [ ] Implement controlled checkbox selection using `manifest.subjects`, `savePlan`, existing `Button`, `Dialog` and `Progress` patterns. Expose a first-use inline form and an existing-plan dialog through one component; disable saving while the promise is pending and show errors with `role="alert"`.
- [ ] Run the component tests; expect all cases to pass.

### Task 4: Build the signed-in home and preserve routes

**Files:**
- Modify: `src/features/home/dashboard-page.tsx`
- Modify: `src/app/App.tsx`
- Modify: `src/components/layout/app-shell.tsx`
- Create: `tests/learning/dashboard-page.test.tsx`
- Modify: `tests/App.test.tsx`
- Modify: `e2e/app.spec.ts`

- [ ] Write failing tests for selected-subject rendering, progress labels, subject practice links, the first-use picker and the manage dialog. Add route tests proving `/` is public for guests and personal for authenticated users while `/study` keeps its legacy guest behavior.
- [ ] Run the new tests; expect missing UI and route assertions to fail.
- [ ] Render `SubjectSettings` when `latestPlan(projection)` is absent. Otherwise render the existing dashboard with only `plan.subject_ids` in the subject section, real `SubjectProgress` values, a manage-subjects action and `/practice?subject=<id>` links. Keep daily counts as remaining work.
- [ ] Move the index route under `Workspace`, render `DashboardPage` only for authenticated users and `PublicHome` otherwise. Replace the authenticated `/study` child with `Navigate` to `/`; remove the duplicate learning-navigation entry.
- [ ] Run the new tests and existing app, plan and practice tests; expect all to pass.

### Task 5: Verify, commit and deploy

**Files:**
- Review all tracked changes; do not stage archives or PDFs.

- [ ] Run `npm run lint && npm run validate:content && npm test && npm run build && npm run smoke:dist && npm run check:migrations`; expect exit code 0.
- [ ] Run `npm run test:e2e` and `npm run db:test`; expect Chromium and real Postgres checks to pass.
- [ ] Inspect the production preview at desktop and 390px widths, including keyboard dialog operation and accessible progress bars.
- [ ] Commit the home change with `feat(module): [PRO-10000] Personalize the home dashboard`.
- [ ] Push `main`, watch the GitHub Actions verify, migrate and pages jobs, then smoke-test the deployed public site.
