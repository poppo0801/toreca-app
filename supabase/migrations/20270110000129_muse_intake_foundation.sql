-- I1: Muse取込の基盤DB（トークン・受付バッチ・停止スイッチ設定）。**骨格のみ**。受付API・候補特定・自動本登録・管理画面はI2以降。
-- 本番へは未適用（適用はユーザーの別承認。適用前に backup:full）。既存テーブル・既存データは変更しない（新規3表のみ）。
--
-- 設定の置き場所: 専用テーブル muse_intake_settings（世帯に1行）。既存 collection_settings は
--   ・世帯に複数セット（set_name）あり、画面（世帯構成員）から直接更新される収集条件であり、
--   ・停止スイッチは「画面から広げない・service_role のみ書く」要件と権限モデルが異なるため、列追加は不適。
-- トークン原文は保存しない（SHA-256 の16進64文字のみ。原文を入れる列は作らない）。
-- 書き込みは service_role のみ。anon・authenticated はトークン/バッチを読み書きできない（ハッシュを世帯構成員に出さない）。
-- 世帯FKは on delete cascade（テスト世帯の掃除 purge_test_households を再定義せずに通すため。本番の世帯削除は既存の運用手順に従う）。

-- ---------------------------------------------------------------- トークン
create table public.muse_api_tokens (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  label text not null check (char_length(label) between 1 and 60),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  scopes text[] not null default array['proposals:write'] check (cardinality(scopes) >= 1 and scopes <@ array['proposals:write']),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  last_used_at timestamptz,
  revoked_at timestamptz,
  check (expires_at is null or expires_at > created_at)
);
comment on column public.muse_api_tokens.token_hash is 'SHA-256（小文字16進64文字）のみ。トークン原文は保存しない';
comment on column public.muse_api_tokens.revoked_at is '失効日時。null でなければ無効（判定ロジックはI2）';
comment on column public.muse_api_tokens.expires_at is '期限。null は無期限。経過後は無効（判定ロジックはI2）';
create index muse_api_tokens_household_idx on public.muse_api_tokens (household_id);

-- ---------------------------------------------------------------- 受付バッチ（冪等性）
create table public.muse_intake_batches (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  batch_id text not null check (char_length(batch_id) between 1 and 100),
  idempotency_key text not null check (char_length(idempotency_key) between 1 and 200),
  request_hash text not null check (request_hash ~ '^[0-9a-f]{64}$'),
  -- 件数などの要約のみ。提案本文・URL全体は保存しない
  result_summary jsonb not null default '{}'::jsonb check (jsonb_typeof(result_summary) = 'object' and pg_column_size(result_summary) <= 4096),
  created_at timestamptz not null default now(),
  unique (household_id, idempotency_key)
);
create index muse_intake_batches_recent_idx on public.muse_intake_batches (household_id, created_at desc);

-- ---------------------------------------------------------------- 停止スイッチ設定（世帯に1行。行が無い＝すべてOFF）
create table public.muse_intake_settings (
  household_id uuid primary key references public.households (id) on delete cascade,
  intake_enabled boolean not null default false,
  auto_register_enabled boolean not null default false,
  stage text not null default 'proposals_only' check (stage in ('proposals_only', 'auto_register')),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null,
  -- 不整合な設定を防ぐ: 自動本登録ONは段階 auto_register のときだけ
  constraint muse_intake_settings_auto_requires_stage check (not auto_register_enabled or stage = 'auto_register')
);
create trigger muse_intake_settings_touch before update on public.muse_intake_settings
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------- RLS・grants
alter table public.muse_api_tokens enable row level security;
alter table public.muse_intake_batches enable row level security;
alter table public.muse_intake_settings enable row level security;

revoke all on public.muse_api_tokens, public.muse_intake_batches, public.muse_intake_settings from public, anon, authenticated;
grant select, insert, update on public.muse_api_tokens to service_role;
grant select, insert on public.muse_intake_batches to service_role;
grant select, insert, update on public.muse_intake_settings to service_role;

-- 設定のみ、世帯構成員が読める（現在の状態表示用）。書き込みは service_role のみ。トークン・バッチには authenticated 向けポリシーを作らない。
grant select on public.muse_intake_settings to authenticated;
create policy muse_intake_settings_select on public.muse_intake_settings
  for select to authenticated using (public.is_household_member(household_id));
