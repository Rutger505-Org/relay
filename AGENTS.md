# Relay

Friends, DMs and 1:1 voice calls. Based on Rutger505-Org/nextjs-template: same CI/K3s deploy, branch/PR rules, recipes and pitfalls, see that repo's AGENTS.md. Below what is specific to Relay. README = LiveKit setup in depth.

## Commands

```bash
bun run --silent lint          # 0 warnings allowed (CI)
bun run --silent typecheck     # tsc (CI); the build ignores type errors
bun db:generate -- --name "<name>" && bun db:migrate
bun run test                   # call state (CI)
cp .env.example .env && bun db:migrate && bun dev
```

- Tests cover only the call state. Realtime/chat: two browsers with two accounts on the dev server.

## Map

Older stack than the template: Tailwind v3 (`tailwind.config.ts`), zod 3.

- `src/server/api/root.ts` routers: `me` (`me.ts`: username, `usernameSchema`), `friends` (`friends.ts`), `messages` (`messages.ts`), `voice` (**file `call.ts`**, `callRouter`).
- `src/server/realtime.ts`: in-process pub/sub. `RealtimeEvent`, `publishToUser`/`subscribeToUser`, presence `addConnection`/`removeConnection`/`whichOnline`.
- `src/server/call-registry.ts` `CallRegistry`: call state machine (busy, ring timeout, outcome), `CallView`; tests next to it. `src/server/calls.ts`: the one instance `calls`, wired to events, logs and the call row in the DM (`logCall`).
- `src/server/friends.ts`: `assertFriends` (gates DMs and calls), `getAcceptedFriendIds` (presence, friend list), `friendshipBetween`.
- `src/server/db/schema.ts`: template auth tables + `friendship` (pending/accepted/blocked), `dmMessage` (`type` text|call, `callStatus`, `callDurationSec`, `readAt`).
- `src/server/auth.ts`: email+password (min 8) + `sendResetPassword`; no magic link.
- `src/app/api/stream/route.ts`: SSE per logged-in user, 25 s heartbeat, broadcasts presence.
- `src/app/api/health/route.ts`: readiness probe (env + database). `src/app/api/trpc/[trpc]/route.ts`: tRPC handler, logs internal errors without input.
- `src/app/page.tsx`: server-side redirect to `/sign-in`, else the app shell. `/sign-in` holds sign-in and sign-up (`/sign-up` redirects); `/forgot-password`, `/reset-password`.
- `src/app/_components/`: `app-shell.tsx` (sidebar, friends), `conversation.tsx` (chat, typing, call log), `realtime.tsx` (`RealtimeProvider`, `useRealtimeEvent`, `useRealtimeOpen`), `call.tsx` (`CallProvider`, `useCall`), `call-state.ts` (`callReducer`, tested), `call-overlay.tsx` (call UI), `voice-room.ts` (`VoiceRoom`: LiveKit audio), `ringtone.ts`, `avatar.tsx`.
- `deploy/main.tf`: template resources + LiveKit server, generated keys, media LoadBalancer.

## Data flow

- DM: `messages` mutation → insert `dmMessage` → `publishToUser` → SSE `/api/stream` → `RealtimeProvider` → `useRealtimeEvent` in `conversation.tsx` → React Query cache.
- Call: `useCall` → `api.voice.start/accept/end` → `calls` → `call` / `call-ended` event to every tab of both users → `callReducer`. The starting/accepting tab gets a LiveKit token and joins room `call_<call id>`. The end writes one call row in `dmMessage`.
- Presence: SSE connect/disconnect → `addConnection`/`removeConnection` → event to accepted friends.

## Recipes

- **State fed by events**: put it in a query; every (re)connect refetches all queries (`RealtimeProvider`). State outside a query: catch up in `useRealtimeOpen`.
- **Realtime event**: variant in `RealtimeEvent` (`src/server/realtime.ts`), sent as superjson so the client uses the same type → `publishToUser` in the mutation → `useRealtimeEvent` in the component.
- **Chat feature**: column/type in `schema.ts` + migration → `routers/messages.ts` → `conversation.tsx`; live update via a realtime event.
- **Friend/privacy rule**: `routers/friends.ts` and `src/server/friends.ts`.
- **Call behaviour**: rules, timing and outcome in `call-registry.ts` (server decides), what a tab shows in `call-state.ts`, audio in `voice-room.ts`. Both state files have tests.
- **Account/profile field**: `routers/me.ts` → `schema.ts` + migration → sign-in page and `app-shell.tsx`.
- **LiveKit version/ports/config**: `deploy/main.tf`; a config change restarts it through the config hash.

## Rules

- `username` is the only public identifier: never return emails to other users (`publicUserColumns`).
- A new procedure that reaches another user checks friendship server-side.
- Files or symbols moved/renamed: update Map/Recipes here in the same PR.

## Deploy + voice

- Production deploys only after lint and typecheck pass; previews don't wait for them.
- Prod `https://relay.rutgerpronk.com`, previews `https://pr-<N>.relay.rutgerpronk.com`, namespaces `relay-*`.
- LiveKit is self-hosted in the app's namespace; keys generated per env, no GitHub secrets. Signaling via the app ingress at `wss://<host>/rtc` (port 7880); media UDP 7882 / TCP 7881.
- Media LoadBalancer pinned to MetalLB `192.168.178.233` in **production only** (`terraform.workspace == "production"`).
- Router must forward UDP 7882 + TCP 7881 to `192.168.178.233`, else signaling works but audio doesn't.

## Pitfalls

- **Single pod only**: realtime and call state live in memory. More replicas need shared pub/sub (e.g. Redis); a deploy (`Recreate`, so a short outage) drops connections and call state; browsers reconnect and refetch, audio of a running call continues.
- **Calls failing on previews is expected**: they get a ClusterIP, no media IP.
- `LIVEKIT_*` env optional; unset → call API returns "Voice calling is not configured on this server."
- Auth POST fails with "Invalid origin" behind the ingress (TLS ends there): needs `BETTER_AUTH_URL=https://<hostname>`, set in `deploy/main.tf`.
- Deploy times out on the Deployment (`/api/health` never ready): usually a missing env var failing `src/env.ts`; check pod logs.
