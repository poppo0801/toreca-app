import { afterEach, describe, expect, it, vi } from "vitest";
import { buyMarketFromPriceAction } from "./actions";
import { buyZukanFromPriceAction } from "../zukan/actions";

const auth = vi.hoisted(() => ({
  from: vi.fn(), rpc: vi.fn(), select: vi.fn(), eq: vi.fn(), maybeSingle: vi.fn(),
  getUser: vi.fn(async () => ({ data: { user: { id: "authenticated" } } })),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ ...auth, auth }) }));
const pid = "00000000-0000-4000-8000-000000000001";
const quoteId = "00000000-0000-4000-8000-000000000002";
const quoteDate = "2026-10-09";
afterEach(() => vi.clearAllMocks());

describe("登録された相場を起点に購入する日付", () => {
  it.each([
    ["相場調査メモ", buyMarketFromPriceAction, "market_prices", "market_buy_from_price_tx", "p_purchased_on"],
    ["151図鑑", buyZukanFromPriceAction, "zukan_price_records", "zukan_buy_from_price_tx", "p_acquired_on"],
  ] as const)("%s: サーバー側で相場の日付を読み、その日でトランザクションに渡す", async (_label, run, table, rpc, field) => {
    auth.from.mockReturnValue(auth);
    auth.select.mockReturnValue(auth);
    auth.eq.mockReturnValue(auth);
    auth.maybeSingle.mockResolvedValue({ data: { surveyed_on: quoteDate } });
    auth.rpc.mockResolvedValue({ data: "saved", error: null });

    expect(await run(pid, quoteId)).toMatchObject({ ok: true });
    expect(auth.from).toHaveBeenCalledWith(table);
    expect(auth.select).toHaveBeenCalledWith("surveyed_on");
    expect(auth.rpc).toHaveBeenCalledWith(rpc, { p_price: quoteId, [field]: quoteDate, p_profile: pid });

    auth.maybeSingle.mockResolvedValue({ data: null });
    auth.rpc.mockClear();
    expect(await run(pid, quoteId)).toEqual({ ok: false, error: "対象が見つかりません" });
    expect(auth.rpc).not.toHaveBeenCalled();
  });
});
