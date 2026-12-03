-- 056 (3 Dec 2026, Ravi: "One of my managers just prepared a quotation for a lead which I cant see. I can only see the previous one").
-- Run after 050 (any later file fine; safe to run again).
-- The Sales desk listens for other people's changes (sales.html: channel 'sales-desk'), but 041 and 050 never added their tables
-- to Supabase's live feed (publication supabase_realtime), so nothing ever arrived: a quotation, payment or enquiry made by a
-- manager stayed invisible on an open Sales desk until it was reloaded. Row-level security still decides who receives a change.
do $$
declare t text;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then return; end if;
  foreach t in array array['sales_docs', 'money_txns', 'parties', 'bank_accounts', 'sale_items', 'leads', 'lead_log'] loop
    if to_regclass('public.' || t) is not null
       and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
