import { describe, expect, test } from "bun:test";

import {
  callReducer,
  idleCall,
  type CallAction,
} from "@/app/_components/call-state";
import type { CallView } from "@/server/call-registry";

const run = (...actions: CallAction[]) => actions.reduce(callReducer, idleCall);

const outgoing: CallView = { id: "1", peerId: "b", phase: "outgoing" };
const incoming: CallView = { id: "1", peerId: "a", phase: "incoming" };
const connected: CallView = { ...outgoing, phase: "connected" };
const other: CallView = { id: "2", peerId: "c", phase: "incoming" };

describe("starting", () => {
  test("stays outgoing until the server says it is answered", () => {
    const dialed = run(
      { type: "dial", peerId: "b" },
      { type: "joined", call: outgoing },
    );
    expect(dialed).toMatchObject({ call: outgoing, joinedId: "1" });
    expect(
      callReducer(dialed, { type: "update", call: connected }).call,
    ).toEqual(connected);
  });

  test("a late response doesn't undo a newer event", () => {
    const state = run(
      { type: "dial", peerId: "b" },
      { type: "update", call: connected },
      { type: "joined", call: outgoing },
    );
    expect(state).toMatchObject({ call: connected, joinedId: "1" });
  });

  test("a failed start shows why", () => {
    const state = run(
      { type: "dial", peerId: "b" },
      { type: "failed", notice: "busy" },
    );
    expect(state).toEqual({ ...idleCall, notice: "busy" });
  });
});

describe("events", () => {
  test("only the end of the shown call clears it", () => {
    const state = run({ type: "update", call: incoming });
    expect(callReducer(state, { type: "ended", callId: "2" })).toBe(state);
    expect(callReducer(state, { type: "ended", callId: "1" })).toEqual(idleCall);
  });

  test("another tab answering doesn't make this tab join", () => {
    const state = run(
      { type: "update", call: incoming },
      { type: "update", call: { ...incoming, phase: "connected" } },
    );
    expect(state.joinedId).toBeNull();
  });

  test("another call can't replace the one this tab is in", () => {
    const state = run({ type: "joined", call: connected });
    expect(callReducer(state, { type: "update", call: other })).toBe(state);
  });
});

describe("sync after (re)connecting", () => {
  test("picks up a call that was already ringing", () => {
    expect(run({ type: "sync", call: incoming }).call).toEqual(incoming);
  });

  test("clears a call that ended meanwhile", () => {
    const state = run(
      { type: "update", call: incoming },
      { type: "sync", call: null },
    );
    expect(state.call).toBeNull();
  });

  test("keeps a call with running audio when the server restarted", () => {
    const state = run(
      { type: "joined", call: connected },
      { type: "sync", call: null },
    );
    expect(state.call).toEqual(connected);
  });
});
