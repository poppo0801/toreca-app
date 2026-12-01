"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, Plus, Search } from "lucide-react";
import { useApp } from "@/components/app-provider";
import { ChainLogo } from "@/components/chain-logo";
import { ProfileAvatar } from "@/components/profile-avatar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { InfoTip } from "@/components/ui/info-tip";
import { addFreeEntry, addMemberNumber, deleteMemberNumber, updateFreeEntry, updateMemberNumber } from "@/app/(app)/settings/member-numbers/actions";
import { freeListFor, listFor, type MemberNumber } from "@/lib/member-number";
import { useBusy } from "@/lib/use-busy";
import { cn } from "@/lib/utils";

const field = "mt-1 min-h-11 w-full rounded-md border bg-input px-2 text-sm";

/** クリップボードへコピー（会員番号だけ）。古いブラウザ向けに execCommand へフォールバック */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
}

/** 1行: アイコン｜名称｜番号（タップで編集）｜コピー。系列の会員番号と自由入力で共通 */
function EntryRow({ icon, name, value, copied, onEdit, onCopy, testId }: { icon: React.ReactNode; name: string; value: string; copied: boolean; onEdit: () => void; onCopy: () => void; testId: string }) {
  return (
    <li className="flex min-h-12 items-center gap-2 px-2.5 py-1.5" data-testid={testId}>
      {icon}
      <span className="min-w-0 flex-1 truncate text-sm font-medium">{name}</span>
      <button type="button" onClick={onEdit} className="min-h-10 max-w-[45%] truncate rounded px-1 text-right font-mono text-sm tabular-nums" aria-label={`${name}を編集`} data-testid="mn-number">
        {value}
      </button>
      <button type="button" onClick={onCopy} aria-label={`${name}をコピー`} data-testid="mn-copy" className="inline-flex size-10 shrink-0 items-center justify-center rounded-md border bg-input hover:bg-muted active:bg-muted">
        {copied ? <Check className="size-4 text-success" aria-hidden="true" /> : <Copy className="size-4" aria-hidden="true" />}
      </button>
      {copied && (
        <span role="status" className="sr-only">
          コピーしました
        </span>
      )}
    </li>
  );
}

const letterIcon = (name: string) => (
  <span aria-hidden="true" className="inline-flex size-7 shrink-0 items-center justify-center rounded-[5px] border bg-muted text-[11px] font-bold text-muted-foreground">
    {name.slice(0, 1)}
  </span>
);

/**
 * 会員番号管理: 選択中のプロフィールの、系列ごとの会員番号。ロゴ｜系列名｜番号｜コピー。番号タップで編集・削除。
 * 2026-12: 系列に紐づかない「自由入力」（任意の名称＋コピーするテキスト。他サービスの会員番号・メールアドレス等）も同じ操作で登録・コピー・編集・削除できる。
 */
