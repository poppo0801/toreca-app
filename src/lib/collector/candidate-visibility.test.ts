import { describe, expect, it } from "vitest";
import { isUserReviewCandidate, opportunityState } from "@/lib/collector/candidate-visibility";

describe("抽選候補を利用者が対応できるものに限る", () => {
  it("AIの判定待ちだけ・処理済みだけは表示しない", () => {
    expect(isUserReviewCandidate({ draft: null }, [])).toBe(false);
    expect(isUserReviewCandidate({ draft: { input: { chain: {} } } }, ["working"])).toBe(false);
    expect(isUserReviewCandidate({}, ["working", "registered", "excluded"])).toBe(false);
  });
  it("混在ケースと明示手動確認および旧方式の下書きを残す", () => {
    expect(isUserReviewCandidate({}, ["working", "open"])).toBe(true);
    expect(isUserReviewCandidate({ kind: "update", lottery_id: "1" }, ["working", "open"])).toBe(true);
    expect(isUserReviewCandidate({ triage: "manual", manual_state: "open" }, ["working"])).toBe(true);
    expect(isUserReviewCandidate({ draft: { input: { chain: {} } } }, [])).toBe(true);
    expect(isUserReviewCandidate({ kind: "update", draft: { input: {} } }, [])).toBe(false);
  });
  it("新しい案に古い登録・除外ステータスを流用しない", () => {
    const draft = { autoApply: { k: { proposalId: "id-v1", action: "created" } } };
    expect(opportunityState(draft, { id: "id-v1", proposal_key: "k", decision: "none" })).toBe("registered");
    expect(opportunityState(draft, { id: "id-v2", proposal_key: "k", decision: "none" })).toBe("working");
    expect(opportunityState(draft, { id: "id-v2", proposal_key: "k", decision: "tentative" })).toBe("open");
    expect(opportunityState(draft, { id: "id-v2", proposal_key: "k", decision: "none", human_review: "アプリで応募条件を確認" })).toBe("open");
  });
});
