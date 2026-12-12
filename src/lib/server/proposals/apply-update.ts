/**
 * 登録済みの抽選の自動更新（最終判断 update の反映）。
 *  - 変えるのは日時・発表方法・応募条件・応募先（情報源URL）だけ。店舗・商品・応募・当落・購入・辞退の記録には触れない。
 *  - 利用者が入力・編集・確認した抽選は、空欄を埋めるだけ（入力済みの値は変えない。違いは候補に残して知らせる）。
 *  - 利用者が「元に戻す」をした内容と同じ更新は、二度と反映しない。
 *  - 更新前後の値・情報源・時刻を lotteries.update_history に残す（画面から元に戻せる。既存の仕組み auto-update.ts と同じ形）。
 *  - 同時に変更されていたら何もしない（updated_at の一致を条件に書く）。1日の回数の上限は、誤った往復の更新の暴走防止。
 */
import { appendHistory, MAX_AUTO_UPDATES_PER_DAY, type UpdateEntry } from "@/lib/collector/auto-update";
import { flexInputToDb, EMPTY_FLEX, type FlexInput } from "@/lib/lottery-input";
import type { FinalPlan, UpdateField } from "@/lib/judgment/xsource/finalize";
import { validateGroupingMembers, type Db } from "@/lib/server/lottery-service";

type Loose = { from: (n: string) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any
const DATE_COL: Partial<Record<UpdateField, { col: string; key: string; label: string }>> = {
  apply_start: { col: "apply_start", key: "applyStart", label: "応募開始" },
  deadline: { col: "apply_deadline", key: "applyDeadline", label: "応募締切" },
  result_at: { col: "result", key: "resultDate", label: "当選発表" },
  purchase_start: { col: "procedure_start", key: "procedureStart", label: "購入開始" },
  purchase_end: { col: "procedure_deadline", key: "procedureDeadline", label: "購入期限" },
  receive_start: { col: "receive_start", key: "receiveStart", label: "受取開始" },
  receive_end: { col: "receive_deadline", key: "receiveDeadline", label: "受取期限" },
};
const TEXT_COL: Partial<Record<UpdateField, { col: string; max: number; label: string }>> = {
  result_method: { col: "announcement_method", max: 200, label: "発表方法" },
  conditions: { col: "conditions_text", max: 2000, label: "応募条件" },
};
const toFlex = (v: string): FlexInput => {
  const m = /^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}))?$/.exec(v);
  return m ? { precision: m[2] ? "date_time" : "date_only", date: m[1], time: m[2] ?? "" } : EMPTY_FLEX;
};
const show = (p: unknown, d: unknown, at: unknown): string => (p === "date_time" && typeof at === "string" ? new Date(new Date(at).getTime() + 9 * 3600e3).toISOString().slice(0, 16).replace("T", " ") : p === "date_only" ? String(d) : "未確認");

export type UpdateResult = { ok: true; applied: string[]; /** 反映しなかった違い（利用者の入力を守った・上限など） */ kept: string[] } | { ok: false; error: string };

