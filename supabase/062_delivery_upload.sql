-- 062: upload a service's files to Google Drive from After shoot.
-- Ravi, 10 Dec 2026: "an upload option in after shoots of all clients which automatically creates folders and subfolders in my
-- google drive and uploading can be done in a tab of app which does not block it from using it for other things".
-- Run after 035 (any later file is fine). Safe to run again.
--
-- The files never touch Supabase or Cloudflare: the browser sends them straight to the studio Gmail's Drive, into
-- "Muto's deliveries / <client> / <service> / <the folders picked>". The Worker (worker/deliver.js, server key) keeps here:
--   folder_id    the service's Drive folder (made on the first upload)
--   uploaded_at  the last time files arrived;  upload_files  how many files the app sent there in all
-- The family only gets the folder when "Share with the family" is tapped (link filled, shared, Ready); the nightly job stops
-- sharing it after "Download till", like the editors' files (047).
alter table public.client_deliveries add column if not exists folder_id text check (folder_id is null or folder_id ~ '^[A-Za-z0-9_-]{10,200}$');
alter table public.client_deliveries add column if not exists uploaded_at timestamptz;
alter table public.client_deliveries add column if not exists upload_files int not null default 0 check (upload_files >= 0);
