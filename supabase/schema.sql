-- AccessCity 市民回報：在 Supabase 專案的 SQL Editor 貼上整份、按 Run（可以重複執行）。
--
-- 安全設計：
--   * 資料表與照片空間都開啟 RLS，而且不建立任何 policy：網頁（anon／publishable key）完全不能讀寫。
--   * 只有 Vercel 中繼站用 secret key（service_role）存取，由中繼站檢查格式、大小、頻率後才寫入。
--   * 不存原始 IP，只存「IP + 祕密鹽」的雜湊，用來限制同一人送出的次數。
--   * status 與 reviewed_* 欄位預留給第 6 步管理員後台審核。

create table if not exists public.reports (
  id               uuid primary key default gen_random_uuid(),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),

  -- 設施：source_key:source_record_id（例如 taipei_aed:00572fa5aa135e7a），同步後不會變
  facility_key     text not null check (facility_key ~ '^[a-z0-9_]{2,40}:[A-Za-z0-9_/-]{1,64}$'),
  facility_name    text check (char_length(facility_name) <= 120),
  facility_type    text check (char_length(facility_type) <= 40),

  -- 使用者填的內容
  issue_type       text not null check (issue_type in ('broken','blocked','dirty','wrong_info','missing','safety','other')),
  description      text not null check (char_length(description) between 5 and 500),
  photo_path       text check (char_length(photo_path) <= 200),

  -- AI 摘要與分類（ai_status：done＝AI 完成、fallback＝AI 不能用時沿用使用者選的類型）
  ai_status        text not null default 'fallback' check (ai_status in ('done','fallback')),
  ai_category      text check (ai_category in ('broken','blocked','dirty','wrong_info','missing','safety','other')),
  ai_summary       text check (char_length(ai_summary) <= 120),
  ai_severity      text check (ai_severity in ('low','medium','high')),
  ai_spam          boolean not null default false, -- AI 判斷與設施無關或灌水：前台先不顯示，留給後台看
  ai_personal_info boolean not null default false, -- 描述含個資：前台只顯示摘要

  -- 審核（第 6 步後台使用）
  status           text not null default 'pending' check (status in ('pending','approved','rejected','resolved')),
  reviewed_at      timestamptz,
  reviewed_by      text,
  review_note      text check (char_length(review_note) <= 500),

  ip_hash          text not null check (char_length(ip_hash) = 64)
);

create index if not exists reports_facility_idx on public.reports (facility_key, created_at desc);
create index if not exists reports_ip_idx on public.reports (ip_hash, created_at desc);
create index if not exists reports_created_idx on public.reports (created_at desc);
create index if not exists reports_status_idx on public.reports (status, created_at desc);

-- 更新時自動改 updated_at（後台審核時會用到）
create or replace function public.reports_touch() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists reports_touch on public.reports;
create trigger reports_touch before update on public.reports
  for each row execute function public.reports_touch();

-- RLS 開啟、沒有 policy＝anon 與登入使用者都不能讀寫；service_role 不受 RLS 限制
alter table public.reports enable row level security;
revoke all on public.reports from anon, authenticated;
-- 新的 Supabase 專案不會自動把新資料表權限給 service_role，要明確給中繼站讀寫
grant select, insert, update, delete on public.reports to service_role;

-- 照片空間：私人（不公開網址），單檔上限 2 MB，只收 JPEG
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('report-photos', 'report-photos', false, 2097152, array['image/jpeg'])
on conflict (id) do update
  set public = false, file_size_limit = 2097152, allowed_mime_types = array['image/jpeg'];
-- storage.objects 預設已開啟 RLS；這裡不建立任何 policy，照片只能由中繼站上傳、產生短期連結。

-- ───────────────────────── 第 6 步：管理員後台 ─────────────────────────
-- 管理員名單：只有列在這裡的 Supabase Auth 使用者能登入後台。
-- 帳號在 Authentication → Users → Add user 建立（自己設密碼），再執行：
--   insert into public.admins (user_id, email)
--   select id, email from auth.users where email = '你的 Email'
--   on conflict (user_id) do nothing;
create table if not exists public.admins (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  email      text,
  created_at timestamptz not null default now()
);
alter table public.admins enable row level security;
revoke all on public.admins from anon, authenticated;
grant select on public.admins to service_role; -- 中繼站只讀名單；新增或移除管理員在 SQL Editor 做

-- AI 使用紀錄：中繼站每次呼叫 Groq 記一筆。只記功能、結果、token 數與耗時，不記使用者問的內容。
create table if not exists public.ai_usage (
  id                bigint generated always as identity primary key,
  created_at        timestamptz not null default now(),
  feature           text not null check (feature in ('chat','ask','reports','other')),
  outcome           text not null check (outcome in ('ok','busy','upstream','no_key','error')),
  http_status       int,
  model             text check (char_length(model) <= 80),
  prompt_tokens     int,
  completion_tokens int,
  total_tokens      int,
  latency_ms        int,
  retried           boolean not null default false -- 被限流後等候重試過一次
);
create index if not exists ai_usage_created_idx on public.ai_usage (created_at desc);
alter table public.ai_usage enable row level security;
revoke all on public.ai_usage from anon, authenticated;
grant select, insert, delete on public.ai_usage to service_role;
grant usage on sequence public.ai_usage_id_seq to service_role;
