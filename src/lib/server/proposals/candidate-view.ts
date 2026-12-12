/**
 * 抽選候補の画面に出す、新方式の解析結果（1つの応募機会＝1件）。読み取りと変換だけ（書き込み・AIの呼び出しなし）。
 * 一覧・詳細・「確認・登録」は、ここで作った値を正式なデータとして使う（旧方式の下書きが無くても使える）。
 */
import { opportunityState } from "@/lib/collector/candidate-visibility";
import type { LotteryInput } from "@/lib/lottery-input";
import type { LotteryDraft } from "@/lib/lottery-match";
import type { AppData } from "@/types/domain";
import { stripMarkup } from "@/lib/judgment/xsource/finalize";
import { draftFromProposal } from "./confirm";
import { fieldsWithChanges, inputsFromPlan, readPlans } from "./finalize-job";
import type { AutoItemState } from "./auto-apply";

/** 画面に要る登録案の列 */
export interface ViewProposal {
  id: string;
  proposal_key: string;
  version: number;
  item_no: number;
  decision: string;
  verified: boolean;
  fields: Record<string, { value: string | null; quote?: string | null }>;
  source_urls: string[];
  apply_unit: string;
}
export interface OpportunityView {
  key: string;
  proposalId: string;
  version: number;
  /** open=人が確認・登録できる／registered=登録・結び付け済み／excluded=除外／working=AIが判断中 */
  state: "open" | "registered" | "excluded" | "working";
  chain: string;
  store: string;
  /** 対象の店舗（応募時に選ぶ・店舗ごとに別）。無ければ空 */
  stores: string[];
  products: string[];
  productIds: string[];
  input: LotteryInput | null;
  flags: LotteryDraft["flags"];
  summary: LotteryDraft["summary"] | null;
  modePending: boolean;
  /** 詳細に出す行（値のあるものだけ） */
  rows: { label: string; value: string; href?: string }[];
  /** 登録されていない理由（短く） */
  reason: string | null;
  lotteryId: string | null;
}

const RECV: Record<string, string> = { store: "店頭", shipping: "発送", either: "店頭か発送" };
const CHANNEL: Record<string, string> = { online: "通販", store: "店頭", both: "店頭・通販" };
const md = (v: string | null | undefined): string => {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}:\d{2}))?/.exec(v ?? "");
  return m ? `${+m[2]}/${+m[3]}${m[4] ? ` ${m[4]}` : ""}` : "";
};
const range = (a: string | null | undefined, b: string | null | undefined): string => (md(a) || md(b) ? `${md(a)}〜${md(b)}` : "");

