import { describe, expect, it } from "vitest";
import { museReasonLabel, museReasonLabels } from "./muse-reason-label";

describe("Muse保留理由の日本語表示", () => {
  it("内部コードをそのまま出さない", () => {
    expect(museReasonLabel("srv_deadline_past")).toBe("応募締切を過ぎています");
    expect(museReasonLabel("srv_missing:deadline")).toBe("応募締切が未確認です");
    expect(museReasonLabel("srv_something_new")).toBe("確認が必要な項目があります");
    expect(museReasonLabel("some_internal_code")).toBe("確認が必要な項目があります");
    expect(museReasonLabel("複数商品のため確認")).toBe("複数商品のため確認");
  });
  it("重複する理由はまとめる", () => {
    expect(museReasonLabels(["srv_no_primary_source", "srv_no_primary_source"])).toHaveLength(1);
  });
});
