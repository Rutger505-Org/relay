import { TRPCError } from "@trpc/server";
import { and, eq, or } from "drizzle-orm";

import type { db as database } from "@/server/db";
import { friendship } from "@/server/db/schema";

/** Matches the friendship row between two users, whoever sent the request. */
export function friendshipBetween(a: string, b: string) {
  return or(
    and(eq(friendship.requesterId, a), eq(friendship.addresseeId, b)),
    and(eq(friendship.requesterId, b), eq(friendship.addresseeId, a)),
  );
}

/** Throw unless `me` and `other` are accepted friends. */
export async function assertFriends(
  conn: typeof database,
  me: string,
  other: string,
): Promise<void> {
  const [row] = await conn
    .select({ id: friendship.id })
    .from(friendship)
    .where(and(eq(friendship.status, "accepted"), friendshipBetween(me, other)))
    .limit(1);

  if (!row) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "You can only message or call friends.",
    });
  }
}

/** IDs of every user who is an accepted friend of `userId`. */
export async function getAcceptedFriendIds(
  conn: typeof database,
  userId: string,
): Promise<string[]> {
  const rows = await conn
    .select({
      requesterId: friendship.requesterId,
      addresseeId: friendship.addresseeId,
    })
    .from(friendship)
    .where(
      and(
        eq(friendship.status, "accepted"),
        or(
          eq(friendship.requesterId, userId),
          eq(friendship.addresseeId, userId),
        ),
      ),
    );

  return rows.map((r) =>
    r.requesterId === userId ? r.addresseeId : r.requesterId,
  );
}
