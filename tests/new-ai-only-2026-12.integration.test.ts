/**
 * 新方式の単独運用（2026-12）の結合テスト（ローカルのSupabase・実AIは呼ばない・架空データのみ）。npm run test:db
 *  ①新方式が主体のとき、収集の解析は旧方式のAIを呼ばない（取得・原文の保存・新方式への投入だけ。旧方式のAI予算が0でも止まらない）
 *  ②一次判定: 対象外（引用が原文に実在）→ 詳しい調査なしに候補を除外。費用は実行台帳に記録
 *  ③一次判定: 引用が原文に無い対象外は採用しない（候補に残し、通常の深さで調べる）
 *  ④一次判定: 自動の確定が止まっているときは除外せず、理由つきで候補に残す
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ExtractRequest, LotteryExtractor } from "@/lib/ai/provider";
import { runWorker, type CollectDeps } from "@/lib/server/collector/run";
import type { SafeFetchResult } from "@/lib/server/safe-fetch";
import type { Db } from "@/lib/server/lottery-service";
import type { TriageAi, TriageInput } from "@/lib/judgment/xsource/triage";
import { triageCandidate } from "@/lib/server/shadow/triage-job";
import { adminClient, cleanupTestUsers, dbTestsEnabled, signInTestUser } from "./helpers/db";

const NOW = new Date("2027-01-15T00:00:00+09:00");
const ok = (finalUrl: string, body: string): SafeFetchResult => ({ ok: true, finalUrl, status: 200, contentType: "text/html", body, truncated: false });
const PAGE = "<html><body><p>ポケモンカード 拡張パック 抽選販売のお知らせ。架空電機 三宮店にて抽選販売を実施します。応募期間は1月20日まで。</p></body></html>";
const RESULT_PAGE = "<html><body><p>ポケモンカード 抽選販売の当選者の発表です。当選された方には1月10日にメールでご連絡しました。</p></body></html>";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const L = (d: unknown) => d as { from: (t: string) => any; rpc: (n: string, a?: object) => any };

/** 呼ばれたら失敗する旧方式のAI（呼ばれないことの確認） */
function forbidden(calls: { n: number }): LotteryExtractor {
  return {
    engine: "anthropic" as never,
    async extract(_req: ExtractRequest) {
      calls.n++;
      throw new Error("旧方式のAIが呼ばれた");
    },
  };
}
/** 一次判定の偽のAI（固定の出力・費用） */
const fakeTriage = (raw: Record<string, unknown>, costJpy = 0.12): TriageAi & { inputs: TriageInput[] } => {
  const inputs: TriageInput[] = [];
  const fn = async (input: TriageInput) => {
    inputs.push(input);
    return { raw, costJpy };
  };
  return Object.assign(fn, { worstCostJpy: () => 0.5, model: "claude-haiku-5-5", inputs });
};

