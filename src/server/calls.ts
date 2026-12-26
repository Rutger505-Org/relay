import {
  CallRegistry,
  viewFor,
  type ActiveCall,
  type CallOutcome,
} from "@/server/call-registry";
import { db } from "@/server/db";
import { dmMessage } from "@/server/db/schema";
import { publishToUser, whichOnline } from "@/server/realtime";

const RING_TIMEOUT_MS = 45_000;
/** Longer than an EventSource needs to reconnect after a network blip. */
const OFFLINE_GRACE_MS = 15_000;

const globalForCalls = globalThis as unknown as { relayCalls?: CallRegistry };

/** In-flight calls, in memory: single pod only, like `realtime.ts`. */
export const calls = (globalForCalls.relayCalls ??= new CallRegistry({
  ringTimeoutMs: RING_TIMEOUT_MS,
  onChange: (call) => {
    console.info(`[call] ${call.connectedAt ? "answered" : "ringing"}`, call);
    for (const userId of [call.callerId, call.calleeId]) {
      publishToUser(userId, { type: "call", call: viewFor(call, userId) });
    }
  },
  onEnd: (call, outcome, durationSec) => {
    console.info(`[call] ended: ${outcome}`, { ...call, durationSec });
    for (const userId of [call.callerId, call.calleeId]) {
      publishToUser(userId, { type: "call-ended", callId: call.id });
    }
    void logCall(call, outcome, durationSec);
  },
}));

/**
 * Persist a call-log entry in the DM thread (sender = caller) and push it to
 * both parties. Only a missed call stays unread, so the callee gets a badge.
 */
export async function logCall(
  call: Pick<ActiveCall, "callerId" | "calleeId">,
  outcome: CallOutcome,
  durationSec: number | null,
): Promise<void> {
  try {
    const [created] = await db
      .insert(dmMessage)
      .values({
        senderId: call.callerId,
        recipientId: call.calleeId,
        body: "Call",
        type: "call",
        callStatus: outcome,
        callDurationSec: durationSec,
        readAt: outcome === "missed" ? null : new Date(),
      })
      .returning();

    if (!created) return;
    publishToUser(call.callerId, { type: "dm", message: created });
    publishToUser(call.calleeId, { type: "dm", message: created });
  } catch (error) {
    console.error("[call] writing the call log failed", { ...call, error });
  }
}

/** End the user's call unless they reconnect shortly (reload, network blip). */
export function endCallIfStillOffline(userId: string): void {
  if (!calls.current(userId)) return;
  console.debug("[call] participant went offline", { userId });
  setTimeout(() => {
    if (!whichOnline([userId]).length) calls.userLeft(userId);
  }, OFFLINE_GRACE_MS);
}
