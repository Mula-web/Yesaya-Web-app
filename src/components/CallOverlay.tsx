import React, { useEffect, useRef, useState } from 'react';
import {
  addDoc,
  collection,
  doc,
  onSnapshot,
  serverTimestamp,
  updateDoc,
} from 'firebase/firestore';
import {
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  Video,
  VideoOff,
} from 'lucide-react';
import { db } from '../lib/firebase';
import { formatDurationMs } from '../lib/geo';
import type { CallSession } from '../types/yesaya';
import { Avatar } from './Avatar';

interface CallOverlayProps {
  call: CallSession;
  currentUserId: string;
  otherDisplayName: string;
  otherPhotoData?: string;
  onClose: () => void;
}

const ICE_SERVERS: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

export const CallOverlay: React.FC<CallOverlayProps> = ({
  call,
  currentUserId,
  otherDisplayName,
  otherPhotoData,
  onClose,
}) => {
  const isCaller = call.callerId === currentUserId;
  const [micMuted, setMicMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(call.callType !== 'video');
  const [elapsedMs, setElapsedMs] = useState(0);
  const [callError, setCallError] = useState<string | null>(null);
  const [connectionState, setConnectionState] = useState<string>(
    call.status === 'accepted' ? 'Connecting...' : isCaller ? 'Calling...' : 'Incoming call',
  );

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const offerAppliedRef = useRef(false);
  const answerAppliedRef = useRef(false);
  const startedSetupRef = useRef(false);
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);

  const cleanupMediaAndPc = () => {
    localStreamRef.current?.getTracks().forEach((t) => t.stop());
    localStreamRef.current = null;
    if (pcRef.current) {
      pcRef.current.close();
      pcRef.current = null;
    }
  };

  useEffect(() => {
    if (call.status === 'ended' || call.status === 'declined' || call.status === 'missed') {
      cleanupMediaAndPc();
      const t = window.setTimeout(onClose, 900);
      return () => window.clearTimeout(t);
    }
    return undefined;
  }, [call.status, onClose]);

  useEffect(() => {
    if (call.status !== 'accepted') return;
    const start = Date.now();
    const timer = window.setInterval(() => {
      setElapsedMs(Date.now() - start);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [call.status]);

  const setupPeerConnection = async (mode: 'caller' | 'callee') => {
    if (pcRef.current) return pcRef.current;

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: true,
      video: call.callType === 'video' ? { facingMode: 'user' } : false,
    });
    localStreamRef.current = stream;
    if (localVideoRef.current && call.callType === 'video') {
      localVideoRef.current.srcObject = stream;
    }

    const pc = new RTCPeerConnection(ICE_SERVERS);
    pcRef.current = pc;

    const remoteStream = new MediaStream();
    remoteStreamRef.current = remoteStream;
    if (remoteVideoRef.current) {
      remoteVideoRef.current.srcObject = remoteStream;
    }
    if (remoteAudioRef.current) {
      remoteAudioRef.current.srcObject = remoteStream;
    }

    stream.getTracks().forEach((track) => {
      pc.addTrack(track, stream);
    });

    pc.ontrack = (event) => {
      event.streams[0]?.getTracks().forEach((track) => {
        remoteStream.addTrack(track);
      });
      setConnectionState('Connected');
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') {
        setConnectionState('Connected');
      } else if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
        setConnectionState('Reconnecting...');
      }
    };

    const candidateSubcollection = mode === 'caller' ? 'offerCandidates' : 'answerCandidates';
    pc.onicecandidate = (event) => {
      if (!event.candidate) return;
      const json = event.candidate.toJSON();
      void addDoc(collection(db, 'calls', call.id, candidateSubcollection), {
        senderId: currentUserId,
        candidate: json.candidate || '',
        sdpMid: json.sdpMid ?? null,
        sdpMLineIndex: typeof json.sdpMLineIndex === 'number' ? json.sdpMLineIndex : null,
        createdAt: serverTimestamp(),
      }).catch(() => {});
    };

    return pc;
  };

  // Caller automatically creates WebRTC offer when overlay mounts
  useEffect(() => {
    if (!isCaller || startedSetupRef.current || call.status !== 'ringing') return;
    startedSetupRef.current = true;

    let cancelled = false;
    const initCaller = async () => {
      try {
        const pc = await setupPeerConnection('caller');
        if (cancelled) return;
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        offerAppliedRef.current = true;

        await updateDoc(doc(db, 'calls', call.id), {
          offer: {
            type: offer.type,
            sdp: offer.sdp || '',
          },
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        setCallError(
          err instanceof Error
            ? err.message
            : 'Microphone/camera access is required to place a call.',
        );
      }
    };

    void initCaller();
    return () => {
      cancelled = true;
    };
  }, [isCaller, call.id, call.status]);

  // Caller applies callee's answer once received
  useEffect(() => {
    if (!isCaller || !call.answer || answerAppliedRef.current || !pcRef.current) return;
    answerAppliedRef.current = true;
    const applyAnswer = async () => {
      try {
        await pcRef.current!.setRemoteDescription(new RTCSessionDescription(call.answer!));
        for (const c of pendingIceRef.current) {
          await pcRef.current!.addIceCandidate(new RTCIceCandidate(c));
        }
        pendingIceRef.current = [];
        setConnectionState('Connected');
      } catch {
        setCallError('Unable to complete call handshake.');
      }
    };
    void applyAnswer();
  }, [isCaller, call.answer]);

  // Listen for remote ICE candidates
  useEffect(() => {
    const remoteCollection = isCaller ? 'answerCandidates' : 'offerCandidates';
    const unsub = onSnapshot(
      collection(db, 'calls', call.id, remoteCollection),
      (snap) => {
        snap.docChanges().forEach((change) => {
          if (change.type !== 'added') return;
          const d = change.doc.data() as {
            candidate?: string;
            sdpMid?: string | null;
            sdpMLineIndex?: number | null;
          };
          if (!d.candidate) return;
          const iceInit: RTCIceCandidateInit = {
            candidate: d.candidate,
            sdpMid: d.sdpMid ?? undefined,
            sdpMLineIndex: typeof d.sdpMLineIndex === 'number' ? d.sdpMLineIndex : undefined,
          };
          if (pcRef.current && pcRef.current.remoteDescription) {
            void pcRef.current.addIceCandidate(new RTCIceCandidate(iceInit)).catch(() => {});
          } else {
            pendingIceRef.current.push(iceInit);
          }
        });
      },
      () => {},
    );
    return unsub;
  }, [call.id, isCaller]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      cleanupMediaAndPc();
    };
  }, []);

  const handleAcceptCall = async () => {
    if (!call.offer) {
      setCallError('Waiting for caller signal...');
      return;
    }
    setCallError(null);
    setConnectionState('Connecting...');
    try {
      const pc = await setupPeerConnection('callee');
      await pc.setRemoteDescription(new RTCSessionDescription(call.offer));
      for (const c of pendingIceRef.current) {
        await pc.addIceCandidate(new RTCIceCandidate(c));
      }
      pendingIceRef.current = [];

      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);

      await updateDoc(doc(db, 'calls', call.id), {
        status: 'accepted',
        answer: {
          type: answer.type,
          sdp: answer.sdp || '',
        },
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      setCallError(
        err instanceof Error ? err.message : 'Microphone/camera access was denied.',
      );
    }
  };

  const handleDeclineCall = async () => {
    try {
      await updateDoc(doc(db, 'calls', call.id), {
        status: 'declined',
        updatedAt: serverTimestamp(),
      });
    } catch {
      // Ignore
    }
    cleanupMediaAndPc();
    onClose();
  };

  const handleEndCall = async () => {
    try {
      await updateDoc(doc(db, 'calls', call.id), {
        status: 'ended',
        updatedAt: serverTimestamp(),
      });
    } catch {
      // Ignore
    }
    cleanupMediaAndPc();
    onClose();
  };

  const toggleMic = () => {
    const next = !micMuted;
    setMicMuted(next);
    localStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = !next;
    });
  };

  const toggleCamera = () => {
    const next = !cameraOff;
    setCameraOff(next);
    localStreamRef.current?.getVideoTracks().forEach((t) => {
      t.enabled = !next;
    });
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#0D1114]/95 backdrop-blur-md flex flex-col items-center justify-between p-6 text-[#EBF0F2]">
      <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />

      <div className="w-full max-w-2xl flex items-center justify-between">
        <div className="text-xs font-mono text-[#9BA7AE] uppercase tracking-wider">
          End-to-End Encrypted {call.callType === 'video' ? 'Video Call' : 'Voice Call'}
        </div>
        {call.status === 'accepted' && (
          <div className="px-3 py-1 rounded-full bg-emerald-500/20 text-emerald-300 text-xs font-mono tabular-nums">
            {formatDurationMs(elapsedMs)}
          </div>
        )}
      </div>

      <div className="relative w-full max-w-2xl flex-1 my-4 flex flex-col items-center justify-center">
        {call.callType === 'video' ? (
          <div className="relative w-full h-full max-h-[65vh] rounded-3xl overflow-hidden bg-[#171D20] border border-[#263035] flex items-center justify-center">
            <video
              ref={remoteVideoRef}
              autoPlay
              playsInline
              className="w-full h-full object-cover"
            />
            {connectionState !== 'Connected' && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#101416]/75">
                <Avatar photoData={otherPhotoData} name={otherDisplayName} size="xl" />
                <div className="font-display font-bold text-xl">{otherDisplayName}</div>
                <div className="text-sm text-[#9BA7AE]">{connectionState}</div>
              </div>
            )}
            <video
              ref={localVideoRef}
              autoPlay
              muted
              playsInline
              className="absolute bottom-4 right-4 w-28 sm:w-36 aspect-[3/4] rounded-2xl object-cover border-2 border-white/25 bg-black shadow-lg"
            />
          </div>
        ) : (
          <div className="flex flex-col items-center text-center gap-4">
            <div className="p-2 rounded-full border-2 border-[#E55828]/50">
              <Avatar photoData={otherPhotoData} name={otherDisplayName} size="xl" />
            </div>
            <div>
              <h2 className="font-display font-extrabold text-2xl">{otherDisplayName}</h2>
              <p className="text-sm text-[#9BA7AE] mt-1">
                {call.status === 'declined'
                  ? 'Call declined'
                  : call.status === 'ended'
                    ? 'Call ended'
                    : connectionState}
              </p>
            </div>
          </div>
        )}

        {callError && (
          <div className="mt-4 px-4 py-2.5 rounded-2xl bg-red-950/70 border border-red-800 text-xs text-red-200 text-center max-w-md">
            {callError}
          </div>
        )}
      </div>

      {/* Controls */}
      <div className="flex items-center justify-center gap-4">
        {!isCaller && call.status === 'ringing' ? (
          <>
            <button
              type="button"
              onClick={handleDeclineCall}
              className="min-h-[56px] px-6 rounded-full bg-red-600 hover:bg-red-700 text-white font-bold text-sm flex items-center gap-2 cursor-pointer shadow-lg"
            >
              <PhoneOff className="w-5 h-5" />
              <span>Decline</span>
            </button>
            <button
              type="button"
              onClick={handleAcceptCall}
              className="min-h-[56px] px-6 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm flex items-center gap-2 cursor-pointer shadow-lg"
            >
              {call.callType === 'video' ? (
                <Video className="w-5 h-5" />
              ) : (
                <Phone className="w-5 h-5" />
              )}
              <span>Accept</span>
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={toggleMic}
              aria-label={micMuted ? 'Unmute microphone' : 'Mute microphone'}
              className={`w-14 h-14 rounded-full flex items-center justify-center cursor-pointer transition-colors ${
                micMuted ? 'bg-white text-[#101416]' : 'bg-[#1E262A] text-white hover:bg-[#263035]'
              }`}
            >
              {micMuted ? <MicOff className="w-6 h-6" /> : <Mic className="w-6 h-6" />}
            </button>

            {call.callType === 'video' && (
              <button
                type="button"
                onClick={toggleCamera}
                aria-label={cameraOff ? 'Turn camera on' : 'Turn camera off'}
                className={`w-14 h-14 rounded-full flex items-center justify-center cursor-pointer transition-colors ${
                  cameraOff ? 'bg-white text-[#101416]' : 'bg-[#1E262A] text-white hover:bg-[#263035]'
                }`}
              >
                {cameraOff ? <VideoOff className="w-6 h-6" /> : <Video className="w-6 h-6" />}
              </button>
            )}

            <button
              type="button"
              onClick={handleEndCall}
              aria-label="End call"
              className="w-16 h-14 rounded-full bg-red-600 hover:bg-red-700 text-white flex items-center justify-center cursor-pointer shadow-lg"
            >
              <PhoneOff className="w-6 h-6" />
            </button>
          </>
        )}
      </div>
    </div>
  );
};
