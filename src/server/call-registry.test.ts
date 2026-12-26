import { beforeEach, describe, expect, test } from "bun:test";

import {
  CallRegistry,
  viewFor,
  type ActiveCall,
  type CallOutcome,
} from "@/server/call-registry";

let ended: { call: ActiveCall; outcome: CallOutcome; duration: number | null }[];
let changes: number;
let registry: CallRegistry;

function createRegistry(ringTimeoutMs: number) {
  return new CallRegistry({
    ringTimeoutMs,
    onChange: () => changes++,
    onEnd: (call, outcome, duration) => ended.push({ call, outcome, duration }),
  });
}

function ring(caller: string, callee: string): ActiveCall {
  const result = registry.start(caller, callee);
  if (result.status !== "ringing") throw new Error(result.status);
  return result.call;
}

beforeEach(() => {
  ended = [];
  changes = 0;
  registry = createRegistry(60_000);
});

describe("answering", () => {
  test("both sides see their own view of the call", () => {
    const call = ring("a", "b");
    expect(viewFor(call, "a")).toMatchObject({ peerId: "b", phase: "outgoing" });
    expect(viewFor(call, "b")).toMatchObject({ peerId: "a", phase: "incoming" });

    registry.accept(call.id, "b");
    expect(viewFor(call, "a").phase).toBe("connected");
    expect(viewFor(call, "b").phase).toBe("connected");
    expect(changes).toBe(2);
  });

  test("only the callee can answer, and only once", () => {
    const call = ring("a", "b");
    expect(registry.accept(call.id, "a")).toBeUndefined();
    expect(registry.accept(call.id, "c")).toBeUndefined();
    expect(registry.accept(call.id, "b")).toBe(call);
    expect(registry.accept(call.id, "b")).toBeUndefined();
  });

  test("calling someone who is calling you answers their call", () => {
    const call = ring("a", "b");
    expect(registry.start("b", "a")).toEqual({ status: "connected", call });
  });
});

describe("busy", () => {
  test("a third caller gets busy and can't end the running call", () => {
    const call = ring("a", "b");
    registry.accept(call.id, "b");

    expect(registry.start("c", "a").status).toBe("peer-busy");
    expect(registry.end(call.id, "c")).toBe(false);
    expect(registry.current("a")).toBe(call);
    expect(registry.current("c")).toBeUndefined();
    expect(ended).toEqual([]);
  });

  test("the caller can't start a second call", () => {
    ring("a", "b");
    expect(registry.start("a", "c").status).toBe("self-busy");
    expect(registry.start("a", "b").status).toBe("self-busy");
  });
});

describe("ending", () => {
  test.each([
    ["b", "declined"],
    ["a", "missed"],
  ] as const)("unanswered, ended by %s: %s", (userId, outcome) => {
    const call = ring("a", "b");
    expect(registry.end(call.id, userId)).toBe(true);
    expect(ended).toEqual([{ call, outcome, duration: null }]);
  });

  test("answered: completed once, and both are free again", () => {
    const call = ring("a", "b");
    registry.accept(call.id, "b");
    call.connectedAt = Date.now() - 61_000;

    expect(registry.end(call.id, "b")).toBe(true);
    expect(registry.end(call.id, "a")).toBe(false);
    expect(ended).toEqual([{ call, outcome: "completed", duration: 61 }]);
    expect(registry.start("b", "a").status).toBe("ringing");
  });

  test("nobody answers: missed after the timeout", async () => {
    registry = createRegistry(5);
    ring("a", "b");
    await Bun.sleep(20);
    expect(ended.map((e) => e.outcome)).toEqual(["missed"]);
    expect(registry.current("b")).toBeUndefined();
  });

  test("the timeout doesn't end an answered call", async () => {
    registry = createRegistry(5);
    const call = ring("a", "b");
    registry.accept(call.id, "b");
    await Bun.sleep(20);
    expect(ended).toEqual([]);
  });
});

describe("someone goes offline", () => {
  test("ringing: ends for the caller, keeps ringing for the callee", () => {
    ring("a", "b");
    registry.userLeft("b");
    expect(ended).toEqual([]);
    registry.userLeft("a");
    expect(ended.map((e) => e.outcome)).toEqual(["missed"]);
  });

  test("answered: ends for either side", () => {
    const call = ring("a", "b");
    registry.accept(call.id, "b");
    registry.userLeft("b");
    expect(ended.map((e) => e.outcome)).toEqual(["completed"]);
  });
});
