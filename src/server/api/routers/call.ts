import { TRPCError } from "@trpc/server";
import { AccessToken } from "livekit-server-sdk";
import { z } from "zod";

import { env } from "@/env";
import { createTRPCRouter, protectedProcedure } from "@/server/api/trpc";
import { viewFor, type ActiveCall } from "@/server/call-registry";
import { calls, logCall } from "@/server/calls";
import { assertFriends } from "@/server/friends";

/** Ensure LiveKit is configured, returning its settings or a clear error. */
function livekitConfig() {
  const { LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET } = env;
  if (!LIVEKIT_URL || !LIVEKIT_API_KEY || !LIVEKIT_API_SECRET) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "Voice calling is not configured on this server.",
    });
  }
  return { url: LIVEKIT_URL, key: LIVEKIT_API_KEY, secret: LIVEKIT_API_SECRET };
}

/** The call plus short-lived credentials for `userId` to join its room. */
async function joinDetails(
  { url, key, secret }: ReturnType<typeof livekitConfig>,
  call: ActiveCall,
  userId: string,
) {
  const token = new AccessToken(key, secret, { identity: userId, ttl: "1h" });
  token.addGrant({
    roomJoin: true,
    room: `call_${call.id}`,
    canPublish: true,
    canSubscribe: true,
  });
  return { call: viewFor(call, userId), url, token: await token.toJwt() };
}

export const callRouter = createTRPCRouter({
  /** The call I am in or being rung for, for clients that just connected. */
  current: protectedProcedure.query(({ ctx }) => {
    const me = ctx.session.user.id;
    const call = calls.current(me);
    return call ? viewFor(call, me) : null;
  }),

  /** Start ringing a friend. */
  start: protectedProcedure
    .input(z.object({ toUserId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const me = ctx.session.user.id;
      const config = livekitConfig();
      await assertFriends(ctx.db, me, input.toUserId);

      const result = calls.start(me, input.toUserId);
      if (result.status === "self-busy") {
        throw new TRPCError({
          code: "CONFLICT",
          message: "You are already in a call.",
        });
      }
      if (result.status === "peer-busy") {
        console.info("[call] callee is busy", {
          callerId: me,
          calleeId: input.toUserId,
        });
        await logCall(
          { callerId: me, calleeId: input.toUserId },
          "missed",
          null,
        );
        throw new TRPCError({
          code: "CONFLICT",
          message: "Your friend is in another call.",
        });
      }
      return joinDetails(config, result.call, me);
    }),

  /** Answer a call that is ringing for me. */
  accept: protectedProcedure
    .input(z.object({ callId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const me = ctx.session.user.id;
      const config = livekitConfig();

      const call = calls.accept(input.callId, me);
      if (!call) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "This call is no longer ringing.",
        });
      }
      return joinDetails(config, call, me);
    }),

  /** Decline, cancel or hang up. No-op when the call is already over. */
  end: protectedProcedure
    .input(z.object({ callId: z.string().min(1) }))
    .mutation(({ ctx, input }) => {
      const me = ctx.session.user.id;
      if (!calls.end(input.callId, me)) {
        console.debug("[call] nothing to end", { ...input, userId: me });
      }
    }),
});
