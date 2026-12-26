"use client";

import { Avatar } from "@/app/_components/avatar";
import { Button } from "@/components/ui/button";
import type { CallView } from "@/server/call-registry";
import { Mic, MicOff, Phone, PhoneOff } from "lucide-react";
import type { ReactNode } from "react";

const DANGER = "flex-1 bg-rose-600 hover:bg-rose-500";

function OverlayCard({ children }: { children: ReactNode }) {
  return (
    <div className="fixed bottom-4 right-4 z-50 w-80 rounded-2xl border border-black/30 bg-[#2b2d31] p-5 text-[#dbdee1] shadow-2xl">
      {children}
    </div>
  );
}

export function CallNotice({
  notice,
  onDismiss,
}: {
  notice: string;
  onDismiss: () => void;
}) {
  return (
    <OverlayCard>
      <p role="alert" className="text-center text-sm text-zinc-300">
        {notice}
      </p>
      <Button variant="secondary" className="mt-4 w-full" onClick={onDismiss}>
        Close
      </Button>
    </OverlayCard>
  );
}

/** Incoming / outgoing / in-call card in the corner of the screen. */
export function CallOverlay({
  phase,
  handle,
  elsewhere,
  muted,
  onAccept,
  onEnd,
  onToggleMute,
}: {
  phase: CallView["phase"];
  handle: string;
  /** The audio of this call runs in another tab. */
  elsewhere: boolean;
  muted: boolean;
  onAccept: () => void;
  onEnd: () => void;
  onToggleMute: () => void;
}) {
  const label = {
    incoming: "Incoming call…",
    outgoing: "Calling…",
    connected: "Voice connected",
  }[phase];

  return (
    <OverlayCard>
      <div className="flex flex-col items-center text-center">
        <Avatar handle={handle} size="lg" />
        <p className="mt-3 text-lg font-bold text-white">@{handle}</p>
        <p className="text-sm text-zinc-400">
          {elsewhere ? "In a call in another tab" : label}
        </p>

        {phase === "outgoing" && (
          <span className="mt-2 flex gap-1">
            <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-indigo-400 [animation-delay:-0.3s]" />
            <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-indigo-400 [animation-delay:-0.15s]" />
            <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-indigo-400" />
          </span>
        )}
      </div>

      <div className="mt-5 flex gap-2">
        {phase === "incoming" && (
          <Button
            className="flex-1 bg-emerald-600 hover:bg-emerald-500"
            onClick={onAccept}
          >
            <Phone size={16} /> Accept
          </Button>
        )}
        {phase === "connected" && !elsewhere && (
          <Button variant="secondary" className="flex-1" onClick={onToggleMute}>
            {muted ? <MicOff size={16} /> : <Mic size={16} />}
            {muted ? "Unmute" : "Mute"}
          </Button>
        )}
        <Button className={DANGER} onClick={onEnd}>
          <PhoneOff size={16} />{" "}
          {phase === "incoming"
            ? "Decline"
            : phase === "outgoing"
              ? "Cancel"
              : "Hang up"}
        </Button>
      </div>
    </OverlayCard>
  );
}
