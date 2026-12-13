import type { EventBus } from "@earendil-works/pi-coding-agent";
import { childCostRpc, publishCost } from "./cost.ts";
import { linearClient } from "./linear.ts";
import type { LinearMcp } from "./mcp.ts";
import { saveRecord, type AssociationRecord } from "./record.ts";

type Target = {
  record: AssociationRecord;
  path: string;
  ready: boolean;
};
type Work = {
  controller: AbortController;
  pending?: { timer?: ReturnType<typeof setTimeout> };
};

export function costSync(
  events: EventBus,
  mcp: LinearMcp,
  target: () => Target | undefined,
  selecting: () => boolean,
  replaceRecord: (record: AssociationRecord) => void,
  reportError: (error: unknown) => void,
  sessionCost: () => number,
) {
  let work: Work | undefined = { controller: new AbortController() };
  let generation = 0;
  let queue = Promise.resolve();
  let consent = Promise.resolve();
  let revocation = Promise.resolve();
  let pendingConsent = 0;
  let closing = false;
  const clearTimer = () => {
    const pending = work?.pending;
    if (pending) {
      clearTimeout(pending.timer);
      pending.timer = undefined;
    }
  };
  const stop = () => {
    clearTimer();
    work?.controller.abort();
    work = undefined;
  };
  const flush = (force = false, duringShutdown = false) => {
    if (closing && !duringShutdown) return queue;
    clearTimer();
    const current = target();
    if (
      !current?.ready ||
      !current.record.costTracking ||
      selecting() ||
      pendingConsent ||
      !work ||
      (!work.pending && !force)
    )
      return queue;
    const signal = work.controller.signal;
    work.pending = undefined;
    queue = queue
      .then(async () => {
        if (current.record !== target()?.record) return;
        signal.throwIfAborted();
        const cost = sessionCost() + (await childCostRpc(events, 5000, signal));
        signal.throwIfAborted();
        const read = linearClient(mcp, 10000, signal);
        const write = linearClient(mcp, 10000, signal, true);
        await publishCost(
          (operation, args) => {
            signal.throwIfAborted();
            return (operation === "save_issue" ? write : read)(operation, args);
          },
          current.path,
          current.record,
          cost,
        );
      })
      .catch((error) => {
        if (current.record === target()?.record && !signal.aborted && work)
          work.pending ??= {};
        if (!signal.aborted) reportError(error);
      });
    return queue;
  };
  const schedule = () => {
    const current = target();
    if (
      !current?.ready ||
      !current.record.costTracking ||
      pendingConsent ||
      !work
    )
      return;
    const pending = (work.pending ??= {});
    generation++;
    if (!pending.timer && !closing) {
      pending.timer = setTimeout(() => {
        clearTimer();
        void flush();
      }, 60000);
      pending.timer.unref?.();
    }
  };
  const update = async (enabled: boolean) => {
    const current = target();
    if (!current)
      throw new Error("No Linear issue linked; cost is not synchronized");
    const { sessionId } = current.record;
    pendingConsent++;
    if (!enabled) stop();
    const change = consent.then(async () => {
      await queue;
      const latest = target();
      if (
        !latest ||
        latest.record.sessionId !== sessionId ||
        latest.path !== current.path ||
        (!latest.ready && enabled)
      )
        throw new Error("No Linear issue linked; cost is not synchronized");
      if (!enabled) stop();
      const next = { ...latest.record, costTracking: enabled };
      try {
        await saveRecord(current.path, next);
      } catch (error) {
        if (!enabled) replaceRecord(next);
        throw error;
      }
      replaceRecord(next);
      if (enabled) work = { controller: new AbortController() };
    });
    consent = change.catch(() => {});
    if (!enabled) revocation = consent;
    try {
      await change;
    } finally {
      pendingConsent--;
    }
    if (enabled) schedule();
  };
  const shutdown = async () => {
    closing = true;
    clearTimer();
    let expired = false;
    let deadline: ReturnType<typeof setTimeout>;
    const timeout = new Promise<void>((resolve) => {
      deadline = setTimeout(() => {
        expired = true;
        stop();
        resolve();
      }, 15000);
    });
    const drain = async () => {
      await consent;
      if (expired || !work) return;
      const controller = work.controller;
      let started = generation;
      let pending = queue;
      for (let attempt = 0; attempt < 4; attempt++) {
        started = generation;
        pending = flush(attempt === 0, true);
        await pending;
        if (controller.signal.aborted) return;
        if (queue === pending && (!work?.pending || generation === started))
          break;
      }
      if (queue !== pending || (work?.pending && generation !== started))
        reportError(
          new Error("Cost updates remain pending after shutdown retries"),
        );
    };
    try {
      await Promise.race([drain(), timeout]);
      if (expired)
        reportError(
          new Error("Cost updates remain pending after shutdown deadline"),
        );
    } finally {
      await revocation;
      clearTimeout(deadline!);
      clearTimer();
    }
  };
  return {
    get busy() {
      return pendingConsent > 0;
    },
    get closing() {
      return closing;
    },
    get settled() {
      return queue;
    },
    async synchronize() {
      const current = target();
      await consent;
      const latest = target();
      if (
        !current ||
        !latest?.ready ||
        latest.record.sessionId !== current.record.sessionId ||
        latest.path !== current.path
      )
        throw new Error("Session changed before cost synchronization");
      if (!latest.record.costTracking)
        throw new Error(
          "Cost tracking is off; use /linear-cost on to enable it",
        );
      await flush(true);
    },
    flush,
    schedule,
    update,
    shutdown,
    async reset() {
      closing = true;
      stop();
      await consent;
      stop();
      await queue;
      closing = false;
      work = { controller: new AbortController() };
    },
  };
}
