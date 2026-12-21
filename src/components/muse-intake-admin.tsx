"use client";

import { useCallback, useEffect, useState } from "react";
import { issueTokenAction, loadMuseStateAction, reissueTokenAction, revokeTokenAction, updateSettingsAction } from "@/app/(app)/settings/muse/actions";
import { useApp } from "@/components/app-provider";
import { Button } from "@/components/ui/button";
import type { MuseAdminState, SettingsView, TokenView } from "@/lib/server/muse-intake/admin";

const fmt = (iso: string | null) => (iso ? new Intl.DateTimeFormat("ja-JP", { timeZone: "Asia/Tokyo", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit", hour12: false }).format(new Date(iso)) : "—");
const field = "mt-1 min-h-10 w-full rounded-md border bg-input px-2 text-sm";
const STAGE_LABEL = { proposals_only: "提案のみ（本登録しない）", auto_register: "自動本登録" } as const;

function tokenStatus(t: TokenView, now: number): string {
  if (t.revokedAt) return "失効済み";
  if (t.expiresAt && new Date(t.expiresAt).getTime() <= now) return "期限切れ";
  return "有効";
}

/** I4: Muse取込のトークン管理とスイッチ。原文は発行・再発行の直後に1回だけ表示し、状態にだけ保持する（URL・保存・再読み込み後には残らない） */
export function MuseIntakeAdmin() {
  const { profile } = useApp();
  const [state, setState] = useState<MuseAdminState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loadedAt, setLoadedAt] = useState(0);
  const [shown, setShown] = useState<{ label: string; raw: string } | null>(null);
  const [label, setLabel] = useState("");
  const [expires, setExpires] = useState("");

  const reload = useCallback(async () => {
    const r = await loadMuseStateAction(profile.id);
    if (r.ok) {
      setState(r.state);
      setLoadedAt(Date.now());
      setError(null);
    } else setError(r.error);
  }, [profile.id]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 初回読み込み
    void reload();
  }, [reload]);

  const run = async (fn: () => Promise<{ ok: boolean; error?: string }>, done: string) => {
    setBusy(true);
    setMsg(null);
    const r = await fn();
    setBusy(false);
    setMsg(r.ok ? done : (r.error ?? "失敗しました"));
    if (r.ok) await reload();
    return r.ok;
  };

  const issue = async () => {
    setBusy(true);
    setMsg(null);
    const r = await issueTokenAction(profile.id, { label, expiresAt: expires ? new Date(expires).toISOString() : null });
    setBusy(false);
    if (!r.ok) return setMsg(r.error);
    setShown({ label, raw: r.raw });
    setLabel("");
    setExpires("");
    await reload();
  };
  const reissue = async (t: TokenView) => {
    if (!window.confirm(`「${t.label}」を再発行します。旧トークンはすぐ使えなくなります。よろしいですか？`)) return;
    setBusy(true);
    setMsg(null);
    const r = await reissueTokenAction(profile.id, t.id);
    setBusy(false);
    if (!r.ok) return setMsg(r.error);
    setShown({ label: t.label, raw: r.raw });
    await reload();
  };
  const revoke = async (t: TokenView) => {
    if (!window.confirm(`「${t.label}」を失効します。このトークンでの取込はすぐ拒否されます。よろしいですか？`)) return;
    await run(() => revokeTokenAction(profile.id, t.id), "失効しました");
  };
  const change = async (next: Pick<SettingsView, "intakeEnabled" | "autoRegisterEnabled" | "stage">, what: string) => {
    if (!window.confirm(`${what}\n\n変更を反映します。よろしいですか？`)) return;
    await run(() => updateSettingsAction(profile.id, next), "切り替えました");
  };

  if (error) return <p role="alert" className="text-sm text-danger" data-testid="muse-error">{error}</p>;
  if (!state) return <p className="text-sm text-muted-foreground">読み込み中…</p>;
  const s = state.settings;
  const now = loadedAt;

  return (
    <div className="space-y-4 text-sm" data-testid="muse-admin">
      {msg && <p role="status" className="text-xs text-muted-foreground" data-testid="muse-msg">{msg}</p>}

      <section className="space-y-2 rounded-lg border bg-card p-3" data-testid="muse-switches">
        <h2 className="font-medium">スイッチ</h2>
        {(state.envStops.intakeDisabled || state.envStops.autoRegisterDisabled) && (
          <p role="alert" className="rounded-md border border-danger p-2 text-xs" data-testid="muse-env-stop">
            サーバー側の停止スイッチが有効です{state.envStops.intakeDisabled ? "（取込）" : ""}{state.envStops.autoRegisterDisabled ? "（自動本登録）" : ""}。ここで設定をONにしても、停止スイッチを解除するまで有効になりません。
          </p>
        )}
        <div className="flex items-center justify-between gap-2">
          <span>取込（受付）<span className="ml-2 font-medium" data-testid="sw-intake">{s.intakeEnabled ? "ON" : "OFF"}</span></span>
          <Button size="sm" variant="outline" disabled={busy} data-testid="sw-intake-toggle" onClick={() => void change({ ...s, intakeEnabled: !s.intakeEnabled }, s.intakeEnabled ? "取込を停止します（受付は503になります）。" : "取込を有効にします（トークンを持つMuseの提案を受け付けます）。")}>
            {s.intakeEnabled ? "OFFにする" : "ONにする"}
          </Button>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span>自動本登録<span className="ml-2 font-medium" data-testid="sw-auto">{s.autoRegisterEnabled ? "ON" : "OFF"}</span></span>
          <Button size="sm" variant="outline" disabled={busy || (!s.autoRegisterEnabled && s.stage !== "auto_register")} data-testid="sw-auto-toggle" onClick={() => void change({ ...s, autoRegisterEnabled: !s.autoRegisterEnabled }, s.autoRegisterEnabled ? "自動本登録を停止します（受付・仮登録・保留は続きます）。" : "自動本登録を有効にします。十分と判定された案件が抽選として本登録されます。")}>
            {s.autoRegisterEnabled ? "OFFにする" : "ONにする"}
          </Button>
        </div>
        {!s.autoRegisterEnabled && s.stage !== "auto_register" && <p className="text-xs text-muted-foreground">自動本登録をONにするには、先に段階を「自動本登録」にします。</p>}
        <div className="flex items-center justify-between gap-2">
          <span>段階<span className="ml-2 font-medium" data-testid="sw-stage">{STAGE_LABEL[s.stage]}</span></span>
          <Button size="sm" variant="outline" disabled={busy} data-testid="sw-stage-toggle" onClick={() => void change(s.stage === "auto_register" ? { ...s, stage: "proposals_only", autoRegisterEnabled: false } : { ...s, stage: "auto_register" }, s.stage === "auto_register" ? "段階を「提案のみ」に戻します（自動本登録もOFFになります）。" : "段階を「自動本登録」にします（自動本登録のスイッチは別にONが必要です）。")}>
            {s.stage === "auto_register" ? "提案のみに戻す" : "自動本登録にする"}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">最終更新: {fmt(s.updatedAt)}</p>
      </section>

      <section className="space-y-2 rounded-lg border bg-card p-3" data-testid="muse-issue">
        <h2 className="font-medium">トークンの発行</h2>
        {shown && (
          <div role="alert" className="space-y-1 rounded-md border border-danger p-2" data-testid="muse-raw-box">
            <p className="text-xs">「{shown.label}」のトークンです。<strong>この画面を閉じると二度と表示できません。</strong>今すぐ安全な場所へ控えてください。</p>
            <code className="block break-all rounded bg-muted p-2 text-xs" data-testid="muse-raw">{shown.raw}</code>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={() => void navigator.clipboard?.writeText(shown.raw)}>コピー</Button>
              <Button size="sm" onClick={() => setShown(null)} data-testid="muse-raw-close">控えたので閉じる</Button>
            </div>
          </div>
        )}
        <label className="block text-xs">名前（用途）
          <input className={field} value={label} maxLength={60} onChange={(e) => setLabel(e.target.value)} data-testid="muse-label" />
        </label>
        <label className="block text-xs">有効期限（任意）
          <input type="datetime-local" className={field} value={expires} onChange={(e) => setExpires(e.target.value)} data-testid="muse-expires" />
        </label>
        <Button disabled={busy || label.trim().length === 0} onClick={() => void issue()} data-testid="muse-issue-btn">発行する</Button>
      </section>

      <section className="space-y-2" data-testid="muse-tokens">
        <h2 className="font-medium">トークン一覧</h2>
        {state.tokens.length === 0 && <p className="text-xs text-muted-foreground">発行済みのトークンはありません。</p>}
        {state.tokens.map((t) => {
          const st = tokenStatus(t, now);
          return (
            <div key={t.id} className="rounded-lg border bg-card p-3 text-xs" data-testid="muse-token-row">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium">{t.label}</span>
                <span data-testid="muse-token-status">{st}</span>
              </div>
              <p className="text-muted-foreground">作成 {fmt(t.createdAt)} ／ 期限 {t.expiresAt ? fmt(t.expiresAt) : "無期限"} ／ 最終使用 {fmt(t.lastUsedAt)}{t.revokedAt ? ` ／ 失効 ${fmt(t.revokedAt)}` : ""}</p>
              {!t.revokedAt && (
                <div className="mt-2 flex gap-2">
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => void reissue(t)} data-testid="muse-reissue">再発行</Button>
                  <Button size="sm" variant="danger" disabled={busy} onClick={() => void revoke(t)} data-testid="muse-revoke">失効</Button>
                </div>
              )}
            </div>
          );
        })}
      </section>
    </div>
  );
}
