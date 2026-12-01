-- UI・機能改善（2026-12）。**本番適用前に backup:full**（コレクションの状態ランクの変換は元に戻せないため）。
--
--  1. 相場管理（151図鑑・相場調査メモ）の状態ランクに「不明」を追加（店頭で状態ランクが表示されていないとき）。カードのレアリティとは別。
--  2. 抽選の受取記録で、実際に購入した数量を記録する: mark_purchased に p_quantities（抽選の商品の明細ID → 実際の数量）を追加。
--     省略時は従来どおり抽選の数量。数量は 0〜抽選の数量（0 はその商品を購入しなかった＝明細を作らない）。全商品が 0 は不可（辞退を使う）。
--     定価の仮入力は実際の数量で計算する。
--  3. 当選の辞退: 受取状態に 'declined' を追加し、辞退の記録（award_declines: 応募・抽選・系列・店舗・辞退した利用者・操作した人・日時）を残す。
--     購入記録・収支は作らない。辞退の取り消しは記録を消さず revoked_at を付ける（ペナルティの確認のため履歴を保持する）。
--  4. コレクションの状態ランクを S/A/B/C/D に統一: 151図鑑の移行（20261231000117）と同じ対応 A+→S／A→A／B+→B／B→C／C→D で変換する。
--     対応づけられない旧表記（「美品」など）・空は変更しない。1回だけ実行する（列のコメントを印にする。再実行で二重変換しない）。updated_at は変えない。
--  5. コレクションの購入元を系列＋店舗に: card_holdings に chain_id・store_id を追加。source（表示用の名称）は残す。
--     既存の source は変更せず、系列の名称・別名、または店舗の名称に**完全に一致し1つに決まるときだけ** chain_id/store_id を補う（推測しない）。
--  6. 会員番号の自由入力: member_numbers に label を追加し、chain_id を任意にする（系列なし＝自由入力。名称は必須）。
--     権限・非公開の扱い（RLS・AI/自動収集に渡さない）は既存の会員番号と同じ。
-- 逆戻し（参考・本番では実行しない）: 追加した列・表・関数の削除。ランクの変換は元に戻らない（復元はバックアップから）。

-- ================================================================ 1. 状態ランク「不明」
do $$
declare
  t text;
  c text;
begin
  foreach t in array array['zukan_price_records', 'zukan_cards', 'market_prices', 'market_purchases'] loop
    for c in
      select conname from pg_constraint
      where conrelid = ('public.' || t)::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%condition%' and pg_get_constraintdef(oid) like '%''S''%'
    loop
      execute format('alter table public.%I drop constraint %I', t, c);
    end loop;
    if t = 'zukan_cards' then
      execute format($f$alter table public.%I add constraint %I check (condition in ('', 'S', 'A', 'B', 'C', 'D', '不明'))$f$, t, t || '_condition_rank_check');
    else
      execute format($f$alter table public.%I add constraint %I check (condition in ('S', 'A', 'B', 'C', 'D', '不明'))$f$, t, t || '_condition_rank_check');
    end if;
  end loop;
end $$;

-- ================================================================ 3. 当選の辞退（受取状態に declined）
do $$
declare
  c text;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.applications'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%fulfillment_status%' and pg_get_constraintdef(oid) like '%procedure_done%'
  loop
    execute format('alter table public.applications drop constraint %I', c);
  end loop;
end $$;
alter table public.applications add constraint applications_fulfillment_status_check check (fulfillment_status in ('none', 'procedure_done', 'purchased', 'declined'));

