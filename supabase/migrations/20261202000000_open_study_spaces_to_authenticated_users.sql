-- A signed-in account can use its own study space immediately.
alter policy study_events_select_own_when_allowed on public.study_events
  using (user_id = (select auth.uid()));

alter policy study_events_insert_own_when_allowed on public.study_events
  with check (user_id = (select auth.uid()));

alter policy study_events_select_own_when_allowed on public.study_events
  rename to study_events_select_own;

alter policy study_events_insert_own_when_allowed on public.study_events
  rename to study_events_insert_own;
