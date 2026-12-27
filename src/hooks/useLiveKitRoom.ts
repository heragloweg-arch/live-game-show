/**
 * Production LiveKit room hook.
 * Connects with server-issued token; manages mic + participants.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Room, RemoteParticipant, LocalParticipant, Track } from 'livekit-client';
import { fetchLiveKitToken, type LiveKitCredentials } from '../services/livekit/voiceApi';

const MICROPHONE_SOURCE = 'microphone' as Track.Source;

export interface VoiceParticipant {
  identity: string;
  name: string;
  isLocal: boolean;
  isSpeaking: boolean;
  isMuted: boolean;
  isHost?: boolean;
}

export type VoiceStatus =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'disconnected'
  | 'error';

export function useLiveKitRoom() {
  const roomRef = useRef<Room | null>(null);
  const connectAttemptRef = useRef(0);
  const [status, setStatus] = useState<VoiceStatus>('idle');
  const [error, setError] = useState<string | null>(null);
  const [participants, setParticipants] = useState<VoiceParticipant[]>([]);
  const [isMuted, setIsMuted] = useState(true);
  const [creds, setCreds] = useState<LiveKitCredentials | null>(null);

  const syncParticipants = useCallback((room: Room) => {
    const list: VoiceParticipant[] = [];

    const push = (p: LocalParticipant | RemoteParticipant, isLocal: boolean) => {
      const micPub = p.getTrackPublication(MICROPHONE_SOURCE);
      list.push({
        identity: p.identity,
        name: p.name || p.identity.slice(0, 8),
        isLocal,
        isSpeaking: p.isSpeaking,
        isMuted: isLocal
          ? !(p as LocalParticipant).isMicrophoneEnabled
          : micPub?.isMuted ?? true,
      });
    };

    if (room.localParticipant) push(room.localParticipant, true);
    room.remoteParticipants.forEach((p) => push(p, false));
    setParticipants(list);
  }, []);

  const connect = useCallback(
    async (roomId: string, canPublish = false) => {
      const attemptId = ++connectAttemptRef.current;
      let pendingRoom: Room | null = null;
      setError(null);
      setStatus('connecting');

      try {
        // Invalidate and close any previous connection before switching rooms.
        const previousRoom = roomRef.current;
        roomRef.current = null;
        if (previousRoom) await previousRoom.disconnect();

        const credentials = await fetchLiveKitToken(roomId, canPublish);
        if (attemptId !== connectAttemptRef.current) return;
        setCreds(credentials);

        // Load the SDK only after the player explicitly joins voice.
        const { Room: LiveKitRoom, RoomEvent, ConnectionState } = await import('livekit-client');
        if (attemptId !== connectAttemptRef.current) return;

        const room = new LiveKitRoom({
          adaptiveStream: true,
          dynacast: true,
          audioCaptureDefaults: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        pendingRoom = room;
        roomRef.current = room;

        const isCurrentAttempt = () =>
          attemptId === connectAttemptRef.current && roomRef.current === room;

        room.on(RoomEvent.ParticipantConnected, () => {
          if (isCurrentAttempt()) syncParticipants(room);
        });
        room.on(RoomEvent.ParticipantDisconnected, () => {
          if (isCurrentAttempt()) syncParticipants(room);
        });
        room.on(RoomEvent.ActiveSpeakersChanged, () => {
          if (isCurrentAttempt()) syncParticipants(room);
        });
        room.on(RoomEvent.TrackMuted, () => {
          if (isCurrentAttempt()) syncParticipants(room);
        });
        room.on(RoomEvent.TrackUnmuted, () => {
          if (isCurrentAttempt()) syncParticipants(room);
        });
        room.on(RoomEvent.LocalTrackPublished, () => {
          if (isCurrentAttempt()) syncParticipants(room);
        });
        room.on(RoomEvent.LocalTrackUnpublished, () => {
          if (isCurrentAttempt()) syncParticipants(room);
        });
        room.on(RoomEvent.Reconnecting, () => {
          if (!isCurrentAttempt()) return;
          setStatus('reconnecting');
          setError(null);
        });
        room.on(RoomEvent.Reconnected, () => {
          if (!isCurrentAttempt()) return;
          setStatus('connected');
          setError(null);
          syncParticipants(room);
        });
        room.on(RoomEvent.Disconnected, () => {
          if (!isCurrentAttempt()) return;
          setStatus('disconnected');
          setParticipants([]);
        });
        room.on(RoomEvent.ConnectionStateChanged, (state) => {
          if (!isCurrentAttempt()) return;
          if (state === ConnectionState.Connected) setStatus('connected');
          if (state === ConnectionState.Reconnecting) setStatus('reconnecting');
          if (state === ConnectionState.Disconnected) setStatus('disconnected');
        });

        await room.connect(credentials.url, credentials.token);
        if (!isCurrentAttempt()) {
          await room.disconnect();
          return;
        }

        // Start with microphone muted for safety.
        await room.localParticipant.setMicrophoneEnabled(false);
        if (!isCurrentAttempt()) {
          await room.disconnect();
          return;
        }
        setIsMuted(true);
        setStatus('connected');
        syncParticipants(room);
      } catch (e) {
        if (pendingRoom) {
          if (roomRef.current === pendingRoom) roomRef.current = null;
          try {
            await pendingRoom.disconnect();
          } catch {
            // Preserve the original connection failure.
          }
        }
        if (attemptId === connectAttemptRef.current) {
          const msg = e instanceof Error ? e.message : String(e);
          setError(msg);
          setStatus('error');
          setParticipants([]);
        }
        throw e;
      }
    },
    [syncParticipants]
  );

  const toggleMute = useCallback(async () => {
    const room = roomRef.current;
    if (!room || status !== 'connected') return;

    const next = !isMuted;
    // next=true means we want muted
    await room.localParticipant.setMicrophoneEnabled(!next);
    setIsMuted(next);
    syncParticipants(room);
  }, [isMuted, status, syncParticipants]);

  const setMuted = useCallback(
    async (muted: boolean) => {
      const room = roomRef.current;
      if (!room) return;
      await room.localParticipant.setMicrophoneEnabled(!muted);
      setIsMuted(muted);
      syncParticipants(room);
    },
    [syncParticipants]
  );

  const disconnect = useCallback(async () => {
    connectAttemptRef.current += 1;
    const room = roomRef.current;
    roomRef.current = null;
    if (room) await room.disconnect();
    setStatus('idle');
    setParticipants([]);
    setCreds(null);
    setIsMuted(true);
    setError(null);
  }, []);

  useEffect(() => {
    return () => {
      connectAttemptRef.current += 1;
      const room = roomRef.current;
      roomRef.current = null;
      void room?.disconnect();
    };
  }, []);

  return {
    status,
    error,
    participants,
    isMuted,
    creds,
    connect,
    disconnect,
    toggleMute,
    setMuted,
    isConnected: status === 'connected',
    isReconnecting: status === 'reconnecting',
  };
}
