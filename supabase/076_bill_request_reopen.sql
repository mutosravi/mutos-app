-- 076 · Change a decided bill request (24 Dec 2026, Ravi: "How to edit an approved or declined billing request?").
-- The admin's board first undoes what an approved request changed on the bill, then this puts the request back to Waiting,
-- so it can be approved again (with another amount) or declined. Every earlier decision stays in `history`.
-- Run after 075. Safe to run again.

alter table public.bill_requests add column if not exists history jsonb not null default '[]'::jsonb;

create or replace function public.bill_request_reopen(p_id uuid, p_why text default null) returns jsonb
  language plpgsql security definer set search_path = public as $$
declare r public.bill_requests;
begin
  if not public.is_owner() then return jsonb_build_object('error', 'Only the admin can change a decided request.'); end if;
  select * into r from public.bill_requests where id = p_id for update;
  if r.id is null then return jsonb_build_object('error', 'Request not found.'); end if;
  if r.kind = 'accept' then return jsonb_build_object('error', 'An accepted bill cannot be reopened.'); end if;
  if r.status not in ('approved', 'declined') then return jsonb_build_object('error', 'Only an approved or declined request can be reopened (this one is ' || r.status || ').'); end if;
  update public.bill_requests
     set history = coalesce(history, '[]'::jsonb) || jsonb_build_array(jsonb_build_object('status', r.status, 'why', r.why, 'applied', r.applied,
           'decided_by', r.decided_by, 'decided_at', r.decided_at, 'reopened_by', public.my_email(), 'reopened_at', now(), 'reopen_why', nullif(trim(coalesce(p_why, '')), ''))),
         status = 'pending', why = null, applied = null, decided_by = null, decided_at = null
   where id = p_id;
  return jsonb_build_object('ok', true, 'was', r.status);
end $$;
revoke all on function public.bill_request_reopen(uuid, text) from public, anon;
grant execute on function public.bill_request_reopen(uuid, text) to authenticated;
