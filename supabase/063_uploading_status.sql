-- 063: "Uploading" as a status of a delivery (After shoot), between Editing and Ready.
-- Ravi, 10 Dec 2026: "Add uploading status option in all deliveries". Run after 035 (any later file is fine). Safe to run again.
-- Set by hand in After shoot, and by itself when an upload to Google Drive starts from After shoot (062, worker/deliver.js:
-- a service that is Not started or Editing turns Uploading). "Share with the family" makes it Ready, as before.
do $$ declare c text;
begin
  for c in select con.conname from pg_constraint con join pg_class t on t.oid = con.conrelid
            where t.relname = 'client_deliveries' and t.relnamespace = 'public'::regnamespace and con.contype = 'c'
              and pg_get_constraintdef(con.oid) ilike '%status%' and pg_get_constraintdef(con.oid) ilike '%editing%' loop
    execute format('alter table public.client_deliveries drop constraint %I', c);
  end loop;
end $$;
alter table public.client_deliveries add constraint client_deliveries_status_check
  check (status in ('waiting', 'editing', 'uploading', 'ready', 'delivered'));
