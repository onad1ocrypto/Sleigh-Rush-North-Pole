import React, { useEffect, useState } from 'react';
import {
  MAX_FAMILY_NICKNAME_LENGTH,
  MAX_FAMILY_ROOM_CODE_LENGTH,
  MIN_FAMILY_ROOM_CODE_LENGTH,
  formatFamilyRoomExpiry,
  isValidFamilyRoomCode,
  normalizeFamilyRoomCode,
  type FamilyRoomPublicView,
  type FamilyRoomSessionCredentials,
} from '../shared/familyRoom';

export type FamilyRoomModalMode = 'create' | 'join' | 'lobby';

interface FamilyRoomModalProps {
  isOpen: boolean;
  initialMode: FamilyRoomModalMode;
  initialJoinCode?: string;
  activeUsername: string | null;
  activeRoom: FamilyRoomPublicView | null;
  credentials: FamilyRoomSessionCredentials | null;
  wsStatus: 'connecting' | 'connected' | 'reconnecting' | 'fallback';
  roomNotice: string | null;
  onCloseModal: () => void;
  onCreateRoom: (customCode: string) => Promise<{ ok: boolean; error?: string }>;
  onJoinRoom: (code: string, nickname: string) => Promise<{ ok: boolean; error?: string }>;
  onRefreshRoom: () => Promise<void>;
  onCloseRoomByOwner: () => Promise<{ ok: boolean; error?: string }>;
  onLeaveRoomLocal: () => void;
  onPlayInRoom: () => void;
}

