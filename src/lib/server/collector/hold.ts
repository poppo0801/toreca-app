import "server-only";
import { legacyMayDecide, loadDecisionEngine } from "@/lib/server/decision-engine";
import { hashNormalized } from "@/lib/collector/queue";
import { rebuildQueued } from "@/lib/collector/queued";
import { decideHold, lowInfoOverride, needsImageRetry, triagePatch } from "@/lib/collector/triage";
import type { FailKind } from "@/lib/collector/queue";
import { extractPageText } from "@/lib/ai/page-text";
import { fetchRespectingRobots } from "@/lib/server/safe-fetch";
import { runReevaluation } from "@/lib/server/collector/reevaluate";
import { bumpStats, type CollectDeps } from "@/lib/server/collector/run";

/** 抽選予告として追跡中か（解析時に草稿へ記録している）。追跡中は回数・締切の近さを理由に要手動確認へ移さない */
function trackingOf(draft: unknown): { startDate: string | null; lastNewsAt: string } | null {
  const tr = (draft as { tracking?: { startDate?: string | null; lastNewsAt?: string } } | null)?.tracking;
  return tr?.lastNewsAt ? { startDate: tr.startDate ?? null, lastNewsAt: tr.lastNewsAt } : null;
}

/** 代替の取得方法（一覧の文章）で読み取り済みか。解析時に草稿へ記録している（保留判定で「代替でも不可」を早く判断するため） */
function altTriedOf(draft: unknown): boolean {
  const d = draft as { viaList?: boolean; queued?: { viaList?: boolean } } | null;
  return !!(d?.viaList || d?.queued?.viaList);
}

/**
 * 保留（自動再調査）の実行（Stage 5T）。ワーカーの各回で、次回調査の時刻を過ぎた候補だけを再調査する。朝6時の収集を待たない。
 *  1) 無料の再調査: 保存済みの解析結果を、現在のマスター・別名辞書・収集条件で照合し直す（登録・重複・除外・対象外の判定。AIは呼ばない）
 *  2) 取得元の再確認（無料）: 告知ページの本文が変わっていれば、再解析待ち（月額予算の範囲）に戻す。変わっていなければAIを呼ばない（同じ入力の再解析をしない）
 *  3) まだ解決しない候補は、締切・回数から「保留を続ける」か「要手動確認」かを判定する。回数・間隔は内部で管理し、設定画面には出さない
 */
