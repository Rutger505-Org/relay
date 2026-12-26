import { Room, RoomEvent, Track, type RemoteTrack } from "livekit-client";

/** LiveKit reports a participant as gone during a full reconnect as well. */
const PEER_GRACE_MS = 5_000;

/** Audio connection of one call. All media goes through the LiveKit server. */
export class VoiceRoom {
  private readonly room = new Room();
  private peerGoneTimer: ReturnType<typeof setTimeout> | undefined;
  private left = false;

  constructor(
    readonly callId: string,
    audioContainer: HTMLElement | null,
    /** Our connection or the other participant is gone for good. */
    onLost: () => void,
  ) {
    const lost = (reason: string) => {
      if (this.left) return;
      console.warn("[call] audio lost", { callId, reason });
      onLost();
    };

    this.room
      .on(RoomEvent.TrackSubscribed, (track: RemoteTrack) => {
        if (track.kind === Track.Kind.Audio) {
          audioContainer?.appendChild(track.attach());
        }
      })
      .on(RoomEvent.TrackUnsubscribed, (track: RemoteTrack) => {
        track.detach().forEach((el) => el.remove());
      })
      .on(RoomEvent.ParticipantConnected, () => {
        clearTimeout(this.peerGoneTimer);
      })
      .on(RoomEvent.ParticipantDisconnected, () => {
        clearTimeout(this.peerGoneTimer);
        this.peerGoneTimer = setTimeout(() => lost("peer left"), PEER_GRACE_MS);
      })
      .on(RoomEvent.Disconnected, (reason) => {
        lost(`disconnected (${reason ?? "unknown"})`);
      });
  }

  async join(url: string, token: string): Promise<void> {
    await this.room.connect(url, token);
    await this.room.localParticipant.setMicrophoneEnabled(true);
    console.info("[call] audio connected", { callId: this.callId });
  }

  async setMuted(muted: boolean): Promise<void> {
    await this.room.localParticipant.setMicrophoneEnabled(!muted);
  }

  leave(): void {
    this.left = true;
    clearTimeout(this.peerGoneTimer);
    void this.room.disconnect();
  }
}
