-- Test for supabase/056_sales_live.sql (after pg_stub, schema and all files up to 055, WITH 056).
\set ON_ERROR_STOP 1
create or replace function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin if ok then raise notice 'PASS %', label; else raise exception 'FAIL %', label; end if; end $$;
select pg_temp.check((select count(*) from pg_publication_tables where pubname = 'supabase_realtime' and tablename in ('sales_docs', 'money_txns', 'parties', 'bank_accounts', 'sale_items', 'leads', 'lead_log')) = 7, 'the Sales desk tables are on the live feed');
\i supabase/056_sales_live.sql
select pg_temp.check(true, 'running 056 again is fine');
