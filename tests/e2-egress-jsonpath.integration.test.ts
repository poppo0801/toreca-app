/**
 * E2: Egress削減で使う PostgREST の JSONパス記法を、実DB（ローカル・合成データのみ）で検証する。 npm run test:db
 *  - enrichFromListings の絞り込み（.or 内の JSONパス条件）が、従来のJS条件と同じ行を選ぶ（draft=null・空・JSON null・空文字・false を含む）
 *  - refreshBookmarkStates / runHoldPass / repairQueue の別名つきJSON部分取得が、エラーなく値を返す
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "@/lib/server/lottery-service";
import { adminClient, cleanupTestUsers, dbTestsEnabled, signInTestUser } from "./helpers/db";

describe.skipIf(!dbTestsEnabled)("E2: JSONパス記法の実DB検証", () => {
  const admin = adminClient();
  const userIds: string[] = [];
  let hid: string;
  const names = new Map<string, string>();

  const q = (o: Record<string, unknown>) => ({ queued: { kind: "web_page", context: "c", ...o } });
  const cases: Record<string, { draft: unknown; extra?: Record<string, unknown> }> = {
    hit_plain: { draft: q({}) },
    hit_card_only: { draft: q({ card: "x" }) },
    hit_unchecked: { draft: q({ cardChecked: false }) },
    hit_manual_open: { draft: q({}), extra: { triage: "manual", manual_state: "open" } },
    hit_card_json_null: { draft: q({ card: null, fields: { a: 1 } }) },
    hit_card_empty: { draft: q({ card: "", fields: { a: 1 } }) },
    hit_fields_json_null: { draft: q({ card: "x", fields: null }) },
    hit_fields_false: { draft: q({ card: "x", fields: false }) },
    no_checked: { draft: q({ cardChecked: true }) },
    no_complete: { draft: q({ card: "x", fields: { a: 1 } }) },
    no_kind: { draft: { queued: { kind: "x_post", context: "c" } } },
    no_context: { draft: { queued: { kind: "web_page" } } },
    no_draft_null: { draft: null },
    no_draft_empty: { draft: {} },
    no_triage: { draft: q({}), extra: { triage: "auto_exclude" } },
  };

  beforeAll(async () => {
    if (!dbTestsEnabled) return;
    const u = await signInTestUser(admin, "e2jp", 1);
    userIds.push(u.userId);
    hid = (await (u.db as Db).rpc("bootstrap_household")).data as string;
    const rows = Object.entries(cases).map(([k, c]) => ({ household_id: hid, dedupe_key: k, status: "pending", kind: "new", job_state: "review", triage: "auto_retry", draft: c.draft, ...c.extra }));
    const ins = await admin.from("collection_candidates").insert(rows).select("id,dedupe_key");
    expect(ins.error).toBeNull();
    for (const r of ins.data ?? []) names.set(r.id as string, r.dedupe_key as string);
  });
  afterAll(async () => {
    if (dbTestsEnabled) await cleanupTestUsers(admin, userIds);
  });

  it("enrichFromListings の絞り込みは、従来のJS条件と同じ行を選ぶ", async () => {
    const light = await admin
      .from("collection_candidates")
      .select("id")
      .eq("household_id", hid)
      .in("status", ["pending", "failed"])
      .eq("kind", "new")
      .in("job_state", ["review", "failed"])
      .eq("draft->queued->>kind", "web_page")
      .not("draft->queued->>context", "is", null)
      .or("draft->queued->>cardChecked.is.null,draft->queued->>cardChecked.neq.true")
      .or("draft->queued->>card.is.null,draft->queued->>card.eq.,draft->queued->>card.eq.false,draft->queued->>card.eq.0,draft->queued->>fields.is.null,draft->queued->>fields.eq.,draft->queued->>fields.eq.false,draft->queued->>fields.eq.0")
      .or("triage.eq.auto_retry,and(triage.eq.manual,manual_state.eq.open)")
      .limit(300);
    expect(light.error).toBeNull();
    const sql = (light.data ?? []).map((r) => names.get(r.id as string)).sort();
    const all = await admin.from("collection_candidates").select("id,draft,triage,manual_state").eq("household_id", hid);
    const js = (all.data ?? [])
      .filter((r) => {
        const qq = (r.draft as { queued?: { card?: string; cardChecked?: boolean; kind?: string; context?: string; fields?: unknown } } | null)?.queued;
        return !!qq && qq.kind === "web_page" && (!qq.card || !qq.fields) && !qq.cardChecked && !!qq.context && (r.triage === "auto_retry" || (r.triage === "manual" && r.manual_state === "open"));
      })
      .map((r) => names.get(r.id as string))
      .sort();
    expect(sql).toEqual(js);
    expect(sql.length).toBeGreaterThanOrEqual(8);
  });

  it("別名つきのJSON部分取得（受付期間・notices・evidence）は、値が無い行（draft=null・{}）でもエラーにならない", async () => {
    await admin.from("collection_candidates").update({ draft: { input: { applyPeriods: [{ a: 1 }], applyDeadline: "2026-01-01" }, notices: ["n1"] } }).eq("household_id", hid).eq("dedupe_key", "hit_plain");
    await admin.from("collection_candidates").update({ last_good: { evidence: [{ q: 1 }], other: "big" } }).eq("household_id", hid).eq("dedupe_key", "hit_card_only");
    const r = await admin.from("collection_candidates").select("id,apply_periods:draft->input->applyPeriods,apply_deadline:draft->input->applyDeadline,notices:draft->notices,ev:last_good->evidence").eq("household_id", hid).in("dedupe_key", ["hit_plain", "no_draft_null", "no_draft_empty", "hit_card_only"]);
    expect(r.error).toBeNull();
    const by = Object.fromEntries((r.data ?? []).map((x) => [names.get(x.id as string), x]));
    expect(by.hit_plain).toMatchObject({ apply_periods: [{ a: 1 }], apply_deadline: "2026-01-01", notices: ["n1"] });
    expect(by.no_draft_null).toMatchObject({ apply_periods: null, apply_deadline: null, notices: null, ev: null });
    expect(by.no_draft_empty).toMatchObject({ apply_periods: null, notices: null });
    expect(by.hit_card_only).toMatchObject({ ev: [{ q: 1 }] });
  });
});
