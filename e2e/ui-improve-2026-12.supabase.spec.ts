import { createClient } from "@supabase/supabase-js";
import { expect, test, type Page } from "@playwright/test";

/**
 * UI・機能改善（2026-12）の画面確認（実Supabaseのテスト世帯・架空データ・390px）。
 *   E2E_SPEC=ui-improve-2026-12.supabase.spec.ts npm run test:e2e:supabase
 *  1 状態ランク「不明」／6 価格の詳細の操作ボタン（3列×2行）／7 商品コード／8 151図鑑の入力補助／9 本日の調査結果のパック表示
 *  13 調査履歴（系列・店舗の選択・一覧・変更なしの再調査・価格の更新）／2 受取の数量／3 辞退／10・11 シングルカード／12 会員番号の自由入力／4・5 コレクションの入力
 */
const email = process.env.E2E_EMAIL!;
const password = process.env.E2E_PASSWORD!;
const admin = () => createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("メールアドレス").fill(email);
  await page.getByLabel("パスワード").fill(password);
  await page.getByRole("button", { name: "ログイン" }).click();
  await expect(page).toHaveURL(/\/lotteries$/);
}
const noOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
const jst = (d = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const shot = (page: Page, name: string) => page.screenshot({ path: `test-results/ui2612-${name}-390.png` });

test("UI・機能改善（2026-12）: 相場・調査履歴・受取の数量・辞退・シングルカード・会員番号・コレクション", async ({ page }) => {
  test.setTimeout(420_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  const a = admin();
  const { data: list } = await a.auth.admin.listUsers({ perPage: 200 });
  const user = list!.users.find((u) => u.email === email)!;
  const hid = ((await a.from("household_members").select("household_id").eq("user_id", user.id).limit(1).maybeSingle()).data!.household_id) as string;
  const pid = ((await a.from("profiles").select("id").eq("household_id", hid).order("sort_order").limit(1).maybeSingle()).data!.id) as string;
  const today = jst();

  // --- 仕込み: 相場（同じ店舗で過去と最近の調査・状態ランク「不明」・151図鑑の記録も同じ店舗）
  const pika = (await a.from("market_cards").insert({ household_id: hid, profile_id: pid, name: "ピカチュウ", set_name: "超電ブレイカー", card_number: "SV8", rarity: "SAR" } as never).select("id").single()).data!.id as string;
  const mp = (o: Record<string, unknown>) => ({ household_id: hid, profile_id: pid, card_id: pika, chain_name: "ドラゴンスター", store_name: "秋葉原店", condition: "A", price_yen: 12000, surveyed_on: today, ...o });
  await a.from("market_prices").insert([mp({ surveyed_on: "2026-11-01", price_yen: 13000 }), mp({ price_yen: 12000 }), mp({ condition: "不明", price_yen: 9000 })] as never);
  const zp = (o: Record<string, unknown>) => ({ household_id: hid, profile_id: pid, dex_no: 25, card_name: "ピカチュウ", store_name: "秋葉原店", chain_name: "ドラゴンスター", condition: "B", price_yen: 800, surveyed_on: today, ...o });
  await a.from("zukan_price_records").insert([zp({ set_name: "ポケモンカード151", card_number: "SV2a", rarity: "AR" }), zp({ set_name: "超電ブレイカー", card_number: "SV8", rarity: "SAR", price_yen: 15000, store_name: "新宿店" })] as never);

  // 1・6・7 相場調査メモ: 価格の詳細の操作ボタン（3列×2行）と、状態ランク「不明」・商品コード
  await page.goto("/market-memo");
  await page.getByTestId("market-card").filter({ hasText: "ピカチュウ" }).getByTestId("market-card-open").click();
  await expect(page.getByTestId("market-sheet")).toBeVisible();
  await page.getByTestId("price-row").first().click();
  const boxes = await page.getByTestId("price-actions").getByRole("button").evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((r) => ({ w: Math.round(r.width), h: Math.round(r.height), y: Math.round(r.top) })));
  expect(new Set(boxes.map((b) => b.w)).size).toBe(1);
  expect(boxes.every((b) => b.h >= 44)).toBe(true);
  expect(await noOverflow(page)).toBe(true);
  await page.getByTestId("price-actions").scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  await page.getByTestId("price-detail").screenshot({ path: "test-results/ui2612-price-actions-390.png" });
  await page.keyboard.press("Escape");
  await page.getByTestId("market-price-add").click();
  await expect(page.getByTestId("price-rank").getByRole("radio")).toHaveText(["S", "A", "B", "C", "D", "不明"]);
  await page.getByTestId("price-rank").getByRole("radio", { name: "不明" }).click();
  await shot(page, "price-form-rank");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  // 7 新しいカードの記録: 「番号」ではなく「商品コード」
  await page.getByTestId("market-add").click();
  await expect(page.getByTestId("price-optional")).toContainText("商品コード");
  await page.getByTestId("price-optional").scrollIntoViewIfNeeded();
  await shot(page, "product-code");
  await page.keyboard.press("Escape");

  // 9 本日の調査結果: 商品コードを角丸の枠、収録パック名は枠なしの小さな文字
  await page.goto("/market-memo/daily");
  const head = page.getByTestId("daily-group-head").filter({ hasText: "ピカチュウ" }).first();
  await expect(head.getByTestId("pack-code").first()).toBeVisible();
  await expect(head.getByTestId("pack-name").first()).toBeVisible();
  await shot(page, "daily");

  // 13 調査履歴: 系列・店舗の選択 → 一覧（最新・前回・変動） → 変更なしの再調査 → 新しい価格
  await page.goto("/market-memo");
  await page.getByTestId("market-history").click();
  await expect(page).toHaveURL(/\/market-memo\/history$/);
  await page.getByTestId("history-store-search").fill("秋葉原");
  await shot(page, "history-picker");
  await page.getByTestId("history-store").filter({ hasText: "秋葉原店" }).click();
  await expect(page.getByTestId("history-row")).toHaveCount(3); // SAR(A)・SAR(不明)・AR(B)。状態違いは別の行
  const rowA = page.getByTestId("history-row").filter({ hasText: "12,000円" });
  await expect(rowA.getByTestId("history-change")).toContainText("前回 13,000円");
  await expect(rowA.getByTestId("history-change")).toContainText("▼1,000");
  expect(await noOverflow(page)).toBe(true);
  await shot(page, "history-list");
  await rowA.click();
  await expect(page.getByTestId("history-detail")).toBeVisible();
  await page.waitForTimeout(500);
  await page.getByTestId("history-detail").screenshot({ path: "test-results/ui2612-history-detail-390.png" });
  await page.getByTestId("history-same").click();
  await expect(page.getByTestId("history-done")).toContainText("変更なし");
  await page.getByTestId("history-new-price").fill("11500");
  await page.getByTestId("history-save-price").click();
  await expect(page.getByTestId("history-done")).toContainText("11,500円");
  await expect(page.getByTestId("history-detail-price")).toHaveText("11,500円");
  await shot(page, "history-updated");
  const saved = (await a.from("market_prices").select("price_yen,condition,store_name").eq("card_id", pika).order("created_at")).data!;
  expect(saved.map((r) => r.price_yen)).toEqual([13000, 12000, 9000, 11500]); // 過去の記録は残り、新しい記録が増える
  await page.keyboard.press("Escape");
  await page.getByTestId("history-target").click();
  await page.getByTestId("history-chain-all").first().click();
  await expect(page.getByTestId("history-row")).toHaveCount(4); // 系列全体（新宿店を含む）
  await page.getByTestId("history-sort").getByRole("radio", { name: "価格" }).click();
  await shot(page, "history-chain");

  // 8 151図鑑: 既存の相場調査記録のカードが複数種類 → 候補から選ぶと商品コード・収録パック・レアリティをまとめて入力
  await page.goto("/zukan");
  await page.locator('[data-testid="zukan-item"][data-no="25"]').click();
  await page.getByTestId("price-add").click();
  await expect(page.getByTestId("known-card-chip")).toHaveCount(2);
  await page.getByTestId("known-card-chip").filter({ hasText: "SV2a" }).click();
  await expect(page.getByTestId("price-card-set")).toHaveValue("ポケモンカード151");
  await shot(page, "zukan-known");
  await page.keyboard.press("Escape");

  // --- 仕込み: 抽選（20パックの当選・1BOXの当選）と応募
  const chain = (await a.from("chains").insert({ household_id: hid, name: "E2E受取系列" }).select("id").single()).data!.id as string;
  const store = (await a.from("stores").insert({ household_id: hid, chain_id: chain, name: "E2E受取店", prefecture: "大阪府" }).select("id").single()).data!.id as string;
  const packP = (await a.from("products").insert({ household_id: hid, official_name: "E2E拡張パック", list_price_pack: 180 } as never).select("id").single()).data!.id as string;
  const boxP = (await a.from("products").insert({ household_id: hid, official_name: "E2E強化BOX", packs_per_box: 10, list_price_box: 1800 } as never).select("id").single()).data!.id as string;
  const mkLot = async (product: string, quantity: number, unit: string) => {
    const id = (await a.from("lotteries").insert({ household_id: hid, chain_id: chain, store_id: store, apply_deadline_precision: "date_only", apply_deadline_date: "2026-11-01", receive_method: "store", apply_method: "web", event_state: "open", limit_basis: "account", limit_max_count: 5, source_kind: "manual" } as never).select("id").single()).data!.id as string;
    await a.from("lottery_items").insert({ household_id: hid, lottery_id: id, product_id: product, quantity, unit } as never);
    return id;
  };
  const fam = (await a.from("family_groups").insert({ household_id: hid, label: "E2E家族" }).select("id").single()).data!.id;
  const adr = (await a.from("address_groups").insert({ household_id: hid, label: "E2E住所" }).select("id").single()).data!.id;
  const idn = (await a.from("identities").insert({ household_id: hid, display_label: "E2E名義", family_group_id: fam, address_group_id: adr }).select("id").single()).data!.id;
  const acc = (await a.from("service_accounts").insert({ household_id: hid, chain_id: chain, identity_id: idn, managed_by_profile_id: pid, account_label: "E2Eacc", membership_state: "eligible" }).select("id").single()).data!.id;
  const won = async (lot: string) => (await a.from("applications").insert({ household_id: hid, lottery_id: lot, service_account_id: acc, state: "applied", result_status: "won", result_confirmed_at: new Date().toISOString(), fulfillment_status: "none", applied_at: new Date().toISOString() } as never).select("id").single()).data!.id as string;
  const packLot = await mkLot(packP, 20, "pack");
  const boxLot = await mkLot(boxP, 1, "box");
  const packApp = await won(packLot);
  const boxApp = await won(boxLot);

  // 2 受取の数量: 20パックの当選で 10パックだけ購入
  await page.goto("/lotteries");
  await page.getByRole("tab", { name: /当選/ }).click();
  const packCard = page.getByTestId("lottery-card").filter({ hasText: "E2E拡張パック" });
  await packCard.getByTestId("record-receive").click();
  await expect(page.getByTestId("receive-qty-dialog")).toBeVisible();
  for (let i = 0; i < 10; i++) await page.getByTestId("receive-qty-minus").click();
  await expect(page.getByTestId("receive-qty-value")).toContainText("10");
  // 7 受取日（2026-12-02）: 後日の記録は実際の受取日を選ぶ → 購入記録（収支）の日付になる
  const past = new Date(Date.now() - 3 * 86_400_000 + 9 * 3_600_000).toISOString().slice(0, 10);
  await page.getByTestId("receive-date").fill(past);
  await shot(page, "receive-qty");
  await page.getByTestId("receive-qty-ok").click();
  await expect.poll(async () => ((await a.from("applications").select("fulfillment_status").eq("id", packApp).single()).data as { fulfillment_status: string }).fulfillment_status).toBe("purchased");
  const pur = (await a.from("purchases").select("id").eq("application_id", packApp).single()).data!.id;
  expect((await a.from("purchase_items").select("quantity,amount_paid").eq("purchase_id", pur)).data).toEqual([{ quantity: 10, amount_paid: 1800 }]);
  const pat = ((await a.from("purchases").select("purchased_at").eq("id", pur).single()).data as { purchased_at: string }).purchased_at;
  expect(new Date(new Date(pat).getTime() + 9 * 3_600_000).toISOString().slice(0, 10)).toBe(past);

  // 3 辞退: 抽選の詳細から辞退 → 当選タブから外れ、購入記録は作らない
  const boxCard = page.getByTestId("lottery-card").filter({ hasText: "E2E強化BOX" });
  await boxCard.getByRole("button", { name: /の詳細を開く/ }).first().click();
  await expect(page.getByTestId("decline-award")).toBeVisible();
  // 6 辞退ボタン（2026-12-02）: 他の操作と同じボタンで、左から「受取を記録」（購入を記録）→「辞退」の順
  const labels = await page.getByTestId("detail-won").first().locator("button").evaluateAll((bs) => bs.map((b) => (b.textContent ?? "").trim()));
  expect(labels.slice(-2)).toEqual(["受取を記録", "辞退"]);
  await expect(page.getByTestId("decline-award")).toHaveClass(/bg-muted/);
  await page.getByTestId("detail-won").first().screenshot({ path: "test-results/ui2612-detail-won-buttons-390.png" });
  await shot(page, "detail-won");
  await page.getByTestId("decline-award").click();
  await shot(page, "decline-confirm");
  await page.getByTestId("decline-ok").click();
  await expect(page.getByTestId("undo-decline")).toBeVisible();
  await expect(page.getByTestId("won-declined").first()).toBeVisible();
  await shot(page, "declined");
  expect((await a.from("purchases").select("id").eq("application_id", boxApp)).data).toEqual([]);
  expect(((await a.from("award_declines").select("chain_name,store_name,revoked_at").eq("application_id", boxApp)).data ?? [])).toEqual([{ chain_name: "E2E受取系列", store_name: "E2E受取店", revoked_at: null }]);
  await page.keyboard.press("Escape");
  await page.goto("/lotteries");
  await page.getByRole("tab", { name: /当選/ }).click();
  await expect(page.getByTestId("lottery-card").filter({ hasText: "E2E強化BOX" })).toHaveCount(0);

  // 10・11 シングルカード: 収支の一覧は「シングルカード N枚」、購入記録の商品別累計は「シングルカード」1行
  const sp = (await a.from("purchases").insert({ household_id: hid, category: "single_card", buyer_profile_id: pid, purchased_date: today, channel: "store", source_kind: "manual", store_label: "E2Eカード店" } as never).select("id").single()).data!.id as string;
  await a.from("purchase_items").insert([
    { household_id: hid, purchase_id: sp, product_label: "リザードン SAR", quantity: 2, unit: "piece", amount_paid: 6000 },
    { household_id: hid, purchase_id: sp, product_label: "ミュウ AR", quantity: 1, unit: "piece", amount_paid: 800 },
  ] as never);
  await page.goto("/finance");
  await expect(page.getByText("シングルカード 3枚").first()).toBeVisible();
  await shot(page, "finance");
  await page.goto("/purchases");
  await expect(page.getByTestId("total-name").filter({ hasText: /^シングルカード$/ })).toHaveCount(1);
  await shot(page, "purchases");

  // 12 会員番号の自由入力
  await page.goto("/settings/member-numbers");
  await page.getByTestId("mn-add").click();
  await page.getByTestId("mn-kind-free").click();
  await page.getByTestId("mn-label").fill("E2Eサービス");
  await page.getByTestId("mn-value").fill("e2e-user@example.invalid");
  await shot(page, "member-free-form");
  await page.getByTestId("mn-save").click();
  await expect(page.getByTestId("mn-free-row").filter({ hasText: "E2Eサービス" })).toBeVisible();
  await shot(page, "member-numbers");

  // 4・5 コレクション: 状態は S〜D、購入元は系列＋店舗の選択
  await page.goto("/collection");
  await page.getByTestId("add-card").click();
  await expect(page.getByTestId("holding-condition").locator("option")).toHaveText(["未選択", "S", "A", "B", "C", "D"]);
  await expect(page.getByTestId("chain-store-fields")).toBeVisible();
  await page.getByTestId("chain-store-fields").scrollIntoViewIfNeeded();
  await shot(page, "collection-form");
});