/** 候補の応募機会（除外した機会も含む。順番は投稿の中の順） */
export function opportunitiesOf(c: { draft: unknown; reasons: string[]; source_url: string | null }, proposals: readonly ViewProposal[], data: AppData, now: Date, userView = false): OpportunityView[] {
  const plans = readPlans(c.draft);
  const states = ((c.draft as { autoApply?: Record<string, AutoItemState> } | null)?.autoApply ?? {}) as Record<string, AutoItemState>;
  return proposals.map((p) => {
    const sp = plans[p.proposal_key]?.proposalId === p.id ? plans[p.proposal_key] : undefined;
    const st = states[p.proposal_key]?.proposalId === p.id ? states[p.proposal_key] : undefined;
    const plan = sp?.plan;
    const row = { ...p, pages: [], candidate_id: "", superseded_at: null } as unknown as Parameters<typeof inputsFromPlan>[0];
    let input: LotteryInput | null = null;
    let dr: LotteryDraft | null = null;
    try {
      dr = draftFromProposal({ fields: plan ? fieldsWithChanges(row, plan) : row.fields, source_urls: p.source_urls ?? [], apply_unit: p.apply_unit }, data, now, c.source_url ?? undefined);
      input = plan && plan.products.length && (plan.chain.masterId || plan.chain.name) ? inputsFromPlan(row, plan, data, now, c.source_url ?? undefined)[0] ?? dr.input : dr.input;
      const urls = [...new Set([...(c.source_url ? [c.source_url] : []), ...(p.source_urls ?? []), ...(input.sourceUrls ?? [])])].filter((u) => /^https?:\/\//.test(u)).slice(0, 10);
      input = { ...input, sourceUrls: urls, items: input.items.filter((i) => i.product.id || i.product.name).length ? input.items : dr.input.items };
    } catch {
      /* 値の形が合わないときは、項目の表示だけにする */
    }
    const f = plan ? fieldsWithChanges(row, plan) : p.fields;
    const v = (k: string): string => String(f[k]?.value ?? "").trim();
    const stores = plan && (plan.storeMode === "select_on_apply" || plan.storeMode === "per_store") ? plan.stores.map((s) => data.stores.find((x) => x.id === s.masterId)?.name ?? s.name).filter(Boolean) : v("target_stores") ? [v("target_stores")] : [];
    const channel = plan && plan.channel !== "unknown" ? plan.channel : v("sales_channel");
    const store = plan?.storeMode === "per_store" && stores.length > 1 ? `${stores.length}店舗` : input?.storeMode === "none" ? (channel === "online" ? "通販" : "") : input?.store.name || (channel === "online" ? "通販" : "");
    const rows: OpportunityView["rows"] = [];
    const add = (label: string, value: string, href?: string): void => {
      if (value) rows.push({ label, value, ...(href ? { href } : {}) });
    };
    add("応募期間", range(v("apply_start"), v("deadline")) || "未確認");
    add("当選発表", [md(v("result_at")) || (v("result_at") ? v("result_at") : "未確認"), v("result_method")].filter(Boolean).join("・"));
    add("購入期間", range(v("purchase_start"), v("purchase_end")));
    add("受取期間", range(v("receive_start"), v("receive_end")));
    add("受取方法", RECV[v("receive_method")] ?? CHANNEL[channel] ?? "");
    add("対象店舗", stores.slice(0, 12).join("、"));
    add("数量", plan?.products.length && plan.products.some((x) => x.quantity > 1) ? plan.products.map((x) => `${x.quantity}`).join("／") : v("quantity"));
    add("口数", v("per_person_limit"));
    add("応募条件", v("conditions"));
    add("応募方法", v("apply_method"));
    if (/^https?:\/\//.test(v("apply_url"))) add("応募先", hostOf(v("apply_url")), v("apply_url"));
    const done = st && (st.action === "created" || st.action === "linked" || st.action === "updated");
    const humanReview = userView ? p.fields._ask_human?.value : null;
    const state = opportunityState(c.draft, { ...p, human_review: humanReview });
    const reason = done ? (st.action === "created" ? "登録済み" : st.action === "updated" ? "登録済みの抽選を更新" : "登録済みの抽選と同じ") : st?.action === "excluded" ? st.reason ?? "対象外" : humanReview || (sp?.issues.length ? `判断の根拠を確認できない（${sp.issues[0]}）` : plan?.action === "hold" ? plan.missing || plan.reason : proposals.length === 1 ? c.reasons[0] ?? null : null);
    return {
      key: p.proposal_key,
      proposalId: p.id,
      version: p.version,
      state,
      chain: input?.chain.name || v("chain"),
      store,
      stores,
      products: (input?.items ?? []).map((i) => i.product.name ?? "").filter(Boolean),
      productIds: (input?.items ?? []).map((i) => i.product.id).filter((x): x is string => !!x),
      input,
      flags: dr?.flags ?? {},
      summary: dr?.summary ?? null,
      modePending: plan ? false : !!dr?.modePending,
      rows,
      reason: reason ? stripMarkup(reason) : null,
      lotteryId: st?.lotteryId ?? null,
    };
  });
}
const hostOf = (u: string): string => {
  try {
    return new URL(u).host.replace(/^www\./, "");
  } catch {
    return u.slice(0, 40);
  }
};

/** 一覧の並び・絞り込み・不足の判定・除外の入力が使う下書き（まだ決まっていない最初の機会の値） */
export function draftOfOpportunities<T extends object>(draft: T | null, ops: readonly OpportunityView[]): T | null {
  const o = ops.find((x) => x.state === "open" && x.input) ?? ops.find((x) => x.input);
  if (!o) return draft;
  return { ...(draft ?? {}), input: o.input, summary: o.summary ?? undefined, flags: {}, modePending: o.modePending, warnings: [], fields: undefined, provisional: undefined } as unknown as T;
}
