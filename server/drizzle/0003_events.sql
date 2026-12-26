create table events (
  id uuid primary key,
  title text not null,
  starts_at timestamptz not null,
  ends_at timestamptz,
  motivation text not null default '',
  description text not null default '',
  script jsonb not null default '[]'::jsonb,
  status text not null check (status in ('active', 'archived')),
  current_version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_at is null or ends_at >= starts_at)
);

create index events_starts_at_idx on events (starts_at);
create index events_status_idx on events (status);

create table event_participants (
  id uuid primary key,
  event_id uuid not null references events (id),
  kind text not null check (kind in ('student', 'group', 'named')),
  student_id uuid references students (id),
  group_id uuid references groups (id),
  display_name text not null default '',
  role text,
  sort_order integer not null,
  check (
    (kind = 'student' and student_id is not null and group_id is null)
    or (kind = 'group' and group_id is not null and student_id is null)
    or (kind = 'named' and student_id is null and group_id is null and length(trim(display_name)) > 0)
  )
);

create index event_participants_event_id_idx on event_participants (event_id);
create index event_participants_student_id_idx on event_participants (student_id);
create index event_participants_group_id_idx on event_participants (group_id);
create unique index event_participants_event_student_uidx on event_participants (event_id, student_id) where student_id is not null;
create unique index event_participants_event_group_uidx on event_participants (event_id, group_id) where group_id is not null;
