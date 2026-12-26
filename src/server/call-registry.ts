export type ActiveCall = {
  id: string;
  callerId: string;
  calleeId: string;
  /** Set once the callee has answered. */
  connectedAt?: number;
};

export type CallOutcome = "completed" | "missed" | "declined";

/** A call as one of its two participants sees it. */
export type CallView = {
  id: string;
  peerId: string;
  phase: "outgoing" | "incoming" | "connected";
};

export type StartResult =
  | { status: "ringing" | "connected"; call: ActiveCall }
  | { status: "self-busy" }
  | { status: "peer-busy" };

type CallRegistryOptions = {
  ringTimeoutMs: number;
  /** The call started ringing or was answered. */
  onChange: (call: ActiveCall) => void;
  onEnd: (
    call: ActiveCall,
    outcome: CallOutcome,
    durationSec: number | null,
  ) => void;
};

export function viewFor(call: ActiveCall, userId: string): CallView {
  const isCaller = call.callerId === userId;
  return {
    id: call.id,
    peerId: isCaller ? call.calleeId : call.callerId,
    phase: call.connectedAt ? "connected" : isCaller ? "outgoing" : "incoming",
  };
}

/**
 * The single source of truth for 1:1 calls: who is in which call and how it
 * ends. A user is in at most one call. Clients only render what this decides.
 */
export class CallRegistry {
  private readonly byId = new Map<string, ActiveCall>();
  private readonly byUser = new Map<string, ActiveCall>();
  private readonly ringTimers = new Map<
    string,
    ReturnType<typeof setTimeout>
  >();

  constructor(private readonly options: CallRegistryOptions) {}

  current(userId: string): ActiveCall | undefined {
    return this.byUser.get(userId);
  }

  start(callerId: string, calleeId: string): StartResult {
    const own = this.byUser.get(callerId);
    if (own) {
      // Both called each other at the same moment: that is an answer.
      const answered =
        own.callerId === calleeId ? this.accept(own.id, callerId) : undefined;
      return answered
        ? { status: "connected", call: answered }
        : { status: "self-busy" };
    }
    if (this.byUser.has(calleeId)) return { status: "peer-busy" };

    const call: ActiveCall = { id: crypto.randomUUID(), callerId, calleeId };
    this.byId.set(call.id, call);
    this.byUser.set(callerId, call);
    this.byUser.set(calleeId, call);
    this.ringTimers.set(
      call.id,
      setTimeout(() => this.finish(call, "missed"), this.options.ringTimeoutMs),
    );
    this.options.onChange(call);
    return { status: "ringing", call };
  }

  /** Answer a ringing call. Undefined when `userId` has no such call to answer. */
  accept(callId: string, userId: string): ActiveCall | undefined {
    const call = this.byId.get(callId);
    if (call?.calleeId !== userId || call.connectedAt) return undefined;

    this.stopRinging(call);
    call.connectedAt = Date.now();
    this.options.onChange(call);
    return call;
  }

  /** Decline, cancel or hang up, depending on who does it and when. */
  end(callId: string, userId: string): boolean {
    const call = this.byId.get(callId);
    if (!call || (call.callerId !== userId && call.calleeId !== userId)) {
      return false;
    }
    if (call.connectedAt) this.finish(call, "completed");
    else this.finish(call, call.calleeId === userId ? "declined" : "missed");
    return true;
  }

  /** The user is gone. An unanswered call keeps ringing: they may come back. */
  userLeft(userId: string): void {
    const call = this.byUser.get(userId);
    if (!call || (!call.connectedAt && call.calleeId === userId)) return;
    this.end(call.id, userId);
  }

  private finish(call: ActiveCall, outcome: CallOutcome): void {
    this.stopRinging(call);
    this.byId.delete(call.id);
    this.byUser.delete(call.callerId);
    this.byUser.delete(call.calleeId);
    const durationSec = call.connectedAt
      ? Math.round((Date.now() - call.connectedAt) / 1000)
      : null;
    this.options.onEnd(call, outcome, durationSec);
  }

  private stopRinging(call: ActiveCall): void {
    clearTimeout(this.ringTimers.get(call.id));
    this.ringTimers.delete(call.id);
  }
}
