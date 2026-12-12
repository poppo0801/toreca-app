"use server";

import { loadUserReviewCandidates } from "@/lib/server/collector/user-review-candidates";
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
    const rows = await loadUserReviewCandidates(db, new Date(), proposalPreviewEnabled() || proposalShadowViewEnabled());
    return rows.length;
  } catch {
    return 0;
  }
}
