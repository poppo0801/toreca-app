/**
 * Muse取込: 応募状況の反映（任意項目 applications）。本登録済み・登録済みの抽選へ、既存の応募記録の形式（applications 表）で冪等に書く。
 *  - 応募者はプロフィールの表示名（label）で解決し、その系列の有効な応募アカウントが1つに決まるときだけ書く（曖昧・未登録は反映せず理由を残す）
 *  - 既存の応募記録がある場合は上書きしない。同じ内容なら何もしない（再送で重複しない）。食い違うときは候補の reasons と draft.museApplications に理由を残す
 *  - 実際の応募日時が不明なら null のまま（現在時刻で偽らない）
 *  - 購入済みは購入記録（金額・数量）を伴うため対象外（validate で拒否）
 *  - 自動本登録スイッチがOFFのときは書かない（人のデータへの書き込みはスイッチに従う）
 * 読み取りは点検索のみ（候補1行・抽選1行・応募者ごとに応募アカウントと既存の応募記録）。プロフィールはバッチ内で1回だけ読む（必要な列のみ）。
 */
import { setApplied, type Db } from "@/lib/server/lottery-service";
import { healLotteryChain } from "./chain-heal";
import { recordsOf, type CandRow, type ProposalRef, type RouteContext } from "./register";
import type { MuseApplication, ValidItem } from "./validate";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- 新しい列は生成型に無い場合がある
const t = (db: Db, name: string): any => (db as unknown as { from: (n: string) => unknown }).from(name);
const nz = (x: string): string => x.normalize("NFKC").replace(/[\s　]+/g, "").toLowerCase();

export interface ApplicationCounts { applied: number; unchanged: number; conflict: number }
export const emptyApplicationCounts = (): ApplicationCounts => ({ applied: 0, unchanged: 0, conflict: 0 });
export interface ApplyOutcome extends ApplicationCounts { conflicts: string[]; pending: boolean }

export interface ProfileRow { id: string; label: string }

/** 提案の応募状況を lotteryId の抽選へ反映する（抽選が確定している前提）。例外は呼び出し側で保留として扱う */
export async function applyApplications(ctx: RouteContext, lotteryId: string, apps: MuseApplication[]): Promise<ApplyOutcome> {
  const { db, householdId } = ctx;
  const out: ApplyOutcome = { ...emptyApplicationCounts(), conflicts: [], pending: false };
  await healLotteryChain(db, householdId, lotteryId); // 店舗マスターから決まる系列へ付け替えてから、その系列の応募アカウントで解決する
  const lot = await t(db, "lotteries").select("id,chain_id,multi_mode,archived_at").eq("household_id", householdId).eq("id", lotteryId).limit(1).maybeSingle();
  const l = lot.data as { id: string; chain_id: string; multi_mode: string; archived_at: string | null } | null;
  if (!l) { out.pending = true; return out; }
  if (l.archived_at) { out.conflicts.push("srv_app_lottery_archived"); out.conflict += apps.length; return out; }

  const profiles = await ctx.profiles();
  for (const a of apps) {
    const conflict = (code: string) => { out.conflicts.push(`${code}:${a.applicant}`); out.conflict++; };
    const hits = profiles.filter((p) => nz(p.label) === nz(a.applicant));
    if (hits.length !== 1) { conflict(hits.length ? "srv_app_applicant_ambiguous" : "srv_app_applicant_unknown"); continue; }
    const accs = await t(db, "service_accounts").select("id").eq("household_id", householdId).eq("chain_id", l.chain_id).eq("managed_by_profile_id", hits[0].id).eq("active", true).limit(2);
    const rows = (accs.data ?? []) as { id: string }[];
    if (accs.error || rows.length !== 1) { conflict(rows.length > 1 ? "srv_app_account_ambiguous" : "srv_app_account_missing"); continue; }
    const accountId = rows[0].id;
    const wantResult = a.status === "applied" ? "pending" : a.status;

    // 冪等性: 同じ抽選・同じユーザー（プロフィール）の応募記録は、応募アカウントが違っても1件として扱う。
    // 系列の付け替え（healLotteryChain）や手入力で別の応募アカウントに既存の記録があるとき、解決したアカウントで二重に作らない。
    const own = await t(db, "service_accounts").select("id").eq("household_id", householdId).eq("managed_by_profile_id", hits[0].id).limit(100);
    const ownIds = [...new Set([accountId, ...(((own.data ?? []) as { id: string }[]).map((r) => r.id))])];
    const ex = await t(db, "applications").select("id,state,result_status,service_account_id").eq("lottery_id", lotteryId).in("service_account_id", ownIds).limit(20);
    const exRows = (ex.data ?? []) as { id: string; state: string; result_status: string; service_account_id: string }[];
    const cur = exRows.find((r) => r.service_account_id === accountId) ?? exRows[0] ?? null;
    if (ex.error || own.error) { conflict("srv_app_read_failed"); continue; }
    if (cur) {
      // 既存の応募記録は上書きしない。同じ内容なら何もしない
      if (cur.state === "applied" && cur.result_status === wantResult) out.unchanged++;
      else conflict("srv_app_conflict");
      continue;
    }
    // 複数商品の抽選は商品ごとの当落・商品選択が必要なため、ここでは書かない
    if (l.multi_mode !== "single") { conflict("srv_app_multi_item_unsupported"); continue; }
    const r = await setApplied(db, householdId, lotteryId, accountId, true, null, null, { backfill: true, appliedAt: a.appliedAt });
    if (!r.ok) { conflict("srv_app_write_failed"); continue; }
    if (wantResult !== "pending") {
      const up = await t(db, "applications").update({ result_status: wantResult, result_confirmed_at: ctx.now.toISOString() }).eq("lottery_id", lotteryId).eq("service_account_id", accountId).eq("household_id", householdId);
      if (up.error) { conflict("srv_app_write_failed"); continue; }
    }
    out.applied++;
  }
  return out;
}