create table public.award_declines (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households (id) on delete cascade,
  application_id uuid not null,
  lottery_id uuid not null,
  -- 辞退した時点の系列・店舗（マスターの参照と、名称の控え。マスターが消えても名称は残る）
  chain_id uuid,
  store_id uuid,
  chain_name text not null default '',
  store_name text not null default '',
  -- 辞退した利用者（応募アカウントの管理プロフィール）と、操作したプロフィール
  profile_id uuid,
  declined_by_profile_id uuid,
  -- 辞退の前の受取状態（取り消しで戻す）
  prev_fulfillment text not null check (prev_fulfillment in ('none', 'procedure_done')),
  declined_at timestamptz not null default now(),
  revoked_at timestamptz,
  revoked_by_profile_id uuid,
  unique (id, household_id),
  foreign key (application_id, household_id) references public.applications (id, household_id) on delete cascade,
  foreign key (lottery_id, household_id) references public.lotteries (id, household_id) on delete cascade,
  foreign key (chain_id, household_id) references public.chains (id, household_id) on delete set null (chain_id),
  foreign key (store_id, household_id) references public.stores (id, household_id) on delete set null (store_id),
  foreign key (profile_id, household_id) references public.profiles (id, household_id) on delete set null (profile_id),
  foreign key (declined_by_profile_id, household_id) references public.profiles (id, household_id) on delete set null (declined_by_profile_id),
  foreign key (revoked_by_profile_id, household_id) references public.profiles (id, household_id) on delete set null (revoked_by_profile_id)
);
-- 有効な辞退は応募ごとに1件
create unique index award_declines_active on public.award_declines (application_id) where revoked_at is null;
create index award_declines_chain on public.award_declines (household_id, chain_id, declined_at desc);
create index award_declines_store on public.award_declines (household_id, store_id, declined_at desc);
alter table public.award_declines enable row level security;
revoke all on public.award_declines from anon, authenticated;
grant select, insert, update on public.award_declines to authenticated;
grant all on public.award_declines to service_role;
create policy award_declines_select on public.award_declines for select to authenticated using (public.is_household_member(household_id));
create policy award_declines_insert on public.award_declines for insert to authenticated with check (public.is_household_member(household_id));
create policy award_declines_update on public.award_declines for update to authenticated using (public.is_household_member(household_id)) with check (public.is_household_member(household_id));

-- 辞退: 当選・未受取（購入記録が無い）の応募だけ。二重に押しても1件（冪等）
create function public.decline_award(p_application_id uuid, p_actor uuid)
returns void
language plpgsql
set search_path = ''
as $$
declare
  app public.applications;
  lot public.lotteries;
  sid uuid;
  slabel text;
  cname text;
begin
  select * into app from public.applications where id = p_application_id for update;
  if not found then raise exception 'application not found' using errcode = 'P0002'; end if;
  if app.fulfillment_status = 'declined' then return; end if;
  if app.state <> 'applied' or app.result_status <> 'won' then raise exception 'not a winning application' using errcode = '22023'; end if;
  if app.fulfillment_status = 'purchased' or exists (select 1 from public.purchases p where p.application_id = app.id) then
    raise exception 'already purchased' using errcode = '23514';
  end if;
  select * into lot from public.lotteries where id = app.lottery_id;
  if lot.store_mode = 'select_on_apply' then
    sid := app.applied_store_id;
    slabel := coalesce(nullif(app.applied_store_name, ''), (select s.name from public.stores s where s.id = sid), '');
  else
    sid := lot.store_id;
    slabel := coalesce((select s.name from public.stores s where s.id = sid), '');
  end if;
  select c.name into cname from public.chains c where c.id = lot.chain_id;
  insert into public.award_declines (household_id, application_id, lottery_id, chain_id, store_id, chain_name, store_name, profile_id, declined_by_profile_id, prev_fulfillment)
  values (app.household_id, app.id, lot.id, lot.chain_id, sid, coalesce(cname, ''), coalesce(slabel, ''),
          (select s.managed_by_profile_id from public.service_accounts s where s.id = app.service_account_id), p_actor, app.fulfillment_status);
  update public.applications set fulfillment_status = 'declined', updated_by_profile_id = p_actor where id = app.id;
end;
$$;
revoke all on function public.decline_award(uuid, uuid) from public, anon;
grant execute on function public.decline_award(uuid, uuid) to authenticated;

