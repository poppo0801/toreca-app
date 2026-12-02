import type {
  AppData,
  Application,
  AuditEntry,
  EventState,
  FulfillmentStatus,
  Purchase,
  ResultStatus,
  SkipRule,
} from "@/types/domain";

/**
 * 状態変更の純関数群。モックRepositoryとテストで共用し、Supabase版では同じ規則をサーバー側で実装する。
 * すべての変更は操作履歴(audit)に「実行プロフィール・日時・変更前後」を残す。
 */

let seq = 0;
const newId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${(seq++).toString(36)}`;

function withAudit(
  data: AppData,
  entry: Omit<AuditEntry, "id">,
): AppData["audit"] {
  return [{ id: newId("audit"), ...entry }, ...data.audit];
}

/** ★切替。OFFにしても応募・当落・購入履歴は消さない。 */
export function setManaged(
  data: AppData,
  actorProfileId: string,
  lotteryId: string,
  isManaged: boolean,
  at: Date,
): AppData {
  const before = data.management.find((m) => m.lotteryId === lotteryId);
  if ((before?.isManaged ?? false) === isManaged) return data; // 冪等
  const next = before
    ? data.management.map((m) =>
        m.lotteryId === lotteryId
          ? { ...m, isManaged, managedSource: "manual" as const, managedAt: at.toISOString() }
          : m,
      )
    : [
        ...data.management,
        { lotteryId, isManaged, managedSource: "manual" as const, managedAt: at.toISOString() },
      ];
  return {
    ...data,
    management: next,
    // ★ON時はNEW表示を確認済みにする
    lotteries: isManaged
      ? data.lotteries.map((l) => (l.id === lotteryId ? { ...l, isNew: false } : l))
      : data.lotteries,
    audit: withAudit(data, {
      actorProfileId,
      at: at.toISOString(),
      entityType: "lottery_management",
      entityId: lotteryId,
      action: isManaged ? "managed_on" : "managed_off",
      before: { isManaged: before?.isManaged ?? false },
      after: { isManaged },
    }),
  };
}

/** 応募済み・当選にした抽選は要チェックにする（Stage 5Y）。既に★なら何もしない。取消・落選・購入済みでも自動では外さない */
function ensureManaged(data: AppData, actorProfileId: string, lotteryId: string, at: Date): AppData {
  return data.management.find((m) => m.lotteryId === lotteryId)?.isManaged ? data : setManaged(data, actorProfileId, lotteryId, true, at);
}

/** 応募の記録／取消。抽選×アカウントで一意。取消しても行は残し state を変える。 */
function setAppliedCore(
  data: AppData,
  actorProfileId: string,
  lotteryId: string,
  accountId: string,
  applied: boolean,
  at: Date,
  opts: { backfill?: boolean; appliedAt?: string | null; itemIds?: string[] } = {},
): AppData {
  const existing = data.applications.find(
    (a) => a.lotteryId === lotteryId && a.accountId === accountId,
  );
  const state: Application["state"] = applied ? "applied" : "cancelled";
  if (existing?.state === state) return data;
  if (!existing && !applied) return data;
  const nowIso = at.toISOString();
  const applications = existing
    ? data.applications.map((a) => (a.id === existing.id ? { ...a, state, ...(applied && opts.itemIds ? { appliedItemIds: opts.itemIds } : {}) } : a))
    : [
        ...data.applications,
        {
          id: newId("app"),
          lotteryId,
          accountId,
          // 後から記録する応募は、実際の応募日時が不明なら null（現在日時を実際の応募日時にしない）
          appliedAt: opts.backfill ? (opts.appliedAt ? new Date(`${opts.appliedAt}:00+09:00`).toISOString() : null) : nowIso,
          state,
          result: "pending" as const,
          itemResults: {},
          selectedItemId: null,
          appliedItemIds: opts.itemIds ?? null,
          resultConfirmedAt: null,
          fulfillment: "none" as const,
          createdAt: nowIso,
        },
      ];
  return {
    ...data,
    applications,
    audit: withAudit(data, {
      actorProfileId,
      at: nowIso,
      entityType: "application",
      entityId: `${lotteryId}:${accountId}`,
      action: applied ? "apply" : "cancel_apply",
      before: { state: existing?.state ?? null },
      after: { state },
    }),
  };
}

function setResultCore(
  data: AppData,
  actorProfileId: string,
  applicationId: string,
  result: ResultStatus,
  at: Date,
): AppData {
  const app = data.applications.find((a) => a.id === applicationId);
  if (!app || app.result === result) return data;
  return {
    ...data,
    applications: data.applications.map((a) =>
      a.id === applicationId
        ? { ...a, result, resultConfirmedAt: result === "pending" ? null : at.toISOString() }
        : a,
    ),
    audit: withAudit(data, {
      actorProfileId,
      at: at.toISOString(),
      entityType: "application_result",
      entityId: applicationId,
      action: "set_result",
      before: { result: app.result },
      after: { result },
    }),
  };
}


/** 応募した商品の変更（モック用）。全商品を外すと応募を取り消す */
export function setAppliedItems(data: AppData, actorProfileId: string, applicationId: string, itemIds: string[], at: Date): AppData {
  const app = data.applications.find((a) => a.id === applicationId);
  if (!app || app.state !== "applied") return data;
  const state: Application["state"] = itemIds.length === 0 ? "cancelled" : "applied";
  return {
    ...data,
    applications: data.applications.map((a) => (a.id === applicationId ? { ...a, state, appliedItemIds: itemIds } : a)),
    audit: withAudit(data, { actorProfileId, at: at.toISOString(), entityType: "application", entityId: applicationId, action: itemIds.length === 0 ? "cancel_apply" : "set_applied_items", before: { items: app.appliedItemIds ?? null }, after: { items: itemIds } }),
  };
}

export function setApplied(data: AppData, actorProfileId: string, lotteryId: string, accountId: string, applied: boolean, at: Date, opts: { backfill?: boolean; appliedAt?: string | null; itemIds?: string[] } = {}): AppData {
  const out = setAppliedCore(data, actorProfileId, lotteryId, accountId, applied, at, opts);
  return applied && out !== data ? ensureManaged(out, actorProfileId, lotteryId, at) : out;
}

export function setResult(data: AppData, actorProfileId: string, applicationId: string, result: ResultStatus, at: Date): AppData {
  const out = setResultCore(data, actorProfileId, applicationId, result, at);
  const lotteryId = data.applications.find((a) => a.id === applicationId)?.lotteryId;
  return result === "won" && out !== data && lotteryId ? ensureManaged(out, actorProfileId, lotteryId, at) : out;
}

/**
 * 購入手続き／購入済みの更新。購入済みは purchases を applicationId で一意に作成し、
 * 何度押しても明細が二重生成されない。
 */
export function setFulfillment(
  data: AppData,
  actorProfileId: string,
  applicationId: string,
  fulfillment: FulfillmentStatus,
  at: Date,
  quantities?: Record<string, number>,
  /** 受取日（YYYY-MM-DD）。指定があれば購入記録の日付にする（日本時間の正午） */
  receivedOn?: string,
): AppData {
  const app = data.applications.find((a) => a.id === applicationId);
  if (!app || app.result !== "won" || app.fulfillment === fulfillment || app.fulfillment === "declined" || fulfillment === "declined") return data;
  const day = receivedOn && /^\d{4}-\d{2}-\d{2}$/.test(receivedOn) ? new Date(`${receivedOn}T12:00:00+09:00`) : at;
  const hasPurchase = data.purchases.some((p) => p.applicationId === applicationId);
  return {
    ...data,
    applications: data.applications.map((a) => (a.id === applicationId ? { ...a, fulfillment } : a)),
    purchases:
      fulfillment === "purchased" && !hasPurchase
        ? [...data.purchases, purchaseFromLottery(data, app, day, quantities)]
        : data.purchases,
    audit: withAudit(data, {
      actorProfileId,
      at: at.toISOString(),
      entityType: "award_fulfillment",
      entityId: applicationId,
      action: "set_fulfillment",
      before: { fulfillment: app.fulfillment },
      after: { fulfillment },
    }),
  };
}

/** 当選の辞退（モック用・2026-12）。未受取の当選だけ。購入記録は作らない */
export function declineAward(data: AppData, actorProfileId: string, applicationId: string, at: Date): AppData {
  const app = data.applications.find((a) => a.id === applicationId);
  if (!app || app.result !== "won" || app.fulfillment === "purchased" || app.fulfillment === "declined") return data;
  return {
    ...data,
    applications: data.applications.map((a) => (a.id === applicationId ? { ...a, fulfillment: "declined" } : a)),
    audit: withAudit(data, { actorProfileId, at: at.toISOString(), entityType: "award_fulfillment", entityId: applicationId, action: "decline_award", before: { fulfillment: app.fulfillment }, after: { fulfillment: "declined" } }),
  };
}

/** 辞退の取り消し（モック用）。辞退の前の状態は監査記録から戻す（無ければ未手続き） */
export function undoDeclineAward(data: AppData, actorProfileId: string, applicationId: string, at: Date): AppData {
  const app = data.applications.find((a) => a.id === applicationId);
  if (!app || app.fulfillment !== "declined") return data;
  const last = [...data.audit].reverse().find((e) => e.entityId === applicationId && e.action === "decline_award");
  const prev = (last?.before as { fulfillment?: FulfillmentStatus } | undefined)?.fulfillment === "procedure_done" ? "procedure_done" : "none";
  return {
    ...data,
    applications: data.applications.map((a) => (a.id === applicationId ? { ...a, fulfillment: prev } : a)),
    audit: withAudit(data, { actorProfileId, at: at.toISOString(), entityType: "award_fulfillment", entityId: applicationId, action: "undo_decline_award", before: { fulfillment: "declined" }, after: { fulfillment: prev } }),
  };
}

/** 直前に記録した購入手続き／受取の取り消し。受取済みで自動作成された購入記録も戻す（Undo用） */
export function revertFulfillment(data: AppData, actorProfileId: string, applicationId: string, to: "none" | "procedure_done", at: Date): AppData {
  const app = data.applications.find((a) => a.id === applicationId);
  if (!app || app.result !== "won" || app.fulfillment === to) return data;
  return {
    ...data,
    applications: data.applications.map((a) => (a.id === applicationId ? { ...a, fulfillment: to } : a)),
    purchases: app.fulfillment === "purchased" ? data.purchases.filter((p) => !(p.applicationId === applicationId && p.source === "lottery")) : data.purchases,
    audit: withAudit(data, {
      actorProfileId,
      at: at.toISOString(),
      entityType: "award_fulfillment",
      entityId: applicationId,
      action: "revert_fulfillment",
      before: { fulfillment: app.fulfillment },
      after: { fulfillment: to },
    }),
  };
}

/** 「今回だけ」スルー。実行プロフィールにのみ作用し、他プロフィールへ伝播しない。 */
export function setLotterySkip(
  data: AppData,
  profileId: string,
  lotteryId: string,
  skip: boolean,
  at: Date,
): AppData {
  const existing = data.skipRules.find(
    (r) => r.profileId === profileId && r.scope === "lottery" && r.scopeId === lotteryId,
  );
  if (skip === !!existing) return data;
  const skipRules: SkipRule[] = skip
    ? [
        ...data.skipRules,
        { id: newId("skip"), profileId, scope: "lottery", scopeId: lotteryId, exceptionLotteryIds: [] },
      ]
    : data.skipRules.filter((r) => r.id !== existing?.id);
  return {
    ...data,
    skipRules,
    audit: withAudit(data, {
      actorProfileId: profileId,
      at: at.toISOString(),
      entityType: "skip_rule",
      entityId: lotteryId,
      action: skip ? "skip_on" : "skip_off",
      before: { skipped: !skip },
      after: { skipped: skip },
    }),
  };
}

/** 当選した抽選の商品明細から購入記録を作る（金額は不明=null） */
function purchaseFromLottery(data: AppData, app: Application, at: Date, quantities?: Record<string, number>): Purchase {
  const lottery = data.lotteries.find((l) => l.id === app.lotteryId);
  return {
    id: newId("pur"),
    applicationId: app.id,
    storeId: lottery?.storeId ?? null,
    purchasedOn: { precision: "date_time", at: at.toISOString() },
    channel: lottery?.receiveMethod === "shipping" ? "shipping" : "store",
    source: "lottery",
    // 実際に購入した数量（指定が無ければ抽選の数量）。0 の商品は明細を作らない（2026-12）
    items: (lottery?.items ?? []).map((i) => ({ productId: i.productId, quantity: i.id && quantities?.[i.id] !== undefined ? Math.min(quantities[i.id], i.quantity) : i.quantity, unit: i.unit, amountPaid: null, lotteryItemId: i.id ?? null })).filter((i) => i.quantity > 0),
    note: "",
  };
}

/** 抽選全体の状態（中止・発表延期など）。個別の当落とは別。 */
export function setEventState(
  data: AppData,
  actorProfileId: string,
  lotteryId: string,
  state: EventState,
  at: Date,
): AppData {
  const lot = data.lotteries.find((l) => l.id === lotteryId);
  if (!lot || lot.eventState === state) return data;
  return {
    ...data,
    lotteries: data.lotteries.map((l) => (l.id === lotteryId ? { ...l, eventState: state } : l)),
    audit: withAudit(data, {
      actorProfileId,
      at: at.toISOString(),
      entityType: "lottery",
      entityId: lotteryId,
      action: "set_event_state",
      before: { eventState: lot.eventState },
      after: { eventState: state },
    }),
  };
}