export async function runHoldPass(deps: CollectDeps, opts: { max: number; timeLeft: () => number }): Promise<{ checked: number; resolved: number; held: number; manual: number; reanalyze: number }> {
  const { db, householdId, now } = deps;
  const out = { checked: 0, resolved: 0, held: 0, manual: 0, reanalyze: 0 };
  // NEW_AI_LAUNCH: 新方式が判断の主体のときは、旧方式の保留の見直し（受付終了の除外・再評価での登録）をしない
  if (!legacyMayDecide(deps.decisionEngine ?? (await loadDecisionEngine(db, householdId)).engine)) return out;
  const nowIso = now.toISOString();
  const base = () => db.from("collection_candidates").select("id,source_url,dedupe_key,reasons,due_at,hold_count,ai_calls,x_post_id,fail_kind,memo_id").eq("household_id", householdId).eq("job_state", "review").eq("status", "pending").eq("kind", "new");
  const [due, legacy] = await Promise.all([base().eq("triage", "auto_retry").lte("next_run_at", nowIso).order("due_at", { ascending: true, nullsFirst: false }).limit(opts.max), base().is("triage", null).limit(Math.max(0, Math.floor(opts.max / 2)))]);
  const rows = [...(due.data ?? []), ...(legacy.data ?? [])];
  if (rows.length === 0) return out;
  out.checked = rows.length;
  const ids = rows.map((r) => r.id);

  // 1) 無料の再調査（AIなし）
  await runReevaluation(deps, { execute: true, aiMax: 0, ids, budgetMs: Math.max(8_000, opts.timeLeft() - 4_000) }).catch(() => undefined);

  // 1b) X投稿の添付画像を取得し直して再解析（画像が未取得だったものだけ、少数。X API・AIは月額予算の範囲内）
  // E2: 1回目の取得は draft を含まない軽い列のみ。draft.notices は、画像の再取得の前提（X投稿・解析回数・保留回数）を満たす行だけ、JSONの一部で取得する
  const xCand = rows.filter((r) => (!!r.x_post_id || r.dedupe_key.startsWith("x:")) && (r.ai_calls ?? 0) <= 2 && (r.hold_count ?? 0) <= 1);
  const notices = new Map<string, string[]>();
  if (xCand.length > 0) {
    const { data: nd } = await db.from("collection_candidates").select("id,notices:draft->notices").in("id", xCand.map((r) => r.id));
    for (const r of (nd ?? []) as unknown as { id: string; notices: string[] | null }[]) notices.set(r.id, Array.isArray(r.notices) ? r.notices : []);
  }
  const imgIds = xCand
    .filter((r) => needsImageRetry({ isX: true, aiCalls: r.ai_calls ?? 0, holdCount: r.hold_count ?? 0, texts: [...(r.reasons ?? []), ...(notices.get(r.id) ?? [])] }))
    .slice(0, 2)
    .map((r) => r.id);
  if (imgIds.length > 0 && opts.timeLeft() > 20_000) await runReevaluation(deps, { execute: true, aiMax: imgIds.length, classes: ["C"], ids: imgIds, budgetMs: Math.max(10_000, opts.timeLeft() - 4_000) }).catch(() => undefined);

  // 2) 取得元の再確認（無料）。本文が変わったときだけ再解析待ちへ
  // 2回目（再調査の後）は、まだ保留中の行だけ draft つきで読む（解決済みの行の draft は読まない）
  const still = (await db.from("collection_candidates").select("id,source_url,dedupe_key,reasons,due_at,hold_count,page_hash,draft,triage,job_state,status,fail_kind,memo_id").in("id", ids).eq("job_state", "review").eq("status", "pending")).data ?? [];
  out.resolved = ids.length - still.length;
  for (const c of still) {
    if (c.job_state !== "review" || c.status !== "pending") continue;
    let reanalyze = false;
    const patch: Record<string, unknown> = { last_checked_at: nowIso };
    if (c.source_url && !c.dedupe_key.startsWith("x:") && opts.timeLeft() > 10_000) {
      const pg = await (deps.fetchPage ?? ((u: string) => fetchRespectingRobots(u)))(c.source_url);
      if (pg.ok) {
        const text = extractPageText(pg.body, pg.finalUrl).text;
        if (text.length >= 30) {
          const hash = hashNormalized(text);
          // 前回の解析時の本文と異なる場合だけ、再解析する（初回は基準を記録するだけ）
          reanalyze = !!c.page_hash && c.page_hash !== hash;
          patch.page_hash = hash;
        }
      }
    }
    if (reanalyze) {
      const prior = (c.draft as Record<string, unknown> | null) ?? {};
      // 取得済みの一覧の情報（カード・店舗/商品・ヒント・文脈）は、queued が無くなっていても listInfo から引き継ぐ
      const q = rebuildQueued(prior, { kind: "web_page", url: c.source_url ?? "", sourceName: "再調査", reason: "auto_recheck", changed: true });
      await db.from("collection_candidates").update({ ...patch, job_state: "pending", attempts: 0, next_run_at: null, reasons: ["再調査: 告知ページの内容が変わったため、再解析待ち"], draft: { ...prior, queued: q } as never }).eq("id", c.id);
      out.reanalyze++;
      continue;
    }
    // 3) 保留を続けるか、要手動確認か
    const hd0 = decideHold({ now, dueAt: c.due_at ? new Date(c.due_at) : null, gaps: (c.reasons ?? []).slice(0, 8), holdCount: c.hold_count ?? 0, failKind: (c.fail_kind as FailKind | null) ?? null, altTried: altTriedOf(c.draft), important: !!c.memo_id, tracking: trackingOf(c.draft) });
    // 情報充実度 D・E は、要手動確認へ送らず低優先度の追跡にとどめる（利用者の判断が要るもの・締切が近いものを除く）
    const hd = lowInfoOverride(hd0, (c.draft as { assessment?: { rank?: "A" | "B" | "C" | "D" | "E" } } | null)?.assessment?.rank, c.due_at ? new Date(c.due_at) : null, now);
    if (hd.triage === "auto_exclude") {
      await db.from("collection_candidates").update({ ...patch, status: "excluded", job_state: "skipped", fail_kind: "expired", reasons: [hd.reason], resolved_at: nowIso, completed_at: nowIso, ...triagePatch(hd, c, now) }).eq("id", c.id);
      await bumpStats(db, householdId, now, { excluded: 1 });
      out.resolved++;
    } else {
      await db.from("collection_candidates").update(({ ...patch, ...triagePatch(hd, c, now) }) as never).eq("id", c.id);
      if (hd.triage === "manual") out.manual++;
      else out.held++;
    }
  }
  return out;
}