-- 辞退の取り消し（誤操作の修正）。記録は消さず revoked_at を付け、受取状態を辞退の前に戻す
create function public.undo_award_decline(p_application_id uuid, p_actor uuid)
returns void
language plpgsql
set search_path = ''
as $$
declare
  app public.applications;
  d public.award_declines;
begin
  select * into app from public.applications where id = p_application_id for update;
  if not found then raise exception 'application not found' using errcode = 'P0002'; end if;
  if app.fulfillment_status <> 'declined' then return; end if;
  select * into d from public.award_declines where application_id = app.id and revoked_at is null order by declined_at desc limit 1 for update;
  update public.applications set fulfillment_status = coalesce(d.prev_fulfillment, 'none'), updated_by_profile_id = p_actor where id = app.id;
  if found then
    update public.award_declines set revoked_at = now(), revoked_by_profile_id = p_actor where id = d.id;
  end if;
end;
$$;
revoke all on function public.undo_award_decline(uuid, uuid) from public, anon;
grant execute on function public.undo_award_decline(uuid, uuid) to authenticated;

-- ================================================================ 2. 受取時の実際の購入数量
drop function if exists public.mark_purchased(uuid, uuid);
create function public.mark_purchased(p_application_id uuid, p_actor uuid, p_quantities jsonb default null)
returns void
language plpgsql
set search_path = ''
as $$
declare
  app public.applications;
  lot public.lotteries;
  pid uuid;
  sid uuid;
  slabel text;
  k text;
  q int;
  total int := 0;
begin
  select * into app from public.applications where id = p_application_id for update;
  if not found then
    raise exception 'application not found' using errcode = 'P0002';
  end if;
  if app.state <> 'applied' or app.result_status <> 'won' or app.fulfillment_status = 'declined' then
    raise exception 'not a winning application' using errcode = '22023';
  end if;

  select * into lot from public.lotteries where id = app.lottery_id;

  -- 実際の数量の検証: 対象の明細（単一商品=全明細／複数商品=当選した明細）だけ。0〜抽選の数量の整数。全て0は不可
  if p_quantities is not null and p_quantities <> 'null'::jsonb then
    if jsonb_typeof(p_quantities) <> 'object' then raise exception 'invalid quantities' using errcode = '22023'; end if;
    for k in select jsonb_object_keys(p_quantities) loop
      if jsonb_typeof(p_quantities -> k) <> 'number' then raise exception 'invalid quantities' using errcode = '22023'; end if;
      q := (p_quantities ->> k)::numeric;
      if q::numeric <> (p_quantities ->> k)::numeric or q < 0 or not exists (
        select 1 from public.lottery_items i
         where i.id::text = k and i.lottery_id = lot.id and q <= i.quantity
           and (lot.multi_mode = 'single' or exists (select 1 from public.application_item_results r where r.application_id = app.id and r.lottery_item_id = i.id and r.result_status = 'won'))
      ) then
        raise exception 'invalid quantities' using errcode = '22023';
      end if;
    end loop;
    select coalesce(sum(coalesce((p_quantities ->> i.id::text)::int, i.quantity)), 0) into total
      from public.lottery_items i
     where i.lottery_id = lot.id
       and (lot.multi_mode = 'single' or exists (select 1 from public.application_item_results r where r.application_id = app.id and r.lottery_item_id = i.id and r.result_status = 'won'));
    if total <= 0 then raise exception 'invalid quantities' using errcode = '22023'; end if;
  end if;

  update public.applications
     set fulfillment_status = 'purchased',
         procedure_completed_at = coalesce(procedure_completed_at, now()),
         updated_by_profile_id = p_actor
   where id = app.id and fulfillment_status <> 'purchased';

  if lot.store_mode = 'select_on_apply' then
    sid := app.applied_store_id;
    slabel := nullif(app.applied_store_name, '');
  else
    sid := lot.store_id;
    slabel := null;
  end if;

  insert into public.purchases
    (household_id, application_id, chain_id, store_id, store_label, buyer_profile_id, purchased_at, channel, record_kind, source_kind, updated_by_profile_id)
  values (
    app.household_id, app.id, lot.chain_id, sid, case when sid is null then slabel else null end,
    (select s.managed_by_profile_id from public.service_accounts s where s.id = app.service_account_id),
    now(),
    case when lot.receive_method = 'shipping' then 'shipping' else 'store' end,
    'detail', 'lottery', p_actor
  )
  on conflict (application_id) where application_id is not null do nothing
  returning id into pid;

  if pid is not null then
    -- 単一商品: 全明細 / 複数商品: 当選した明細のみ。数量は実際に購入した数量（指定が無ければ抽選の数量）。0 の明細は作らない。
    -- 定価があれば実際の数量で金額を仮入力する（購入時に修正可能）
    insert into public.purchase_items
      (household_id, purchase_id, product_id, quantity, unit, lottery_item_id, amount_paid, updated_by_profile_id)
    select x.household_id, pid, x.product_id, x.qty, x.unit, x.id,
           case x.unit when 'box' then pr.list_price_box * x.qty
                       when 'pack' then pr.list_price_pack * x.qty
                       when 'set' then pr.list_price_unit * x.qty
                       when 'piece' then pr.list_price_unit * x.qty end,
           p_actor
      from (
        select i.*, coalesce((p_quantities ->> i.id::text)::int, i.quantity) as qty
          from public.lottery_items i
         where i.lottery_id = lot.id
           and (
             lot.multi_mode = 'single'
             or exists (
               select 1 from public.application_item_results r
                where r.application_id = app.id and r.lottery_item_id = i.id and r.result_status = 'won'
             )
           )
      ) x
      join public.products pr on pr.id = x.product_id
     where x.qty > 0;
  end if;
