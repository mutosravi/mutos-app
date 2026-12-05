-- 059 (5 Dec 2026, Ravi: "Kwikpic gives code with link which needs to be provided to clients. Give an option for that for both
-- partial and full access links. Sharing both link and code on whatsapp for clients."). Run after 046 (any later file is fine).
--   · client_deliveries.code: the access code that goes with a link (Kwikpic gallery code, a Drive password…), up to 40 characters.
--   · client_after (046's, redefined): gives the code with the same rule as the link (the studio always; the family only while
--     the links are open and not past "Download till").
-- Safe to run again.
alter table public.client_deliveries add column if not exists code text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'client_deliveries_code_len') then
    alter table public.client_deliveries add constraint client_deliveries_code_len check (code is null or length(code) <= 40);
  end if;
end $$;

create or replace function public.client_after(p_token uuid) returns jsonb
  language plpgsql stable security definer set search_path = public as $$
declare l public.client_links; fam boolean; m jsonb; isopen boolean; tot numeric; pd numeric; today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  select * into l from public.client_links where token = p_token and active;
  if l.wedding_key is null then return jsonb_build_object('error', 'This page is not active. Please ask Muto''s.'); end if;
  fam := public.my_email() <> '' and public.my_email() = any(l.emails);
  if not (fam or public.is_desk()) then return jsonb_build_object('error', 'Only the family''s registered Gmail can see this.'); end if;
  m := public.client_money_of(l.wedding_key); isopen := (m ->> 'open')::boolean; tot := (m ->> 'total')::numeric; pd := (m ->> 'paid')::numeric;
  return jsonb_build_object(
    'open', isopen, 'by_hand', (m ->> 'by_hand')::boolean, 'total', tot, 'paid', pd, 'source', m ->> 'source',
    'need', case when tot > 0 then greatest(ceil(tot * 0.9) - pd, 0) else null end,
    'can_claim', fam and ((m ->> 'has_package')::boolean or (m ->> 'bills')::int > 0),
    'deliveries', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'title', d.title, 'kind', d.kind, 'status', d.status, 'note', d.note,
        'has_link', d.link is not null, 'expires_on', d.expires_on, 'expired', d.expires_on is not null and d.expires_on < today,
        'link', case when public.is_desk() or (isopen and (d.expires_on is null or d.expires_on >= today)) then d.link end,
        'code', case when public.is_desk() or (isopen and (d.expires_on is null or d.expires_on >= today)) then d.code end, 'at', d.updated_at) order by d.sort, d.created_at)
      from public.client_deliveries d where d.wedding_key = l.wedding_key), '[]'::jsonb),
    'claims', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'amount', x.amount, 'paid_on', x.paid_on, 'mode', x.mode, 'upi_ref', x.upi_ref,
        'status', x.status, 'why', x.why, 'at', x.at) order by x.at desc)
      from public.client_pay_claims x where x.wedding_key = l.wedding_key), '[]'::jsonb));
end $$;
revoke all on function public.client_after(uuid) from public, anon;
grant execute on function public.client_after(uuid) to authenticated;
