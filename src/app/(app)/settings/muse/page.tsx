import { MuseIntakeAdmin } from "@/components/muse-intake-admin";
import { SubPageHeader } from "@/components/settings-parts";

export const metadata = { title: "Muse取込 | トレマネ" };
export const dynamic = "force-dynamic";

/** I4: Muse取込のトークン発行・失効とスイッチ切替（管理者のみ。表示・操作の認可はサーバーアクション側） */
export default function MuseSettingsPage() {
  return (
    <>
      <SubPageHeader title="Muse取込" />
      <MuseIntakeAdmin />
    </>
  );
}
