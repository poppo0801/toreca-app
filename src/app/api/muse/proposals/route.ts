import { handlePost } from "@/lib/server/muse-intake/http";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** I2: Muse取込の受付（バッチ）。認証はBearerトークン（SHA-256照合）。自動本登録はしない（I3）。 */
export async function POST(req: Request) {
  return handlePost(req);
}
