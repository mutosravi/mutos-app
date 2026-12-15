-- Muto's app · Mark a salary paid, person by person (15 Dec 2026, Ravi: "add option to mark salary paid individually on each staff's profile").
-- Run once, after 065_manager_attendance.sql. Safe to run again.
--
-- salary_payments: one row per payment of a person's salary for a month (several allowed: part now, the rest later).
--   Read: the person himself, admin, managers, accountant (is_payroll). No direct writes: only the two functions below.
-- salary_paid_add(email, month, amount, paid_on, mode, ref, note): admin or manager (a manager never for himself).
-- salary_paid_cancel(id, why): admin, or whoever added it on the same day; the row stays, marked cancelled with the reason.
-- Every add / cancel writes an attendance-log line. The app shows Paid / Part paid / Not paid against the month's "To pay".
create table if not exists public.salary_payments (
  id           uuid primary key default gen_random_uuid(),
  email        text not null,
  month        text not null check (month ~ '^\d{4}-\d{2}$'),
  amount       numeric not null check (amount > 0 and amount < 10000000),
  paid_on      date not null,
  mode         text not null default 'bank' check (mode in ('bank', 'upi', 'cash', 'cheque', 'other')),
  ref          text check (length(ref) <= 80),
  note         text check (length(note) <= 200),
  by_email     text not null,
  created_at   timestamptz not null default now(),
  cancelled_at timestamptz,
  cancelled_by text,
  cancel_why   text check (length(cancel_why) <= 200)
);
create index if not exists salary_payments_em on public.salary_payments (email, month);
alter table public.salary_payments enable row level security;
revoke all on public.salary_payments from anon, authenticated;
grant select on public.salary_payments to authenticated;
drop policy if exists salpay_select on public.salary_payments;
create policy salpay_select on public.salary_payments for select to authenticated using (email = public.my_email() or public.is_payroll());

create or replace function public.salary_paid_add(p_email text, p_month text, p_amount numeric, p_paid_on date, p_mode text, p_ref text default null, p_note text default null) returns jsonb
  language plpgsql security definer set search_path = public as $$
declare e public.employees; r public.salary_payments; mgr boolean := public.my_role() = 'manager';
begin
  if not (public.is_owner() or mgr) then return jsonb_build_object('error', 'Only the admin or a manager can mark a salary paid.'); end if;
  select * into e from public.employees where email = lower(p_email);
  if not found then return jsonb_build_object('error', 'This person is not on the employee list.'); end if;
  if mgr and e.email = public.my_email() then return jsonb_build_object('error', 'You cannot mark your own salary paid. Ask Ravi.'); end if;
  if p_month is null or p_month !~ '^\d{4}-(0[1-9]|1[0-2])$' then return jsonb_build_object('error', 'Pick the month.'); end if;
  if coalesce(p_amount, 0) <= 0 then return jsonb_build_object('error', 'Enter the amount paid.'); end if;
  if p_paid_on is null or p_paid_on > public.today_ist() then return jsonb_build_object('error', 'Pick the day it was paid (today or earlier).'); end if;
  if coalesce(p_mode, '') not in ('bank', 'upi', 'cash', 'cheque', 'other') then return jsonb_build_object('error', 'Pick how it was paid.'); end if;
  insert into public.salary_payments (email, month, amount, paid_on, mode, ref, note, by_email)
    values (e.email, p_month, round(p_amount, 2), p_paid_on, p_mode, nullif(btrim(left(coalesce(p_ref, ''), 80)), ''), nullif(btrim(left(coalesce(p_note, ''), 200)), ''), public.my_email())
    returning * into r;
  insert into public.att_log (by_email, what) values (public.my_email(),
    'Salary paid: ' || e.name || ' · ' || to_char(to_date(p_month || '-01', 'YYYY-MM-DD'), 'Mon YYYY') || ' · ₹' || rtrim(to_char(r.amount, 'FM99,99,99,990.99'), '.') || ' on ' || to_char(r.paid_on, 'DD Mon YYYY') || ' (' || r.mode || coalesce(' ' || r.ref, '') || ')');
  return jsonb_build_object('ok', true, 'id', r.id);
end $$;

create or replace function public.salary_paid_cancel(p_id uuid, p_why text) returns jsonb
  language plpgsql security definer set search_path = public as $$
declare r public.salary_payments; nm text;
begin
  select * into r from public.salary_payments where id = p_id;
  if not found then return jsonb_build_object('error', 'Not found.'); end if;
  if r.cancelled_at is not null then return jsonb_build_object('error', 'Already removed.'); end if;
  if not (public.is_owner() or (r.by_email = public.my_email() and r.created_at > now() - interval '24 hours')) then
    return jsonb_build_object('error', 'Only Ravi can remove this (or whoever added it, within a day).'); end if;
  if coalesce(btrim(p_why), '') = '' then return jsonb_build_object('error', 'Write why you are removing it.'); end if;
  update public.salary_payments set cancelled_at = now(), cancelled_by = public.my_email(), cancel_why = left(btrim(p_why), 200) where id = p_id;
  select name into nm from public.employees where email = r.email;
  insert into public.att_log (by_email, what) values (public.my_email(),
    'Salary payment removed: ' || coalesce(nm, r.email) || ' · ' || r.month || ' · ₹' || rtrim(to_char(r.amount, 'FM99,99,99,990.99'), '.') || ' · Why: ' || btrim(p_why));
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.salary_paid_add(text, text, numeric, date, text, text, text), public.salary_paid_cancel(uuid, text) from public, anon;
grant execute on function public.salary_paid_add(text, text, numeric, date, text, text, text), public.salary_paid_cancel(uuid, text) to authenticated;