function formatAchievedTime(timestampMs: number | null): string {
  if (!timestampMs) return '';
  try {
    const d = new Date(timestampMs);
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {
    return '';
  }
}

export const FamilyRoomModal: React.FC<FamilyRoomModalProps> = ({
  isOpen,
  initialMode,
  initialJoinCode = '',
  activeUsername,
  activeRoom,
  credentials,
  wsStatus,
  roomNotice,
  onCloseModal,
  onCreateRoom,
  onJoinRoom,
  onRefreshRoom,
  onCloseRoomByOwner,
  onLeaveRoomLocal,
  onPlayInRoom,
}) => {
  const [mode, setMode] = useState<FamilyRoomModalMode>(
    activeRoom ? 'lobby' : initialMode === 'lobby' ? 'create' : initialMode,
  );
  const [customCreateCode, setCustomCreateCode] = useState('');
  const [joinCode, setJoinCode] = useState(initialJoinCode);
  const [nickname, setNickname] = useState(credentials?.nickname ?? activeUsername ?? '');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null);
  const [confirmCloseOwner, setConfirmCloseOwner] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);
    setConfirmCloseOwner(false);
    if (activeUsername && !nickname) {
      setNickname(activeUsername);
    }
    if (activeRoom) {
      setMode('lobby');
    } else if (initialJoinCode) {
      setJoinCode(normalizeFamilyRoomCode(initialJoinCode));
      setMode('join');
    } else {
      setMode(initialMode === 'lobby' ? 'create' : initialMode);
    }
  }, [isOpen, initialMode, initialJoinCode, activeRoom, activeUsername, nickname]);

  if (!isOpen) return null;

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const cleanCode = normalizeFamilyRoomCode(customCreateCode);
    if (!isValidFamilyRoomCode(cleanCode)) {
      setErrorMsg(
        `Room code must be at least ${MIN_FAMILY_ROOM_CODE_LENGTH} characters (letters/numbers, up to ${MAX_FAMILY_ROOM_CODE_LENGTH} characters).`,
      );
      return;
    }
    setBusy(true);
    try {
      const res = await onCreateRoom(cleanCode);
      if (!res.ok) {
        setErrorMsg(res.error ?? 'Failed to create Family Room. Try another room code.');
      } else {
        setCustomCreateCode('');
        setMode('lobby');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleJoinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const cleanCode = normalizeFamilyRoomCode(joinCode);
    const trimmedName = (nickname.trim() || activeUsername || '').trim();
    if (!isValidFamilyRoomCode(cleanCode)) {
      setErrorMsg(`Room code must be at least ${MIN_FAMILY_ROOM_CODE_LENGTH} characters.`);
      return;
    }
    if (!trimmedName) {
      setErrorMsg('Please enter your nickname first (1–18 characters).');
      return;
    }
    setBusy(true);
    try {
      const res = await onJoinRoom(cleanCode, trimmedName);
      if (!res.ok) {
        setErrorMsg(res.error ?? 'Room code not found or has expired.');
      } else {
        setMode('lobby');
      }
    } finally {
      setBusy(false);
    }
  };

  const showTempCopyFeedback = (msg: string) => {
    setCopyFeedback(msg);
    window.setTimeout(() => {
      setCopyFeedback((prev) => (prev === msg ? null : prev));
    }, 2600);
  };

  const copyTextToClipboard = async (text: string, successLabel: string) => {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        showTempCopyFeedback(successLabel);
        return;
      }
    } catch {
      // Fallback below
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      showTempCopyFeedback(successLabel);
    } catch {
      showTempCopyFeedback('Copy manually: ' + text);
    }
  };

  const getInviteUrl = (code: string): string => {
    const url = new URL(window.location.href);
    url.searchParams.set('room', code);
    url.searchParams.delete('autostart');
    return url.toString();
  };

  const handleCopyCode = async () => {
    if (!activeRoom) return;
    await copyTextToClipboard(activeRoom.code, 'Room code copied!');
  };

  const handleShareOrCopyLink = async () => {
    if (!activeRoom) return;
    const inviteUrl = getInviteUrl(activeRoom.code);
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: 'Sleigh Rush — Family Christmas Room',
          text: `Join our Family Christmas Room (${activeRoom.code}) in Sleigh Rush and compete for the best score!`,
          url: inviteUrl,
        });
        showTempCopyFeedback('Invite link shared!');
        return;
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          return;
        }
      }
    }
    await copyTextToClipboard(inviteUrl, 'Invite link copied!');
  };

  const handleCopyLinkDirect = async () => {
    if (!activeRoom) return;
    const inviteUrl = getInviteUrl(activeRoom.code);
    await copyTextToClipboard(inviteUrl, 'Invite link copied!');
  };

  const handleOwnerCloseRoom = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await onCloseRoomByOwner();
      if (!res.ok) {
        setErrorMsg(res.error ?? 'Failed to close room.');
      } else {
        setConfirmCloseOwner(false);
        setMode('create');
      }
    } finally {
      setBusy(false);
    }
  };

  const isOwner = Boolean(
    activeRoom &&
      credentials &&
      credentials.code === activeRoom.code &&
      credentials.isOwner &&
      credentials.ownerToken,
  );

  return (
    <div
      className="pointer-events-auto fixed inset-0 z-40 flex items-center justify-center bg-[#061020]/80 p-3 sm:p-4 backdrop-blur-[2px]"
      onClick={onCloseModal}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Family Christmas Room"
        data-testid="family-room-modal"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border-2 border-[#ffe285]/80 bg-[#0b1b33]/98 text-[#f8f5ec] shadow-[0_20px_50px_rgba(3,9,20,0.85)]"
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between gap-3 border-b border-white/15 bg-[#102544] px-4 py-2.5 sm:px-5">
          <div>
            <div className="text-[10px] font-extrabold uppercase tracking-widest text-[#7af5d8]">
              Async Family Score Challenge
            </div>
            <h2 className="font-display text-base font-bold tracking-wide text-[#ffe285] sm:text-lg">
              Family Christmas Room
            </h2>
          </div>
          <button
            type="button"
            onClick={onCloseModal}
            aria-label="Close Family Room"
            className="cursor-pointer whitespace-nowrap shrink-0 rounded-lg border border-white/20 bg-[#173154] px-3 py-1 text-xs font-bold text-[#f8f5ec] transition-colors hover:bg-[#214574]"
          >
            Close
          </button>
        </div>

        {/* Scrollable Modal Body */}
        <div className="flex-1 space-y-2.5 overflow-y-auto p-3.5 sm:p-4">
          {roomNotice && (
            <div
              role="status"
              data-testid="family-room-notice"
              className="rounded-xl border border-[#ffe285]/60 bg-[#3a2a0d]/90 px-3.5 py-2 text-xs font-semibold text-[#ffe9a8]"
            >
              {roomNotice}
            </div>
          )}

          {errorMsg && (
            <div
              role="alert"
              data-testid="family-room-error"
              className="rounded-xl border border-[#ff8e8e]/75 bg-[#4d141c]/92 px-3.5 py-2 text-xs font-bold text-[#ffe3e3]"
            >
              {errorMsg}
            </div>
          )}

          {/* Mode Tabs when no active room is open */}
          {!activeRoom && (
            <div className="grid grid-cols-2 gap-2 rounded-xl bg-[#081427] p-1">
              <button
                type="button"
                data-testid="tab-create-room"
                onClick={() => {
                  setErrorMsg(null);
                  setMode('create');
                }}
                className={`cursor-pointer rounded-lg py-2 text-xs font-bold tracking-wide transition-colors sm:text-sm ${
                  mode === 'create'
                    ? 'bg-[#d61f2c] text-[#fff9ec] shadow'
                    : 'text-[#9ec4e8] hover:text-white'
                }`}
              >
                Create Family Room
              </button>
              <button
                type="button"
                data-testid="tab-join-room"
                onClick={() => {
                  setErrorMsg(null);
                  setMode('join');
                }}
                className={`cursor-pointer rounded-lg py-2 text-xs font-bold tracking-wide transition-colors sm:text-sm ${
                  mode === 'join'
                    ? 'bg-[#16695c] text-[#effffb] shadow'
                    : 'text-[#9ec4e8] hover:text-white'
                }`}
              >
                Join Room
              </button>
            </div>
          )}

          {/* CREATE ROOM FORM — Only asks for custom room code (min 5 chars), NO name field */}
          {!activeRoom && mode === 'create' && (
            <form onSubmit={handleCreateSubmit} noValidate className="space-y-3">
              <p className="text-xs leading-relaxed text-[#c6dcf2] sm:text-sm">
                Create a custom room code (minimum {MIN_FAMILY_ROOM_CODE_LENGTH} characters) to
                share with your family. Members can play anytime—simultaneously or taking turns.
              </p>

              <div>
                <label
                  htmlFor="create-room-code"
                  className="mb-1 block text-xs font-bold uppercase tracking-wider text-[#ffe285]"
                >
                  Create Room Code (Custom, Min {MIN_FAMILY_ROOM_CODE_LENGTH} Characters)
                </label>
                <input
                  id="create-room-code"
                  data-testid="create-room-code-input"
                  type="text"
                  maxLength={MAX_FAMILY_ROOM_CODE_LENGTH}
                  value={customCreateCode}
                  onChange={(e) => setCustomCreateCode(normalizeFamilyRoomCode(e.target.value))}
                  placeholder="e.g. XMAS2026 or SANTA5"
                  className="font-display w-full rounded-xl border border-[#ffe285]/60 bg-[#071324] px-3.5 py-2.5 text-center text-base font-bold uppercase tracking-[0.2em] text-[#fff8e8] placeholder-[#6c8cb0] focus:border-[#ffe285] focus:outline-none"
                />
                <p className="mt-1 text-[11px] text-[#9ec4e8]">
                  Use at least {MIN_FAMILY_ROOM_CODE_LENGTH} letters or numbers (max{' '}
                  {MAX_FAMILY_ROOM_CODE_LENGTH} characters).
                </p>
              </div>

              <button
                type="submit"
                disabled={busy}
                data-testid="submit-create-room"
                className="font-display w-full cursor-pointer rounded-xl border-2 border-[#ffe285] bg-[#d61f2c] py-2.5 text-base font-bold tracking-wide text-[#fff9ec] shadow-[0_4px_0_#7a121b] transition-colors hover:bg-[#e62937] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {busy ? 'Creating Room...' : 'Create Family Room Now'}
              </button>
            </form>
          )}

          {/* JOIN ROOM FORM */}
          {!activeRoom && mode === 'join' && (
            <form onSubmit={handleJoinSubmit} noValidate className="space-y-3">
              <p className="text-xs leading-relaxed text-[#c6dcf2] sm:text-sm">
                Enter the room code (minimum {MIN_FAMILY_ROOM_CODE_LENGTH} characters) and your
                nickname—no account or email required.
              </p>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="join-room-code"
                    className="mb-1 block text-xs font-bold uppercase tracking-wider text-[#7af5d8]"
                  >
                    Room Code (Min {MIN_FAMILY_ROOM_CODE_LENGTH} Characters)
                  </label>
                  <input
                    id="join-room-code"
                    data-testid="join-room-code-input"
                    type="text"
                    maxLength={MAX_FAMILY_ROOM_CODE_LENGTH}
                    value={joinCode}
                    onChange={(e) => setJoinCode(normalizeFamilyRoomCode(e.target.value))}
                    placeholder="XMAS2026"
                    className="font-display w-full rounded-xl border border-[#7af5d8]/60 bg-[#071324] px-3.5 py-2.5 text-center text-base font-bold uppercase tracking-[0.18em] text-[#effffb] placeholder-[#527494] focus:border-[#7af5d8] focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="join-room-nickname"
                    className="mb-1 block text-xs font-bold uppercase tracking-wider text-[#ffe285]"
                  >
                    Nickname (Max {MAX_FAMILY_NICKNAME_LENGTH})
                  </label>
                  <input
                    id="join-room-nickname"
                    data-testid="join-room-nickname-input"
                    type="text"
                    maxLength={MAX_FAMILY_NICKNAME_LENGTH}
                    value={nickname}
                    onChange={(e) => setNickname(e.target.value)}
                    placeholder="e.g. Rudolph"
                    className="w-full rounded-xl border border-white/25 bg-[#071324] px-3.5 py-2.5 text-sm font-semibold text-[#fff8e8] placeholder-[#6c8cb0] focus:border-[#ffe285] focus:outline-none"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={busy}
                data-testid="submit-join-room"
                className="font-display w-full cursor-pointer rounded-xl border-2 border-[#7af5d8] bg-[#146e63] py-2.5 text-base font-bold tracking-wide text-[#f2fffb] shadow-[0_4px_0_#0a3e38] transition-colors hover:bg-[#1a877a] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {busy ? 'Joining...' : 'Join Family Room'}
              </button>
            </form>
          )}

          {/* ACTIVE ROOM LOBBY */}
          {activeRoom && (
            <div className="space-y-2.5" data-testid="family-room-lobby">
              {/* Room Code & Share Bar */}
              <div className="rounded-xl border border-[#ffe285]/50 bg-[#102647] p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-[10px] font-bold uppercase tracking-wider text-[#9ec4e8]">
                      Family Room Code
                    </div>
                    <div
                      data-testid="family-room-code"
                      className="font-display text-2xl font-bold tracking-[0.2em] text-[#ffe285]"
                    >
                      {activeRoom.code}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      data-testid="copy-room-code-btn"
                      onClick={handleCopyCode}
                      className="cursor-pointer rounded-lg border border-[#ffe285]/60 bg-[#1b3a66] px-2.5 py-1 text-xs font-bold text-[#fff5d6] transition-colors hover:bg-[#254e88]"
                    >
                      Copy Code
                    </button>
                    <button
                      type="button"
                      data-testid="share-room-link-btn"
                      onClick={handleShareOrCopyLink}
                      className="cursor-pointer rounded-lg border border-[#7af5d8]/65 bg-[#124e4b] px-2.5 py-1 text-xs font-bold text-[#e6fffb] transition-colors hover:bg-[#196965]"
                    >
                      Share Invite
                    </button>
                    <button
                      type="button"
                      data-testid="copy-room-link-btn"
                      onClick={handleCopyLinkDirect}
                      className="cursor-pointer rounded-lg border border-white/20 bg-[#152d4f] px-2.5 py-1 text-xs font-semibold text-[#d6e8fa] transition-colors hover:bg-[#1e3f6d]"
                    >
                      Copy Link
                    </button>
                  </div>
                </div>

                {copyFeedback && (
                  <div
                    role="status"
                    data-testid="copy-feedback-banner"
                    className="mt-1.5 rounded-lg bg-[#0d3b2e] px-2.5 py-1 text-xs font-bold text-[#7af5d8]"
                  >
                    {copyFeedback}
                  </div>
                )}

                {/* Status, Member Identity & 7-Day Expiry Info */}
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-1.5 text-[11px] text-[#b8d4ee]">
                  <span>
                    Playing as:{' '}
                    <strong className="text-[#fff8e8]">
                      {credentials?.nickname ?? 'Member'}
                    </strong>
                    {isOwner ? ' (Owner)' : ''}
                  </span>
                  <span data-testid="family-room-expiry" className="font-semibold text-[#ffe285]">
                    Expires in: {formatFamilyRoomExpiry(activeRoom.expiresAtMs)} (7 days of
                    inactivity)
                  </span>
                </div>
              </div>

              {/* WebSocket Live Connection Status Banner */}
              <div
                data-testid="family-room-ws-status"
                className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-1.5 text-xs font-semibold ${
                  wsStatus === 'connected'
                    ? 'border-[#7af5d8]/40 bg-[#0b2938] text-[#b8f7e8]'
                    : wsStatus === 'reconnecting'
                      ? 'border-[#ffe285]/60 bg-[#3a280c] text-[#ffe7a0]'
                      : 'border-white/20 bg-[#112540] text-[#c5ddf5]'
                }`}
              >
                <span className="flex items-center gap-2">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      wsStatus === 'connected'
                        ? 'bg-[#48f0c7]'
                        : wsStatus === 'reconnecting'
                           ? 'bg-[#f5c449]'
                           : 'bg-[#7aa7d6]'
                    }`}
                  />
                  {wsStatus === 'connected'
                    ? 'Live WebSocket active — scores update in real time'
                    : wsStatus === 'reconnecting'
                      ? 'Live connection dropped — reconnecting & syncing...'
                      : 'Server sync active (HTTP fallback mode)'}
                </span>
                <button
                  type="button"
                  data-testid="refresh-room-btn"
                  onClick={() => void onRefreshRoom()}
                  className="cursor-pointer rounded-md border border-white/20 bg-white/10 px-2 py-0.5 text-[11px] font-bold text-white hover:bg-white/20"
                >
                  Refresh
                </button>
              </div>

              {/* Room Best-Score Leaderboard */}
              <div className="rounded-xl border border-white/15 bg-[#09172b] p-3">
                <div className="mb-1.5 flex items-center justify-between">
                  <h3 className="font-display text-sm font-bold tracking-wide text-[#ffe285]">
                    Family Best-Score Leaderboard
                  </h3>
                  <span className="text-[11px] font-semibold text-[#9ec4e8] tabular-nums">
                    {activeRoom.members.length}{' '}
                    {activeRoom.members.length === 1 ? 'Member' : 'Members'}
                  </span>
                </div>

                <ol
                  data-testid="family-room-leaderboard"
                  className="max-h-44 space-y-1.5 overflow-y-auto pr-1 text-xs sm:text-sm"
                >
                  {activeRoom.leaderboard.map((entry) => {
                    const isMe = credentials?.memberId === entry.memberId;
                    const achievedTime = formatAchievedTime(entry.bestScoreAchievedAtMs);
                    return (
                      <li
                        key={entry.memberId}
                        data-testid="family-room-leaderboard-row"
                        className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 ${
                          isMe
                            ? 'border-[#ffe285]/60 bg-[#17355e]'
                            : 'border-white/10 bg-[#102440]'
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="font-display w-6 shrink-0 text-xs font-bold text-[#ffe285] tabular-nums">
                            #{entry.rank}
                          </span>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                data-testid="member-nickname"
                                className="truncate font-bold text-[#fff8e8]"
                              >
                                {entry.nickname}
                              </span>
                              {entry.isOwner && (
                                <span className="rounded bg-[#ffe285]/20 px-1.5 py-0.5 text-[10px] font-bold text-[#ffe285]">
                                  Owner
                                </span>
                              )}
                              {entry.isTied && (
                                <span
                                  data-testid="leaderboard-tie-badge"
                                  className="rounded bg-[#7af5d8]/25 px-1.5 py-0.5 text-[10px] font-extrabold text-[#7af5d8]"
                                >
                                  TIE
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] text-[#9ec4e8] tabular-nums">
                              {entry.runsCount > 0 ? (
                                <>
                                  {entry.runsCount} {entry.runsCount === 1 ? 'run' : 'runs'} &middot;{' '}
                                  L{entry.bestLevel} &middot; {entry.bestGifts + entry.bestGoldenGifts}{' '}
                                  gifts
                                  {achievedTime ? ` · set at ${achievedTime}` : ''}
                                </>
                              ) : (
                                'No completed runs yet'
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="shrink-0 text-right tabular-nums">
                          {entry.runsCount > 0 || entry.bestScore > 0 ? (
                            <span
                              data-testid="member-best-score"
                              className="font-display text-sm font-bold text-[#ffe285] sm:text-base"
                            >
                              {entry.bestScore.toLocaleString()}
                            </span>
                          ) : (
                            <span className="text-xs font-semibold text-[#7da0c4]">—</span>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ol>
              </div>

              {/* Member Roster */}
              <div className="rounded-xl border border-white/10 bg-[#081426] px-3 py-2">
                <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-[#9ec4e8]">
                  Registered Members ({activeRoom.members.length})
                </div>
                <div
                  data-testid="family-room-members"
                  className="flex flex-wrap gap-1.5 text-xs font-semibold text-[#e6f1fc]"
                >
                  {activeRoom.members.map((m) => (
                    <span
                      key={m.memberId}
                      className="rounded-lg border border-white/15 bg-[#122949] px-2 py-0.5"
                    >
                      {m.nickname}
                      {m.isOwner ? ' ★' : ''}
                    </span>
                  ))}
                </div>
              </div>

              {/* Play & Owner Controls */}
              <div className="flex flex-col gap-1.5">
                <button
                  type="button"
                  data-testid="family-room-play-btn"
                  onClick={onPlayInRoom}
                  className="font-display w-full cursor-pointer rounded-xl border-2 border-[#ffe285] bg-[#d61f2c] py-2 text-base font-bold tracking-wide text-[#fff9ec] shadow-[0_3px_0_#7a121b] transition-colors hover:bg-[#e62937]"
                >
                  Play Now &amp; Submit Score to Room
                </button>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                  <button
                    type="button"
                    data-testid="leave-family-room-btn"
                    onClick={onLeaveRoomLocal}
                    className="cursor-pointer rounded-lg border border-white/15 bg-[#122642] px-2.5 py-1 text-xs font-semibold text-[#b8d4ee] hover:bg-[#1a365d]"
                  >
                    Switch / Leave Room on This Device
                  </button>

                  {isOwner && !confirmCloseOwner && (
                    <button
                      type="button"
                      data-testid="close-family-room-btn"
                      onClick={() => setConfirmCloseOwner(true)}
                      className="cursor-pointer rounded-lg border border-[#ff8e8e]/60 bg-[#4a1620] px-2.5 py-1 text-xs font-bold text-[#ffd4d4] hover:bg-[#661e2b]"
                    >
                      Close Room (Owner)
                    </button>
                  )}

                  {isOwner && confirmCloseOwner && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={busy}
                        data-testid="confirm-close-family-room-btn"
                        onClick={() => void handleOwnerCloseRoom()}
                        className="cursor-pointer rounded-lg border border-[#ff8e8e] bg-[#b81d2a] px-2.5 py-1 text-xs font-bold text-white hover:bg-[#d42231]"
                      >
                        {busy ? 'Deleting...' : 'Yes, Close & Delete Room Data'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmCloseOwner(false)}
                        className="cursor-pointer rounded-lg border border-white/20 bg-[#173154] px-2 py-1 text-xs font-semibold text-[#d6e8fa]"
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Privacy & Data Retention Notice */}
          <div
            data-testid="family-room-privacy-notice"
            className="rounded-xl border border-white/10 bg-[#071222] px-3 py-2 text-[11px] leading-snug text-[#9ec4e8]"
          >
            <strong className="text-[#dceeff]">Privacy &amp; Data Retention:</strong> Your nickname
            and personal best score are visible to anyone with this room code. No account, email, or
            other personal information is stored. All room data and scores are automatically deleted
            from the server when the owner closes the room or after 7 days of inactivity.
          </div>
        </div>
      </div>
    </div>
  );
};