end;
$$;
revoke all on function public.mark_purchased(uuid, uuid, jsonb) from public, anon;
grant execute on function public.mark_purchased(uuid, uuid, jsonb) to authenticated;

-- ================================================================ 4. コレクションの状態ランク S/A/B/C/D
do $$
begin
  if coalesce(col_description('public.card_holdings'::regclass, (select attnum from pg_attribute where attrelid = 'public.card_holdings'::regclass and attname = 'condition')), '') not like '%scale:SABCD%' then
    alter table public.card_holdings disable trigger user;
    update public.card_holdings
       set condition = case condition when 'A+' then 'S' when 'A' then 'A' when 'B+' then 'B' when 'B' then 'C' when 'C' then 'D' else condition end
     where condition in ('A+', 'B+', 'B', 'C');
    alter table public.card_holdings enable trigger user;
    comment on column public.card_holdings.condition is '状態ランク scale:SABCD（S/A/B/C/D。2026-12 に旧 A+/A/B+/B/C から変換。対応づけられない旧表記はそのまま）';
  end if;
end $$;

-- ================================================================ 5. コレクションの購入元＝系列＋店舗
alter table public.card_holdings
  add column if not exists chain_id uuid,
  add column if not exists store_id uuid;
alter table public.card_holdings drop constraint if exists card_holdings_source_check;
alter table public.card_holdings add constraint card_holdings_source_check check (char_length(source) <= 120);
alter table public.card_holdings
  add constraint card_holdings_chain_fk foreign key (chain_id, household_id) references public.chains (id, household_id) on delete set null (chain_id),
  add constraint card_holdings_store_fk foreign key (store_id, household_id) references public.stores (id, household_id) on delete set null (store_id);

-- 既存の購入元: 名称が系列（名称・別名）または店舗の名称に完全一致し、1つに決まるときだけ補う。source の文字はそのまま残す
do $$
declare
  h record;
  cid uuid;
  sid uuid;
  n int;