/** 候補から対象の抽選を決め、応募状況を反映して結果を候補に残す。抽選がまだ無い（保留・仮登録）ときは pending（登録後の再送で反映） */
export async function applyForItem(ctx: RouteContext, i: ValidItem, ref: ProposalRef): Promise<ApplyOutcome | null> {
  if (i.applications.length === 0) return null;
  const { db, householdId } = ctx;
  const { data, error } = await t(db, "collection_candidates").select("id,lottery_id,status,draft,reasons").eq("household_id", householdId).eq("id", ref.candidateId).limit(1).maybeSingle();
  if (error || !data) return { ...emptyApplicationCounts(), conflicts: [], pending: true };
  const cand = data as CandRow & { reasons: string[] | null };
  const rec = recordsOf(cand)[ref.key];
  if (rec?.action === "cancelled") return { ...emptyApplicationCounts(), conflicts: [], pending: true };
  const lotteryId = rec?.lotteryId ?? cand.lottery_id;
  if (!lotteryId) return { ...emptyApplicationCounts(), conflicts: [], pending: true };
  if (!(await ctx.autoGate()).on) return { ...emptyApplicationCounts(), conflicts: [], pending: true };

  const out = await applyApplications(ctx, lotteryId, i.applications);
  if (out.conflicts.length > 0) {
    const prevAll = ((cand.draft ?? {}) as { museApplications?: Record<string, unknown> }).museApplications ?? {};
    const draft = { ...(cand.draft ?? {}), museApplications: { ...prevAll, [ref.key]: { at: ctx.now.toISOString(), proposalId: ref.proposalId, version: ref.version, conflicts: out.conflicts } } };
    const note = `Muse取込: 応募状況を反映できませんでした（${out.conflicts.slice(0, 5).join("、")}）`.slice(0, 300);
    const reasons = [...(cand.reasons ?? []).filter((r) => !r.startsWith("Muse取込: 応募状況を反映できませんでした")), note];
    await t(db, "collection_candidates").update({ draft, reasons }).eq("household_id", householdId).eq("id", cand.id);
  }
  return out;
}
