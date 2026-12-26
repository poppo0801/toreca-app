"use server";

import { countUserReviewCandidates } from "@/lib/server/collector/user-review-candidates";
import { listMuseHeld, museReviewEnabled } from "@/lib/server/muse-intake/resolve";
import { proposalPreviewEnabled, proposalShadowViewEnabled } from "@/lib/server/proposals/flag";
import { isSupabaseMode } from "@/lib/supabase/env";
import { createClient } from "@/lib/supabase/server";

/** 抽選候補（自動収集の確認待ち）の未処理件数。利用者向け一覧と同じ基準で、AIの判断待ち・受付終了は数えない。未ログイン・取得失敗は 0 */
export async function reviewCandidateCountAction(): Promise<number> {
  if (!isSupabaseMode) return 0;
  try {
    const db = await createClient();
    const { data: auth } = await db.auth.getUser();
    if (!auth.user) return 0;
    const base = await countUserReviewCandidates(db, new Date(), proposalPreviewEnabled() || proposalShadowViewEnabled());
    // 候補画面は Muse取込の保留・仮登録も同じ一覧に出すため、同じ数え方（同じ取得関数）で加える
    if (!museReviewEnabled()) return base;
    const hh = await db.from("households").select("id").maybeSingle();
    const muse = hh.data ? await listMuseHeld(db as never, hh.data.id, 50).catch(() => []) : [];
    return base + muse.length;
  } catch {
    return 0;
  }
}
