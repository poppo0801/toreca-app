import { describe, expect, it } from "vitest";
import { hashToken } from "./auth";
import { envStops, generateRawToken } from "./admin";

describe("I4: トークン生成・停止スイッチ表示", () => {
  it("原文は受付APIのBearer形式に収まり、毎回異なり、ハッシュは64桁16進", () => {
    const a = generateRawToken();
    expect(a).toMatch(/^tm_[A-Za-z0-9_-]{43}$/);
    expect(a).not.toBe(generateRawToken());
    expect(hashToken(a)).toMatch(/^[0-9a-f]{64}$/);
  });
  it("環境変数は有無だけを返す（値は返さない）", () => {
    expect(envStops({ MUSE_INTAKE_DISABLED: "1" })).toEqual({ intakeDisabled: true, autoRegisterDisabled: false });
    expect(envStops({})).toEqual({ intakeDisabled: false, autoRegisterDisabled: false });
  });
});
