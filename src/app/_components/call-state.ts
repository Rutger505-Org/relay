import type { CallView } from "@/server/call-registry";

/** What this tab shows. The server owns the call itself; see `calls.ts`. */
export type CallState = {
  /** Friend being called while the server hasn't confirmed the call yet. */
  dialing: string | null;
  call: CallView | null;
  /** The call this tab carries the audio for; other tabs only show it. */
  joinedId: string | null;
  notice: string | null;
};

export type CallAction =
  | { type: "dial"; peerId: string }
  | { type: "joining"; callId: string }
  | { type: "joined"; call: CallView }
  | { type: "failed"; notice: string }
  | { type: "reset" }
  | { type: "update"; call: CallView }
  | { type: "sync"; call: CallView | null }
  | { type: "ended"; callId: string };

export const idleCall: CallState = {
  dialing: null,
  call: null,
  joinedId: null,
  notice: null,
};

export function callReducer(state: CallState, action: CallAction): CallState {
  switch (action.type) {
    case "dial":
      return { ...idleCall, dialing: action.peerId };
    case "joining":
      return { ...state, joinedId: action.callId, notice: null };
    case "joined":
      return {
        dialing: null,
        // The update event may have overtaken this response: keep the newer one.
        call: state.call?.id === action.call.id ? state.call : action.call,
        joinedId: action.call.id,
        notice: null,
      };
    case "failed":
      return { ...idleCall, notice: action.notice };
    case "reset":
      return idleCall;
    case "update":
      // Only after a server restart can it offer another call during this one.
      if (state.joinedId && state.joinedId !== action.call.id) return state;
      return { ...state, call: action.call, notice: null };
    case "sync":
      if (action.call) {
        return callReducer(state, { type: "update", call: action.call });
      }
      // A restarted server forgot the call, but the audio is still running.
      return state.joinedId ? state : { ...state, call: null };
    case "ended":
      return state.call?.id === action.callId ? idleCall : state;
  }
}