begin
  alter table public.card_holdings disable trigger user;
  for h in select id, household_id, lower(btrim(source)) as s from public.card_holdings where btrim(source) <> '' and chain_id is null and store_id is null loop
    select count(*), min(st.id::text)::uuid into n, sid from public.stores st where st.household_id = h.household_id and st.archived_at is null and lower(btrim(st.name)) = h.s;
    if n = 1 then
      update public.card_holdings set store_id = sid, chain_id = (select chain_id from public.stores where id = sid) where id = h.id;
      continue;
    end if;
    select count(distinct x.cid), min(x.cid::text)::uuid into n, cid from (
      select c.id as cid from public.chains c where c.household_id = h.household_id and c.archived_at is null and lower(btrim(c.name)) = h.s
      union
      select a.chain_id from public.chain_aliases a join public.chains c on c.id = a.chain_id where a.household_id = h.household_id and c.archived_at is null and lower(btrim(a.alias)) = h.s
    ) x;
    if n = 1 then
      update public.card_holdings set chain_id = cid where id = h.id;
    end if;
  end loop;
  alter table public.card_holdings enable trigger user;
end $$;

create or replace function public.save_card_with_holding(p jsonb, p_actor uuid)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  hid uuid := public.current_household_id();
  cid uuid := nullif(p ->> 'card_id', '')::uuid;
  h jsonb := p -> 'holding';
begin
  if hid is null then raise exception 'no household' using errcode = '42501'; end if;
  if cid is null then
    insert into public.card_masters (household_id, name, card_number, set_code, rarity, card_type, product_name, product_id, image_path, thumb_path, image_sha256, source_url, analysis_run_id, updated_by_profile_id)
    values (hid, p -> 'card' ->> 'name', coalesce(p -> 'card' ->> 'card_number', ''), coalesce(p -> 'card' ->> 'set_code', ''), coalesce(p -> 'card' ->> 'rarity', ''),
            coalesce(p -> 'card' ->> 'card_type', ''), coalesce(p -> 'card' ->> 'product_name', ''), nullif(p -> 'card' ->> 'product_id', '')::uuid,
            nullif(p -> 'card' ->> 'image_path', ''), nullif(p -> 'card' ->> 'thumb_path', ''), nullif(p -> 'card' ->> 'image_sha256', ''),
            nullif(p -> 'card' ->> 'source_url', ''), nullif(p -> 'card' ->> 'analysis_run_id', '')::uuid, p_actor)
    returning id into cid;
  elsif not exists (select 1 from public.card_masters where id = cid and household_id = hid) then
    raise exception 'card not found' using errcode = 'P0002';
  end if;
  if h is not null and h <> 'null'::jsonb then
    insert into public.card_holdings (household_id, card_id, quantity, acquired_on, unit_price_yen, source, chain_id, store_id, condition, note, purchase_id, updated_by_profile_id)
    values (hid, cid, (h ->> 'quantity')::int, nullif(h ->> 'acquired_on', '')::date, nullif(h ->> 'unit_price_yen', '')::int, coalesce(h ->> 'source', ''),
            nullif(h ->> 'chain_id', '')::uuid, nullif(h ->> 'store_id', '')::uuid,
            coalesce(h ->> 'condition', ''), coalesce(h ->> 'note', ''), nullif(h ->> 'purchase_id', '')::uuid, p_actor);
  end if;
  return cid;
end;
$$;
revoke all on function public.save_card_with_holding(jsonb, uuid) from public, anon;
grant execute on function public.save_card_with_holding(jsonb, uuid) to authenticated;

-- ================================================================ 6. 会員番号の自由入力
alter table public.member_numbers add column if not exists label text not null default '';
alter table public.member_numbers alter column chain_id drop not null;
do $$
declare
  c text;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.member_numbers'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%member_no%'
  loop
    execute format('alter table public.member_numbers drop constraint %I', c);
  end loop;
end $$;
alter table public.member_numbers
  -- 系列の会員番号は64文字まで（従来どおり）。自由入力（メールアドレス等）は200文字まで
  add constraint member_numbers_member_no_check check (member_no = btrim(member_no) and char_length(member_no) >= 1 and char_length(member_no) <= case when chain_id is null then 200 else 64 end),
  add constraint member_numbers_label_check check (char_length(label) <= 40 and (chain_id is not null or char_length(btrim(label)) >= 1));