describe.skipIf(!dbTestsEnabled)("新方式の単独運用（2026-12）", () => {
  const admin = adminClient();
  const svc = admin as unknown as Db;
  const userIds: string[] = [];
  let u1: Db;
  let hid: string;
  let profile: string;
  const enq: { id: string; hash: string }[] = [];

  const deps = (over: Partial<CollectDeps> = {}): CollectDeps => ({
    db: u1,
    householdId: hid,
    trigger: "cron",
    now: NOW,
    actor: profile,
    canRegister: false,
    extractor: null,
    xClient: null,
    fetchList: async () => ok("https://list.example.invalid/", "<html></html>"),
    fetchPage: async (u) => ok(u, u.includes("result") ? RESULT_PAGE : PAGE),
    fetchOembed: async () => ({ ok: false, error: "no" }) as never,
    shadowEnqueue: async (id: string, hash: string) => {
      enq.push({ id, hash });
      return true;
    },
    ...over,
  });
  const setEngine = (engine: "legacy" | "case", auto: boolean) => L(admin).from("collection_settings").update({ judgment_engine: engine, auto_register: auto }).eq("household_id", hid);
  const job = async (name: string) => {
    const url = `https://shop.example.invalid/${name}`;
    const id = (await L(u1).from("collection_candidates").insert({ household_id: hid, dedupe_key: url, source_url: url, title: name, status: "pending", job_state: "pending", reasons: ["解析待ち"], draft: { queued: { kind: "web_page", url, title: name, context: "", sourceName: "t", attempts: 0 } } }).select("id").single()).data!.id as string;
    return id;
  };
  const cand = async (id: string) => (await L(admin).from("collection_candidates").select("status,job_state,reasons,draft,last_good,x_post_id,source_url,due_at").eq("id", id).single()).data;

  beforeAll(async () => {
    const x = await signInTestUser(admin, "naio", 1);
    userIds.push(x.userId);
    u1 = x.db;
    hid = (await u1.rpc("bootstrap_household")).data as string;
    profile = (await u1.from("profiles").select("id").order("sort_order")).data![0].id;
    await L(u1).from("collection_settings").insert({ household_id: hid, worker_enabled: true, worker_batch: 4 });
    await setEngine("case", true);
  });
  afterAll(async () => {
    await cleanupTestUsers(admin, userIds);
  });

  it("① 新方式が主体: 旧方式のAIを呼ばずに原文を保存し、新方式の判断待ちにして投入する（旧方式のAI予算が0でも止まらない）", async () => {
    await L(u1).rpc("save_ai_budget", { p_budget: 0, p_rate: 150, p_actor: profile });
    const id = await job("notice-1");
    const calls = { n: 0 };
    const r = await runWorker(deps({ extractor: forbidden(calls) }));
    expect(r.ok).toBe(true);
    expect(calls.n).toBe(0);
    const c = await cand(id);
    expect(c.status).toBe("pending");
    expect(c.job_state).toBe("review");
    expect(c.reasons[0]).toBe("新方式（AI）の判断待ち");
    expect(c.draft.collectedOnly).toBeTruthy();
    expect(c.draft.input).toBeUndefined(); // 旧方式の下書きは作らない
    expect(c.last_good?.evidence?.text).toContain("抽選販売");
    expect(enq.some((e) => e.id === id)).toBe(true);
    const logs = (await L(u1).from("ai_extraction_logs").select("id").eq("household_id", hid)).data ?? [];
    expect(logs).toHaveLength(0); // 旧方式のAIの利用記録（費用）なし
  });

  it("② 一次判定で対象外（引用が原文に実在）→ 詳しい調査なしに候補を除外。費用は実行台帳に記録", async () => {
    const id = await job("result-1");
    await runWorker(deps({ extractor: forbidden({ n: 0 }) }));
    const c0 = await cand(id);
    expect(c0.job_state).toBe("review");
    const ai = fakeTriage({ scope: "out_of_scope", reason: "結果発表（抽選の告知ではない）", quote: "当選者の発表です", effort: "quick", effort_why: "-", deadline: null, likely_duplicate: false, items: [] });
    const r = await triageCandidate({ db: svc, householdId: hid, candidate: { id, ...c0 }, evidenceHash: "h-1", ai, remainingJpy: 10 });
    expect(r.outcome).toBe("excluded");
    expect(ai.inputs[0].text).toContain("当選者の発表");
    const c = await cand(id);
    expect(c.status).toBe("excluded");
    expect(c.reasons[0]).toContain("新方式（AI）の一次判定で除外");
    expect(c.draft.triage).toMatchObject({ v: 1, hash: "h-1", scope: "out_of_scope" });
    const rows = (await L(admin).from("shadow_judgments").select("cost_jpy,record,structure_new").eq("household_id", hid).eq("candidate_id", id)).data ?? [];
    expect(rows).toHaveLength(1);
    expect(Number(rows[0].cost_jpy)).toBeCloseTo(0.12, 4);
    expect(rows[0].record.kind).toBe("triage");
    expect(JSON.stringify(rows[0].record)).not.toContain("当選者"); // 原文は記録しない
  });

  it("③ 引用が原文に無い対象外は採用しない（候補に残し、通常の深さで調べる）。締切は保存する", async () => {
    const id = await job("notice-2");
    await runWorker(deps({ extractor: forbidden({ n: 0 }) }));
    const c0 = await cand(id);
    const ai = fakeTriage({ scope: "out_of_scope", reason: "受付終了", quote: "この文は原文に無い", effort: "deep", effort_why: "-", deadline: "2027-01-20", likely_duplicate: false, items: [] });
    const r = await triageCandidate({ db: svc, householdId: hid, candidate: { id, ...c0 }, evidenceHash: "h-2", ai, remainingJpy: 10 });
    expect(r.outcome).toBe("kept");
    const c = await cand(id);
    expect(c.status).toBe("pending");
    expect(c.draft.triage.scope).toBe("unsure");
    expect(c.draft.triage.issues).toContain("quote_not_found");
    expect(c.draft.triage.effort).toBe("deep");
    expect(c.due_at).toBeTruthy(); // 一次判定が読んだ締切（優先順位に使う）
  });

  it("④ 自動の確定が止まっているときは除外せず、理由つきで候補に残す", async () => {
    const id = await job("result-2");
    await runWorker(deps({ extractor: forbidden({ n: 0 }) }));
    const c0 = await cand(id);
    await setEngine("case", false);
    const ai = fakeTriage({ scope: "out_of_scope", reason: "結果発表", quote: "当選者の発表です", effort: "quick", effort_why: "-", deadline: null, likely_duplicate: false, items: [] });
    const r = await triageCandidate({ db: svc, householdId: hid, candidate: { id, ...c0 }, evidenceHash: "h-3", ai, remainingJpy: 10 });
    await setEngine("case", true);
    expect(r.outcome).toBe("held");
    const c = await cand(id);
    expect(c.status).toBe("pending");
    expect(c.reasons[0]).toContain("自動の確定が止まっている");
  });

  it("⑤ 予算が最悪費用に満たなければ呼ばない", async () => {
    const id = await job("notice-3");
    await runWorker(deps({ extractor: forbidden({ n: 0 }) }));
    const c0 = await cand(id);
    const ai = fakeTriage({ scope: "in_scope", reason: "", quote: "", effort: "quick", effort_why: "", deadline: null, likely_duplicate: false, items: [] });
    const r = await triageCandidate({ db: svc, householdId: hid, candidate: { id, ...c0 }, evidenceHash: "h-4", ai, remainingJpy: 0.1 });
    expect(r.outcome).toBe("budget");
    expect(ai.inputs).toHaveLength(0);
  });
});
