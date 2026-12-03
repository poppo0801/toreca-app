import { createClient } from "@supabase/supabase-js";
import { expect, test } from "@playwright/test";

/**
 * 抽選候補の画面（新方式の解析結果を正式なデータとして表示。390px）。架空データ・AIは使わない。
 *   PROPOSAL_PREVIEW=on E2E_SPEC=candidates-new-method.supabase.spec.ts npm run test:e2e:supabase
 */
const on = process.env.PROPOSAL_PREVIEW === "on";
const POST = "本文の全文はここに出さない";

test("一覧・詳細・確認登録: 1件／複数／保留／AI判定待ち（390px）", async ({ page }) => {
  test.skip(!on, "PROPOSAL_PREVIEW=on の実行だけ");
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/login");
  await page.getByLabel("メールアドレス").fill(process.env.E2E_EMAIL!);
  await page.getByLabel("パスワード").fill(process.env.E2E_PASSWORD!);
  await page.getByRole("button", { name: "ログイン" }).click();
  await expect(page).toHaveURL(/\/lotteries$/);
  const a = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false, autoRefreshToken: false } });
  const user = (await a.auth.admin.listUsers({ perPage: 200 })).data!.users.find((u) => u.email === process.env.E2E_EMAIL)!;
  const hid = (await a.from("household_members").select("household_id").eq("user_id", user.id).limit(1).single()).data!.household_id as string;
  await a.from("collection_settings").upsert({ household_id: hid, auto_register: false, worker_enabled: false }, { onConflict: "household_id" });
  const profs = (await a.from("profiles").select("id").eq("household_id", hid).eq("active", true).order("sort_order")).data!;
  await a.from("profiles").update({ is_admin: true }).eq("id", profs[0].id);
  const chain = (await a.from("chains").insert({ household_id: hid, name: "架空ホビー" }).select("id").single()).data!.id as string;
  await a.from("stores").insert({ household_id: hid, chain_id: chain, name: "駅前店", prefecture: "大阪府" });
  await a.from("products").insert({ household_id: hid, official_name: "拡張パック 架空の青い海", packs_per_box: 30 });

  let k = 0;
  const cand = async (reasons: string[]) => {
    k++;
    const url = `https://e2e-newmethod.example.invalid/${k}`;
    await a.from("collection_candidates").delete().eq("household_id", hid).eq("dedupe_key", url);
    const { data, error } = await a.from("collection_candidates").insert({ household_id: hid, dedupe_key: url, source_url: url, title: POST, status: "pending", job_state: "review", kind: "new", reasons, draft: {} as never, due_at: "2027-01-15T14:59:00Z" } as never).select("id").single();
    expect(error).toBeNull();
    return data!.id as string;
  };
  const prop = async (candidateId: string, item: number, f: Record<string, string>) => {
    const key = `${k}${item}`.padStart(24, "a");
    const fields = Object.fromEntries(Object.entries(f).map(([n, value]) => [n, { value, basis: "observed", quote: value, evidence: "p1", support: "literal_in_quote" }]));
    const { error } = await a.from("registration_proposals").insert({ household_id: hid, candidate_id: candidateId, item_no: item, item_label: f.store ?? "", proposal_key: key, version: 1, input_hash: key.slice(8), url_status: "url_from_item", source_urls: [], link_hosts: [], decision: "register", verified: true, held_reasons: [], end_reason: "sufficient", apply_unit: "one_form_one", apply_unit_basis: "observed", unknowns: [], pages: [], possibly_same: [], mode: "real", model_id: "claude-haiku-5-5", prompt_version: "10z-19", cost_jpy: 0.5, turns: 2, stop_reason: "sufficient", fields: fields as never } as never);
    expect(error).toBeNull();
  };
  const base = { product: "拡張パック 架空の青い海", apply_start: "2027-01-10", deadline: "2027-01-15 23:59", result_at: "2027-01-18", purchase_start: "2027-01-20", purchase_end: "2027-01-25", receive_method: "store", conditions: "会員登録が必要", apply_url: "https://apply.example.invalid/form" };
  const one = await cand(["商品の種類が原文に無い"]);
  await prop(one, 1, { ...base, chain: "架空ホビー", store: "架空ホビー 駅前店" });
  const many = await cand([]);
  await prop(many, 1, { ...base, chain: "架空ホビー", store: "架空ホビー 駅前店" });
  await prop(many, 2, { ...base, chain: "架空ホビー", store: "架空ホビー オンライン", sales_channel: "online", deadline: "2027-01-16 23:59" });
  await cand([]);

  await page.goto("/lotteries/candidates");
  await expect(page.getByTestId("candidate-card")).toHaveCount(3);
  await expect(page.getByText("AI判定待ち")).toHaveCount(1);
  await expect(page.getByText(POST)).toHaveCount(0); // 投稿の本文を題名にしない
  await page.screenshot({ path: "test-results/newmethod-list-390.png" });
  const w = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(w).toBeLessThanOrEqual(1);

  const open = async (text: string | RegExp) => {
    await page.getByTestId("candidate-card").filter({ hasText: text }).first().getByTestId("candidate-open").click();
    await expect(page.getByTestId("candidate-detail")).toBeVisible();
    await page.waitForTimeout(400);
  };
  const detail = page.getByTestId("candidate-detail");
  await open("商品の種類が原文に無い");
  await expect(detail.getByTestId("opportunity")).toHaveCount(1);
  await expect(detail.getByText("応募期間")).toBeVisible();
  await expect(detail.getByText(/並行稼働|プレビュー/)).toHaveCount(0);
  await page.screenshot({ path: "test-results/newmethod-detail-390.png" });
  // 旧方式の下書きが無くても、新方式の値で登録フォームが開く
  await detail.getByTestId("candidate-register").first().click();
  await detail.getByTestId("opportunity-create").click();
  await expect(page.locator('input[value="駅前店"]').or(page.getByText("拡張パック 架空の青い海")).last()).toBeVisible();
  await page.waitForTimeout(1200);
  await page.screenshot({ path: "test-results/newmethod-form-390.png" });

  await page.goto("/lotteries/candidates");
  await open(/2件の抽選|ほか|駅前店.*オンライン|オンライン/);
  await expect(detail.getByTestId("opportunity")).toHaveCount(2);
  await page.screenshot({ path: "test-results/newmethod-multi-390.png" });
  await page.goto("/lotteries/candidates");
  await open("AI判定待ち");
  await page.screenshot({ path: "test-results/newmethod-waiting-390.png" });
});
