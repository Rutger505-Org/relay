"use client";

import { CallNotice, CallOverlay } from "@/app/_components/call-overlay";
import { callReducer, idleCall } from "@/app/_components/call-state";
import {
  useRealtimeEvent,
  useRealtimeOpen,
} from "@/app/_components/realtime";
import {
  Ringtone,
  ensureNotificationPermission,
  showIncomingCallNotification,
} from "@/app/_components/ringtone";
import { VoiceRoom } from "@/app/_components/voice-room";
import { api, type RouterOutputs } from "@/trpc/react";
import { TRPCClientError } from "@trpc/client";
import {
  createContext,
  useContext,
  useEffect,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from "react";

const CallContext = createContext<{
  startCall: (peerId: string) => void;
  busy: boolean;
} | null>(null);

export function useCall() {
  const ctx = useContext(CallContext);
  if (!ctx) throw new Error("useCall must be used within CallProvider");
  return ctx;
}

function noticeFor(error: unknown): string {
  return error instanceof TRPCClientError
    ? error.message
    : "Could not connect the audio. Check your microphone and try again.";
}

/**
 * 1:1 voice calls. The server decides which call the user is in and pushes
 * that to every tab; the tab that started or accepted it carries the audio.
 */
export function CallProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(callReducer, idleCall);
  const [muted, setMuted] = useState(false);
  const voiceRef = useRef<VoiceRoom | null>(null);
  const audioContainerRef = useRef<HTMLDivElement>(null);
  /** Identifies the latest start/accept, so a cancelled one can't join. */
  const attemptRef = useRef<symbol | null>(null);
  const lastEndedRef = useRef<string | null>(null);
  const callEventsRef = useRef(0);

  const utils = api.useUtils();
  const friends = api.friends.list.useQuery();
  const handleFor = (id: string) =>
    friends.data?.find((f) => f.id === id)?.username ?? "friend";

  const start = api.voice.start.useMutation();
  const accept = api.voice.accept.useMutation();
  const end = api.voice.end.useMutation();

  const leaveVoice = () => {
    attemptRef.current = null;
    voiceRef.current?.leave();
    voiceRef.current = null;
    setMuted(false);
  };

  const endCall = (callId: string) => {
    end.mutate({ callId });
    leaveVoice();
    dispatch({ type: "ended", callId });
  };

  /** Run a start/accept request and join the audio of the call it returns. */
  const joinCall = async (
    request: () => Promise<RouterOutputs["voice"]["start"]>,
  ) => {
    const attempt = Symbol("call attempt");
    attemptRef.current = attempt;
    let callId: string | undefined;
    try {
      const { call, url, token } = await request();
      callId = call.id;
      if (attemptRef.current !== attempt) {
        end.mutate({ callId });
        return;
      }
      if (lastEndedRef.current === callId) {
        leaveVoice();
        dispatch({ type: "reset" });
        return;
      }
      dispatch({ type: "joined", call });
      const voice = new VoiceRoom(callId, audioContainerRef.current, () =>
        endCall(call.id),
      );
      voiceRef.current = voice;
      await voice.join(url, token);
    } catch (error) {
      // Ended while connecting: that already cleaned up.
      if (attemptRef.current !== attempt) return;
      console.warn("[call] could not join", { callId, error });
      if (callId) end.mutate({ callId });
      leaveVoice();
      dispatch({ type: "failed", notice: noticeFor(error) });
    }
  };

  const startCall = (peerId: string) => {
    if (state.dialing || state.call) return;
    dispatch({ type: "dial", peerId });
    void joinCall(() => start.mutateAsync({ toUserId: peerId }));
  };

  const acceptCall = () => {
    const call = state.call;
    if (call?.phase !== "incoming" || state.joinedId) return;
    dispatch({ type: "joining", callId: call.id });
    void joinCall(() => accept.mutateAsync({ callId: call.id }));
  };

  const hangUp = () => {
    if (state.call) {
      endCall(state.call.id);
    } else {
      // Still dialing: `joinCall` ends the call once the server returns it.
      leaveVoice();
      dispatch({ type: "reset" });
    }
  };

  const toggleMute = () => {
    const next = !muted;
    void voiceRef.current?.setMuted(next);
    setMuted(next);
  };

  useRealtimeEvent((event) => {
    if (event.type === "call") {
      callEventsRef.current++;
      dispatch({ type: "update", call: event.call });
    } else if (event.type === "call-ended") {
      callEventsRef.current++;
      lastEndedRef.current = event.callId;
      if (voiceRef.current?.callId === event.callId) leaveVoice();
      dispatch({ type: "ended", callId: event.callId });
    }
  });

  // Catch up on what happened before this connection was open.
  useRealtimeOpen(() => {
    const seen = callEventsRef.current;
    utils.client.voice.current
      .query()
      .then((call) => {
        // An event that arrived meanwhile is newer than this answer.
        if (seen === callEventsRef.current) dispatch({ type: "sync", call });
      })
      .catch((error: unknown) =>
        console.warn("[call] could not load the current call", error),
      );
  });

  useEffect(
    () => () => {
      attemptRef.current = null;
      voiceRef.current?.leave();
    },
    [],
  );

  // Ask for notification permission up front so we can alert on incoming calls
  // even when the tab isn't focused.
  useEffect(() => {
    ensureNotificationPermission();
  }, []);

  // Ring + desktop notification for as long as a call is incoming.
  const ringingPeerId =
    state.call?.phase === "incoming" && !state.joinedId
      ? state.call.peerId
      : null;
  useEffect(() => {
    if (!ringingPeerId) return;

    const ringtone = new Ringtone();
    ringtone.start();
    const notification = showIncomingCallNotification(handleFor(ringingPeerId));

    return () => {
      ringtone.stop();
      notification?.close();
    };
    // handleFor is derived from the friends query; intentionally excluded so a
    // background friends refetch doesn't restart the ring.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ringingPeerId]);

  const peerId = state.call?.peerId ?? state.dialing;
  const phase = state.call?.phase ?? "outgoing";

  return (
    <CallContext.Provider value={{ startCall, busy: !!peerId }}>
      {children}
      <div ref={audioContainerRef} className="hidden" />
      {peerId ? (
        <CallOverlay
          phase={phase}
          handle={handleFor(peerId)}
          elsewhere={
            phase !== "incoming" && !state.dialing && !state.joinedId
          }
          muted={muted}
          onAccept={acceptCall}
          onEnd={hangUp}
          onToggleMute={toggleMute}
        />
      ) : state.notice ? (
        <CallNotice
          notice={state.notice}
          onDismiss={() => dispatch({ type: "reset" })}
        />
      ) : null}
    </CallContext.Provider>
  );
}