export async function applyFinalUpdate(db: Db, lotteryId: string, plan: Pick<FinalPlan, "changes">, o: { sourceUrl: string; now: Date; appendSource: (db: Db, lotteryId: string, url: string) => Promise<boolean> }): Promise<UpdateResult> {
  const t = () => (db as unknown as Loose).from("lotteries");
  const { data: row, error } = (await t().select("*").eq("id", lotteryId).maybeSingle()) as { data: Record<string, unknown> | null; error: unknown };
  if (error || !row) return { ok: false, error: "抽選を読み取れない" };
  const history = (Array.isArray(row.update_history) ? row.update_history : []) as UpdateEntry[];
  const byHuman = row.source_kind !== "auto" || !!row.confirmed_at || !!row.updated_by_profile_id;
  const dayAgo = o.now.getTime() - 86_400_000;
  const full = history.filter((h) => !h.revertedAt && Date.parse(h.at) >= dayAgo).length >= MAX_AUTO_UPDATES_PER_DAY;
  const before: Record<string, unknown> = {};
  const after: Record<string, unknown> = {};
  const afterKeys: Record<string, string> = {};
  const keys: string[] = [];
  const labels: string[] = [];
  const summary: string[] = [];
  const kept: string[] = [];
  const set = (col: string, v: unknown): void => { before[col] = row[col] ?? null; after[col] = v; };
  for (const c of plan.changes) {
    const d = DATE_COL[c.field];
    const x = TEXT_COL[c.field];
    if (d) {
      const cols = { p: `${d.col}_precision`, d: `${d.col}_date`, at: `${d.col}_at` };
      const fx = toFlex(c.value);
      const nw = flexInputToDb(fx);
      if (nw.precision === "unknown") continue;
      const oldTxt = show(row[cols.p], row[cols.d], row[cols.at]);
      const newTxt = show(nw.precision, nw.date, nw.at);
      if (oldTxt === newTxt) continue;
      const k = `${fx.date}T${fx.precision === "date_time" ? fx.time : "23:59"}`;
      const diff = `${d.label}: ${oldTxt} → ${newTxt}`;
      if (history.some((h) => h.revertedAt && h.afterKeys?.[d.key] === k)) { kept.push(`${diff}（利用者が元に戻した内容）`); continue; }
      if (byHuman && row[cols.p] !== "unknown") { kept.push(`${diff}（利用者が入力した値）`); continue; }
      if (full) { kept.push(`${diff}（1日の更新の上限）`); continue; }
      set(cols.p, nw.precision); set(cols.d, nw.date); set(cols.at, nw.at);
      if (d.col.startsWith("receive_")) set("procedure_split", true);
      keys.push(d.key); labels.push(d.label); afterKeys[d.key] = k; summary.push(diff);
    } else if (x) {
      const old = String(row[x.col] ?? "").trim();
      const v = c.value.slice(0, x.max);
      if (!v || old === v || old.includes(v)) continue;
      const diff = `${x.label}: ${old ? `${old.slice(0, 40)} → ` : ""}${v.slice(0, 60)}`;
      if (history.some((h) => h.revertedAt && h.after?.[x.col] === v)) { kept.push(`${diff}（利用者が元に戻した内容）`); continue; }
      if (byHuman && old) { kept.push(`${diff}（利用者が入力した値）`); continue; }
      if (full) { kept.push(`${diff}（1日の更新の上限）`); continue; }
      set(x.col, v); keys.push(x.col); labels.push(x.label); summary.push(diff);
    }
  }
  if (keys.length) {
    const entry: UpdateEntry = { id: crypto.randomUUID(), at: o.now.toISOString(), keys, labels, before, after, afterKeys, summary, sourceUrl: o.sourceUrl, sourceKind: "new_ai", official: false };
    const cautions = ((Array.isArray(row.cautions) ? row.cautions : []) as { code: string }[]).filter((c) => !((c.code === "deadline_unknown" || c.code === "end_candidate") && keys.includes("applyDeadline")));
    const u = (await t().update({ ...after, update_history: appendHistory(history, entry), cautions, cautions_updated_at: o.now.toISOString() }).eq("id", lotteryId).eq("updated_at", row.updated_at).select("id")) as { data: unknown[] | null; error: unknown };
    if (u.error || !u.data?.length) return { ok: false, error: "同時に変更されたため更新できない" };
  }
  for (const url of [o.sourceUrl, ...plan.changes.filter((c) => c.field === "apply_url").map((c) => c.value)]) if (/^https?:\/\//.test(url)) await o.appendSource(db, lotteryId, url);
  return { ok: true, applied: summary, kept };
}

/** 店舗ごとに独立した抽選を、既存の抽選グループの仕組みでまとめる（人がまとめた・解散したグループは変えない）。失敗しても登録は有効 */
export async function groupAutoLotteries(db: Db, householdId: string, ids: string[], basis: Record<string, unknown>): Promise<string | null> {
  const t = (n: string) => (db as unknown as Loose).from(n);
  try {
    const ls = ((await t("lotteries").select("id,chain_id,bulk_group_id,archived_at").eq("household_id", householdId).in("id", ids)) as { data: { id: string; chain_id: string; bulk_group_id: string | null; archived_at: string | null }[] | null }).data?.filter((l) => !l.archived_at) ?? [];
    if (ls.length < 2 || ls.some((l) => l.chain_id !== ls[0].chain_id)) return null;
    const groups = [...new Set(ls.map((l) => l.bulk_group_id).filter((g): g is string => !!g))];
    if (groups.length > 1) return null;
    let gid = groups[0] ?? null;
    const check = await validateGroupingMembers(db, ids, gid, householdId);
    if (!check.ok) return null;
    if (gid) {
      const g = (await t("lottery_bulk_groups").select("id,dissolved_at").eq("household_id", householdId).eq("id", gid).maybeSingle()) as { data: { dissolved_at: string | null } | null };
      if (!g.data || g.data.dissolved_at) return null;
    } else {
      const g = (await t("lottery_bulk_groups").insert({ household_id: householdId, op_id: crypto.randomUUID(), chain_id: ls[0].chain_id, store_count: 0, title: "", origin: "ai", basis }).select("id").single()) as { data: { id: string } | null };
      if (!g.data) return null;
      gid = g.data.id;
      await t("lottery_group_events").insert({ household_id: householdId, group_id: gid, lottery_id: null, action: "created", origin: "ai", detail: basis });
    }
    for (const l of ls.filter((x) => x.bulk_group_id !== gid)) {
      const u = (await t("lotteries").update({ bulk_group_id: gid }).eq("id", l.id).is("bulk_group_id", null)) as { error: unknown };
      if (!u.error) await t("lottery_group_events").insert({ household_id: householdId, group_id: gid, lottery_id: l.id, action: "added", origin: "ai", detail: {} });
    }
    const n = (await t("lotteries").select("id", { count: "exact", head: true }).eq("bulk_group_id", gid).is("archived_at", null)) as { count: number | null };
    await t("lottery_bulk_groups").update({ store_count: n.count ?? ls.length }).eq("id", gid);
    return gid;
  } catch {
    return null;
  }
}
