-- 077 · Cancel an approved shooter bill made by mistake (24 Dec 2026, Ravi: "Bill generated once can be edited or reworked?" → yes,
-- only while no part of it is marked paid). The bill stays on record as cancelled with the reason; its shoots and expenses are
-- not billed any more (the board counts only approved bills), so a correct bill can be made. A bill with any part paid stays
-- locked: later changes reach the next bill as correction lines.
-- Run after 076. Safe to run again.

alter table public.pay_bills drop constraint if exists pay_bills_status_check;
alter table public.pay_bills add constraint pay_bills_status_check check (status in ('pending', 'approved', 'declined', 'withdrawn', 'cancelled'));
alter table public.pay_bills add column if not exists cancelled_by text;
alter table public.pay_bills add column if not exists cancelled_at timestamptz;
alter table public.pay_bills add column if not exists cancel_why text check (cancel_why is null or length(cancel_why) <= 300);

create or replace function public.pay_bill_cancel(p_id uuid, p_why text) returns jsonb
  language plpgsql security definer set search_path = public as $$
declare r public.pay_bills;
begin
  if not public.is_owner() then return jsonb_build_object('error', 'Only the admin can cancel a bill.'); end if;
  if length(trim(coalesce(p_why, ''))) = 0 then return jsonb_build_object('error', 'Write why the bill is cancelled. The team member sees it.'); end if;
  select * into r from public.pay_bills where id = p_id for update;
  if r.id is null then return jsonb_build_object('error', 'Bill not found.'); end if;
  if r.status <> 'approved' then return jsonb_build_object('error', 'Only an approved bill can be cancelled (this one is ' || r.status || ').'); end if;
  if coalesce(r.paid, '{}'::jsonb) <> '{}'::jsonb then
    return jsonb_build_object('error', 'Part of this bill is marked paid, so it stays. Untick the paid part first if it was ticked by mistake; otherwise fix the shoots and the next bill gets a correction line.');
  end if;
  update public.pay_bills set status = 'cancelled', cancel_why = left(trim(p_why), 300), cancelled_by = public.my_email(), cancelled_at = now() where id = p_id;
  return jsonb_build_object('ok', true, 'no', r.no);
end $$;
revoke all on function public.pay_bill_cancel(uuid, text) from public, anon;
grant execute on function public.pay_bill_cancel(uuid, text) to authenticated;