export function MemberNumbersView({ rows }: { rows: MemberNumber[] }) {
  const { data, profile } = useApp();
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [copied, setCopied] = useState<string | null>(null);
  const [editing, setEditing] = useState<MemberNumber | "new" | null>(null);
  const chainById = useMemo(() => new Map(data.chains.map((c) => [c.id, c])), [data.chains]);
  const chainName = (id: string) => chainById.get(id)?.name ?? "（不明な系列）";
  const list = listFor(rows, profile.id, chainName, query);
  const free = freeListFor(rows, profile.id, query);
  const mine = rows.filter((r) => r.profileId === profile.id);
  const used = new Set(mine.map((r) => r.chainId).filter(Boolean));
  const candidates = data.chains.filter((c) => !c.archived && !used.has(c.id)).sort((a, b) => a.name.localeCompare(b.name, "ja"));

  const copy = async (r: MemberNumber) => {
    if (await copyText(r.memberNo)) {
      setCopied(r.id);
      window.setTimeout(() => setCopied((c) => (c === r.id ? null : c)), 1500);
    }
  };

  return (
    <div className="space-y-3" data-testid="member-numbers">
      <div className="flex items-center gap-2">
        <ProfileAvatar profile={profile} size="sm" />
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{profile.label}の会員番号</span>
        <InfoTip text="プロフィールごとに系列の会員番号や、よくコピーするテキスト（他サービスの会員番号・メールアドレス等）を保管し、応募時にコピーできます。AI解析や自動収集には送られません。パスワードや決済情報は保存しないでください。" label="会員番号について" />
        <Button size="sm" onClick={() => setEditing("new")} data-testid="mn-add">
          <Plus className="size-4" aria-hidden="true" />
          追加
        </Button>
      </div>

      <label className="relative block">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <input type="search" aria-label="系列名・名称で検索" placeholder="系列名・名称で検索" value={query} onChange={(e) => setQuery(e.target.value)} className="min-h-10 w-full rounded-md border bg-input pl-8 pr-2 text-sm" />
      </label>

      {list.length === 0 && free.length === 0 ? (
        <p className="rounded-lg border bg-card p-4 text-center text-sm text-muted-foreground">{mine.length > 0 ? "該当する項目がありません" : "会員番号はまだ登録されていません"}</p>
      ) : (
        <>
          {list.length > 0 && (
            <ul className="divide-y rounded-lg border bg-card" data-testid="mn-list">
              {list.map((r) => {
                const chain = chainById.get(r.chainId as string);
                const name = chainName(r.chainId as string);
                return (
                  <EntryRow
                    key={r.id}
                    testId="mn-row"
                    icon={chain?.logoSrc ? <ChainLogo src={chain.logoSrc} name={name} className="!m-0 size-7" /> : letterIcon(name)}
                    name={name}
                    value={r.memberNo}
                    copied={copied === r.id}
                    onEdit={() => setEditing(r)}
                    onCopy={() => void copy(r)}
                  />
                );
              })}
            </ul>
          )}
          {free.length > 0 && (
            <section aria-label="自由入力" className="space-y-1">
              <h2 className="px-0.5 text-xs font-bold text-muted-foreground">自由入力</h2>
              <ul className="divide-y rounded-lg border bg-card" data-testid="mn-free-list">
                {free.map((r) => (
                  <EntryRow key={r.id} testId="mn-free-row" icon={letterIcon(r.label)} name={r.label} value={r.memberNo} copied={copied === r.id} onEdit={() => setEditing(r)} onCopy={() => void copy(r)} />
                ))}
              </ul>
            </section>
          )}
        </>
      )}
      {copied && (
        <p className="fixed inset-x-0 top-[max(env(safe-area-inset-top),0.75rem)] z-50 mx-auto w-fit rounded-full bg-foreground px-3 py-1 text-xs text-background shadow-lg" data-testid="mn-copied">
          ✓ コピーしました
        </p>
      )}

      {editing && (
        <EditDialog
          key={editing === "new" ? "new" : editing.id}
          target={editing}
          profileId={profile.id}
          candidates={candidates}
          chainName={chainName}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            router.refresh();
          }}
        />
      )}
    </div>
  );
}

