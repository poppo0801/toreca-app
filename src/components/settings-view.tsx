"use client";

import Link from "next/link";
import { IS_SUPABASE_MODE } from "@/lib/data-source";
import { signOut } from "@/app/login/actions";
import { clearResume } from "@/lib/lottery-resume";
import { useApp } from "@/components/app-provider";
import { Button } from "@/components/ui/button";
import { AiQualitySection, AiUsageSection, CardDisplaySection, HomeLocationSection } from "@/components/household-settings";
import { Accordion, MenuGroup, MenuLink } from "@/components/settings-parts";
import { NavMenuGrid } from "@/components/nav-menu";
import { resolveNavConfig } from "@/lib/profile-settings";
import { FuelSettingsSection } from "@/components/fuel-settings";
import { ShareSetupSection } from "@/components/share-setup";

const SUPABASE = IS_SUPABASE_MODE;

/**
 * 設定: 見出しだけの一覧。小さな項目はその場で開き（アコーディオン）、大きな項目は別ページへ移る。
 * 以前の設定画面にあった項目はすべて、ここから辿れる。
 */
export function SettingsView() {
  const { data, profile, settings } = useApp();
  // 全機能の一覧（下部メニューが「固定5項目」のときは「メニュー」が無いので、ここから全機能に辿れる。「固定4項目＋メニュー」のときは折りたたみ）
  const cfg = resolveNavConfig(settings, { isAdmin: profile.isAdmin === true, supabase: SUPABASE });
  return (
    <div className="space-y-4" data-testid="settings-menu">
      <details open={cfg.mode === "five"} className="rounded-lg border bg-card px-3" data-testid="all-features">
        <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium">すべての機能</summary>
        <div className="pb-3">
          <NavMenuGrid items={cfg.menu} activeId={null} />
        </div>
      </details>
      <MenuGroup>
        <MenuLink href="/settings/users" title="ユーザー管理" testId="menu-users" />
        {SUPABASE && <MenuLink href="/settings/member-numbers" title="会員番号" testId="menu-member-numbers" />}
        {SUPABASE && <MenuLink href="/settings/conditions" title="抽選条件管理" testId="menu-conditions" />}
        <MenuLink href="/settings/display" title="メニュー・表示設定" testId="menu-display" />
      </MenuGroup>

      <MenuGroup label="データ">
        {SUPABASE ? (
          <>
            <MenuLink href="/settings/masters" title="マスター管理" testId="menu-masters" />
            <MenuLink href="/settings/reevaluation" title="データの整理（一括再評価）" testId="menu-reevaluation" />
            <MenuLink href="/settings/lottery-data" title="抽選データ管理" testId="menu-lottery-data" />
            <MenuLink href="/settings/collection" title="抽選情報の自動収集" testId="menu-collection" />
            <MenuLink href="/settings/x-link" title="Xアカウント連携" testId="menu-x-link" />
            {profile.isAdmin === true && <MenuLink href="/settings/muse" title="Muse取込（トークン・スイッチ）" testId="menu-muse" />}
            <MenuLink href="/settings/rules" title="応募ルール・スルー" testId="menu-rules" />
          </>
        ) : (
          <p className="px-3 py-3 text-sm text-muted-foreground">マスター管理・応募ルールはSupabaseモード（ログイン後）で利用できます。</p>
        )}
        <Accordion title="記録・分析" testId="acc-records">
          <div className="flex flex-wrap gap-2">
            {SUPABASE && (
              <Button asChild variant="outline">
                <Link href="/battles" prefetch={false}>対戦記録</Link>
              </Button>
            )}
            <Button asChild variant="outline">
              <Link href="/records" prefetch={false}>応募実績・当選率</Link>
            </Button>
          </div>
        </Accordion>
      </MenuGroup>

      <MenuGroup label="位置・通知・AI">
        {SUPABASE ? (
          <>
            <Accordion title="自宅・位置情報" testId="acc-location">
              <div className="space-y-5">
                <HomeLocationSection />
                <CardDisplaySection />
              </div>
            </Accordion>
            <Accordion title="ガソリン代" testId="acc-fuel">
              <FuelSettingsSection />
            </Accordion>
            <MenuLink href="/settings/notifications" title="通知設定" testId="menu-notifications" />
            <Accordion title="iPhoneの共有から登録" testId="acc-share">
              <ShareSetupSection />
            </Accordion>
            <Accordion title="AI利用状況・フィードバック" testId="acc-ai">
              <div className="space-y-5">
                <AiUsageSection />
                <AiQualitySection />
              </div>
            </Accordion>
          </>
        ) : (
          <p className="px-3 py-3 text-sm text-muted-foreground">位置情報・通知・AIの設定はSupabaseモードで利用できます。</p>
        )}
      </MenuGroup>

      <MenuGroup label="その他">
        <Accordion title="データ管理・バックアップ" testId="acc-data">
          <div className="space-y-3 text-sm">
            <p className="text-xs text-muted-foreground">
              {SUPABASE
                ? "バックアップはサーバー側のコマンド（npm run backup）で取得します。マスターのExcel出力は「マスター管理」から行えます。"
                : "ローカルモック（架空データ・リロードで初期化）です。"}
            </p>
            <h3 className="text-[13px] font-medium">{SUPABASE ? "操作履歴（直近50件・全員共通）" : "抽選の操作履歴（デモ・このセッションのみ）"}</h3>
            {data.audit.length === 0 ? (
              <p className="text-xs text-muted-foreground">まだ操作はありません。★や応募を操作すると記録されます。</p>
            ) : (
              <ul className="space-y-1 text-xs" data-testid="audit-list">
                {data.audit.slice(0, 20).map((e) => (
                  <li key={e.id}>
                    {new Date(e.at).toLocaleTimeString("ja-JP", { timeZone: "Asia/Tokyo" })} ・ プロフィール
                    {data.profiles.find((p) => p.id === e.actorProfileId)?.label} ・ {e.entityType} / {e.action}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Accordion>
        <Accordion title="アプリについて・ログアウト" testId="acc-about">
          <div className="space-y-2 text-sm">
            <p>{SUPABASE ? "Supabase（ログイン・プロフィール・マスター・抽選は実データ）。" : "ローカルモック（架空データ・リロードで初期化）。"}</p>
            <p className="text-xs text-muted-foreground">現在の操作プロフィール: {profile.label}</p>
            <p className="text-xs text-muted-foreground">ヘッダー右上のアイコンでも切り替えられます（この端末のみ・本人認証ではありません）。</p>
            {SUPABASE && (
              <form action={signOut} onSubmit={() => clearResume()}>
                <Button type="submit" variant="outline">
                  ログアウト
                </Button>
              </form>
            )}
          </div>
        </Accordion>
      </MenuGroup>
    </div>
  );
}
