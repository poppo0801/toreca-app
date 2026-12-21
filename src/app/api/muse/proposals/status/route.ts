import { handleStatus } from "@/lib/server/muse-intake/http";

export const dynamic = "force-dynamic";

/** I2: 受付結果の照会（batch_id）。同じ認証。読み取りは1行のみ。 */
export async function GET(req: Request) {
  return handleStatus(req);
}