function EditDialog({
  target,
  profileId,
  candidates,
  chainName,
  onClose,
  onSaved,
}: {
  target: MemberNumber | "new";
  profileId: string;
  candidates: { id: string; name: string }[];
  chainName: (id: string) => string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const isNew = target === "new";
  // 種類: 系列の会員番号／自由入力（系列なし）。既存の項目は種類を変えない
  const [kind, setKind] = useState<"chain" | "free">(isNew ? "chain" : target.chainId === null ? "free" : "chain");
  const [chainId, setChainId] = useState(isNew ? (candidates[0]?.id ?? "") : (target.chainId ?? ""));
  const [label, setLabel] = useState(isNew ? "" : target.label);
  const [memberNo, setMemberNo] = useState(isNew ? "" : target.memberNo);
  const [note, setNote] = useState(isNew ? "" : target.note);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, run] = useBusy();
  const free = kind === "free";

  const save = () =>
    run(async () => {
      setError(null);
      const res = free
        ? isNew
          ? await addFreeEntry({ profileId, label, value: memberNo })
          : await updateFreeEntry({ id: target.id, label, value: memberNo })
        : isNew
          ? await addMemberNumber({ profileId, chainId, memberNo, note })
          : await updateMemberNumber({ id: target.id, memberNo, note });
      if (res.ok) onSaved();
      else setError(res.error);
    });
  const remove = () =>
    run(async () => {
      if (isNew) return;
      const res = await deleteMemberNumber(target.id);
      if (res.ok) onSaved();
      else setError(res.error);
    });

  const title = isNew ? "会員番号を追加" : free ? target.label : `${chainName(target.chainId as string)}の会員番号`;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="overflow-y-auto">
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription className="sr-only">番号・テキストは文字列として保存され、先頭のゼロも保持されます</DialogDescription>
        <div className="space-y-3 text-sm">
          {isNew && (
            <div role="radiogroup" aria-label="種類" className="grid grid-cols-2 gap-1 rounded-md border p-0.5 text-xs" data-testid="mn-kind">
              {(
                [
                  ["chain", "系列の会員番号"],
                  ["free", "自由入力"],
                ] as const
              ).map(([v, t]) => (
                <button key={v} type="button" role="radio" aria-checked={kind === v} onClick={() => setKind(v)} className={cn("min-h-9 rounded", kind === v ? "bg-primary text-primary-foreground" : "text-muted-foreground")} data-testid={`mn-kind-${v}`}>
                  {t}
                </button>
              ))}
            </div>
          )}
          {isNew && !free && (
            <label className="block">
              <span className="text-[13px] font-medium">系列</span>
              <select aria-label="系列" value={chainId} onChange={(e) => setChainId(e.target.value)} className={field}>
                {candidates.length === 0 && <option value="">（登録できる系列がありません）</option>}
                {candidates.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {free && (
            <label className="block">
              <span className="text-[13px] font-medium">名称</span>
              <input aria-label="名称" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={40} placeholder="例: ○○アプリの会員番号" autoComplete="off" className={field} data-testid="mn-label" />
            </label>
          )}
          <label className="block">
            <span className="text-[13px] font-medium">{free ? "コピーするテキスト" : "会員番号"}</span>
            <input aria-label={free ? "コピーするテキスト" : "会員番号"} value={memberNo} onChange={(e) => setMemberNo(e.target.value)} maxLength={free ? 200 : 64} inputMode="text" autoComplete="off" autoCapitalize="off" spellCheck={false} className={`${field} font-mono`} data-testid="mn-value" />
          </label>
          {!free && (
            <label className="block">
              <span className="text-[13px] font-medium">補足（任意）</span>
              <input aria-label="補足" value={note} onChange={(e) => setNote(e.target.value)} maxLength={100} className={field} />
            </label>
          )}
          {error && (
            <p role="alert" className="text-xs text-danger">
              {error}
            </p>
          )}
          <div className="flex items-center gap-2 pt-1">
            {!isNew &&
              (confirmDelete ? (
                <Button variant="danger" size="sm" disabled={busy} onClick={() => void remove()} data-testid="mn-delete-confirm">
                  本当に削除
                </Button>
              ) : (
                <Button variant="outline" size="sm" disabled={busy} onClick={() => setConfirmDelete(true)} data-testid="mn-delete">
                  削除
                </Button>
              ))}
            <span className="flex-1" />
            <DialogClose asChild>
              <Button variant="outline" disabled={busy}>
                キャンセル
              </Button>
            </DialogClose>
            <Button disabled={busy || (isNew && !free && !chainId)} onClick={() => void save()} data-testid="mn-save">
              保存
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
