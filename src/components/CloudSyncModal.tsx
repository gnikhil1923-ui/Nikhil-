import React, { useEffect, useState } from 'react';
import { User } from 'firebase/auth';
import {
  Check,
  Copy,
  KeyRound,
  Laptop,
  Link2,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Tablet,
  Trash2,
  Unlink,
  UserX,
} from 'lucide-react';
import {
  AnonymousAuthDisabledError,
  CloudSyncStateInfo,
  ConnectedDeviceDoc,
  StoreMemberDoc,
  StorePairingDoc,
  formatPairingCode,
} from '../services/pharmacyCloud';
import { PairedStoreSession } from '../utils/cloudLocalCache';
import { formatDeviceLastSeen } from '../utils/deviceProfile';
import { PWAInstallButton } from './PWAInstallButton';

interface CloudSyncModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: User | null;
  authReady: boolean;
  isPairedStaff?: boolean;
  pairedSession?: PairedStoreSession | null;
  initialPairCode?: string;
  storeName?: string;
  cloudStoreExists: boolean | null;
  cloudLoading: boolean;
  cloudSyncState?: CloudSyncStateInfo;
  onForceSync?: () => Promise<void>;
  needsInitialSetup: boolean;
  onSignIn: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onPairWithCode?: (code: string, deviceName: string) => Promise<void>;
  onDisconnectPairedDevice?: () => Promise<void>;
  onInitializeStore: (mode: 'fresh' | 'import') => Promise<void>;
  onClearDemo: (wipeAll: boolean) => Promise<void>;
  hasDemoItems: boolean;
  connectedDevices?: ConnectedDeviceDoc[];
  currentDeviceId?: string;
  onRemoveDevice?: (deviceId: string) => Promise<void>;
  pairings?: StorePairingDoc[];
  pairedMembers?: StoreMemberDoc[];
  onCreatePairing?: (label: string, expiryHours: number) => Promise<StorePairingDoc>;
  onRevokePairing?: (pairingId: string) => Promise<void>;
  onRevokeMember?: (memberUid: string) => Promise<void>;
}

function formatExpiryShort(expiresAtMs: number): string {
  const diffMs = expiresAtMs - Date.now();
  if (diffMs <= 0) return 'Expired';
  const mins = Math.round(diffMs / 60000);
  if (mins < 60) return `${mins}m left`;
  const hrs = Math.round(mins / 60);
  if (hrs < 48) return `${hrs}h left`;
  const days = Math.round(hrs / 24);
  return `${days}d left`;
}

export const CloudSyncModal: React.FC<CloudSyncModalProps> = ({
  isOpen,
  onClose,
  user,
  authReady,
  isPairedStaff = false,
  pairedSession = null,
  initialPairCode = '',
  storeName = 'Pharmacy Store',
  cloudStoreExists,
  cloudLoading,
  cloudSyncState,
  onForceSync,
  needsInitialSetup,
  onSignIn,
  onSignOut,
  onPairWithCode,
  onDisconnectPairedDevice,
  onInitializeStore,
  onClearDemo,
  hasDemoItems,
  connectedDevices = [],
  currentDeviceId,
  onRemoveDevice,
  pairings = [],
  pairedMembers = [],
  onCreatePairing,
  onRevokePairing,
  onRevokeMember,
}) => {
  const [busy, setBusy] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [anonDisabledHelp, setAnonDisabledHelp] = useState(false);
  const [confirmWipeAll, setConfirmWipeAll] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Staff pairing join form
  const [pairCodeInput, setPairCodeInput] = useState(initialPairCode);
  const [staffDeviceName, setStaffDeviceName] = useState('Counter Phone');

  // Owner pairing create form
  const [newPairLabel, setNewPairLabel] = useState('Staff Phone');
  const [newPairHours, setNewPairHours] = useState<number>(24);
  const [justCreatedPairing, setJustCreatedPairing] = useState<StorePairingDoc | null>(null);

  useEffect(() => {
    if (initialPairCode) {
      setPairCodeInput(formatPairingCode(initialPairCode));
    }
  }, [initialPairCode]);

  if (!isOpen && !needsInitialSetup) return null;

  const isOwnerSignedIn = Boolean(user && !user.isAnonymous && !isPairedStaff);

  const buildPairShareUrl = (code: string) => {
    const clean = formatPairingCode(code);
    if (typeof window === 'undefined') return `/?pair=${clean}&mode=mobile`;
    return `${window.location.origin}/?pair=${encodeURIComponent(clean)}&mode=mobile`;
  };

  const copyText = async (text: string, id: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 2000);
    } catch {
      setCopiedId(null);
    }
  };

  const handleAction = async (fn: () => Promise<void>, closeAfter = false) => {
    setBusy(true);
    setErrMsg(null);
    setAnonDisabledHelp(false);
    try {
      await fn();
      if (closeAfter) onClose();
    } catch (e) {
      if (e instanceof AnonymousAuthDisabledError) {
        setAnonDisabledHelp(true);
        setErrMsg(null);
      } else {
        setErrMsg(e instanceof Error ? e.message : 'Action failed. Please try again.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleCreatePairingClick = async () => {
    if (!onCreatePairing) return;
    setBusy(true);
    setErrMsg(null);
    try {
      const created = await onCreatePairing(newPairLabel.trim() || 'Staff Phone', newPairHours);
      setJustCreatedPairing(created);
    } catch (e) {
      setErrMsg(e instanceof Error ? e.message : 'Could not create pairing code.');
    } finally {
      setBusy(false);
    }
  };

  const handleJoinPairingSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onPairWithCode) return;
    await handleAction(
      () => onPairWithCode(pairCodeInput, staffDeviceName.trim() || 'Counter Phone'),
      true
    );
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-end md:items-center justify-center bg-primary/50 backdrop-blur-xs p-0 md:p-4">
      <div className="w-full md:max-w-lg bg-surface-container-lowest rounded-t-3xl md:rounded-2xl border border-outline-variant shadow-2xl overflow-hidden">
        <div className="w-10 h-1 rounded-full bg-white/40 mx-auto mt-2 md:hidden" />
        <div className="px-4 py-3.5 bg-primary text-on-primary flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="material-symbols-outlined text-[20px]">cloud_sync</span>
            <h2 className="font-bold text-[15px]">
              {needsInitialSetup
                ? 'Setup Your Pharmacy Cloud Store'
                : isPairedStaff
                ? 'Connected Store (No Google Login)'
                : '2-Device Cloud Sync & Pairing'}
            </h2>
          </div>
          {!needsInitialSetup && (
            <button
              type="button"
              onClick={onClose}
              className="min-w-[36px] min-h-[36px] flex items-center justify-center cursor-pointer"
              aria-label="Close"
            >
              <span className="material-symbols-outlined text-[20px]">close</span>
            </button>
          )}
        </div>

        <div className="p-4 flex flex-col gap-3.5 max-h-[82vh] overflow-y-auto">
          {!authReady ? (
            <div className="py-6 text-center font-mono text-[12px] text-on-surface-variant">
              Checking account status...
            </div>
          ) : isPairedStaff && pairedSession ? (
            /* === PAIRED STAFF DEVICE VIEW (NO GMAIL SHOWN) === */
            <>
              <div className="p-3.5 rounded-xl bg-emerald-50/90 border border-emerald-200 flex flex-col gap-2.5">
                <div className="flex items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-10 h-10 rounded-xl bg-emerald-100 text-emerald-800 flex items-center justify-center shrink-0">
                      <ShieldCheck size={22} />
                    </div>
                    <div className="min-w-0">
                      <div className="text-[13.5px] font-bold text-[#0b2e4e] truncate">
                        {pairedSession.storeName || storeName}
                      </div>
                      <div className="font-mono text-[11px] text-emerald-800 truncate">
                        {cloudSyncState?.status === 'offline'
                          ? 'Offline Cache Active — Auto-syncs online'
                          : cloudSyncState?.status === 'syncing' || cloudLoading
                          ? 'Syncing with Store...'
                          : 'Paired without Google / Gmail'}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="text-[11.5px] text-slate-600 bg-white/80 rounded-lg px-3 py-2 border border-emerald-200/70">
                  This phone is synced privately to the store cloud database using a staff pairing
                  key. Owner&apos;s Google / Gmail account is <strong>not</strong> signed in on this
                  device.
                </div>

                <div className="flex items-center gap-2 pt-0.5">
                  {onForceSync && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleAction(onForceSync)}
                      className="flex-1 min-h-[40px] px-3 rounded-lg bg-[#0b2e4e] text-white font-mono text-[11.5px] font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      <RefreshCw size={14} className={busy ? 'animate-spin' : ''} />
                      <span>Sync Now</span>
                    </button>
                  )}
                  {onDisconnectPairedDevice && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleAction(onDisconnectPairedDevice, true)}
                      className="min-h-[40px] px-3 rounded-lg border border-error/40 bg-white text-error font-mono text-[11.5px] font-bold flex items-center justify-center gap-1.5 cursor-pointer hover:bg-error-container/20 disabled:opacity-60"
                    >
                      <Unlink size={14} />
                      <span>Disconnect</span>
                    </button>
                  )}
                </div>
              </div>

              <PWAInstallButton variant="card" />
            </>
          ) : !user ? (
            /* === SIGNED-OUT VIEW: JOIN WITHOUT GOOGLE OR SIGN IN AS OWNER === */
            <>
              {onPairWithCode && (
                <form
                  onSubmit={handleJoinPairingSubmit}
                  className="p-3.5 rounded-xl bg-emerald-50/80 border border-emerald-200 flex flex-col gap-2.5"
                >
                  <div className="flex items-start gap-2.5">
                    <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
                      <KeyRound size={18} />
                    </div>
                    <div className="min-w-0">
                      <div className="font-bold text-[13.5px] text-[#0b2e4e]">
                        Connect 2nd Phone Without Gmail
                      </div>
                      <p className="text-[11.5px] text-slate-600 leading-snug mt-0.5">
                        Enter the Pairing Code generated on the owner&apos;s phone/PC. No Google or
                        Gmail login needed on this device.
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-col gap-2">
                    <input
                      type="text"
                      value={pairCodeInput}
                      onChange={(e) => setPairCodeInput(e.target.value.toUpperCase())}
                      placeholder="XXXX-XXXX-XXXX-XXXX-XXXX"
                      className="w-full min-h-[42px] px-3 rounded-lg border border-emerald-300 bg-white font-mono text-[13px] font-bold tracking-wider text-center text-[#0b2e4e] placeholder:text-slate-400 placeholder:font-normal placeholder:tracking-normal focus:outline-none focus:ring-2 focus:ring-emerald-500"
                      autoCapitalize="characters"
                      autoCorrect="off"
                      spellCheck={false}
                      required
                    />
                    <input
                      type="text"
                      value={staffDeviceName}
                      onChange={(e) => setStaffDeviceName(e.target.value)}
                      placeholder="Device name (e.g., Counter Phone 2)"
                      maxLength={80}
                      className="w-full min-h-[38px] px-3 rounded-lg border border-slate-200 bg-white text-[12.5px] text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={busy || pairCodeInput.replace(/[^A-Za-z0-9]/g, '').length < 16}
                    className="min-h-[44px] px-4 rounded-xl bg-emerald-700 text-white font-mono text-[12.5px] font-bold flex items-center justify-center gap-2 hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
                  >
                    <Link2 size={16} />
                    <span>{busy ? 'Connecting...' : 'Connect Without Google Login'}</span>
                  </button>
                </form>
              )}

              <div className="flex items-center gap-2 text-[11px] font-mono text-slate-400 uppercase">
                <div className="flex-1 h-px bg-slate-200" />
                <span>OR (Store Owner Only)</span>
                <div className="flex-1 h-px bg-slate-200" />
              </div>

              <div className="p-3.5 rounded-xl bg-secondary-container/40 border border-secondary/30 flex flex-col gap-2">
                <div className="font-bold text-[13px] text-primary">
                  Owner Cloud Setup (Main Phone / Laptop)
                </div>
                <p className="text-[11.5px] text-on-surface-variant leading-relaxed">
                  Sign in with Google <strong>only on your main private device</strong> to own the
                  cloud store and generate no-Gmail pairing codes for other phones.
                </p>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleAction(onSignIn)}
                  className="min-h-[44px] px-4 rounded-xl bg-primary text-on-primary font-mono text-[12.5px] font-bold flex items-center justify-center gap-2 hover:opacity-95 disabled:opacity-60 cursor-pointer"
                >
                  <span className="material-symbols-outlined text-[19px]">login</span>
                  <span>{busy ? 'Signing in...' : 'Sign in with Google (Owner)'}</span>
                </button>
              </div>

              <PWAInstallButton variant="card" />

              <div className="pt-2 border-t border-outline-variant/40 flex flex-col gap-2">
                <div className="font-mono text-[11px] font-bold text-on-surface-variant uppercase">
                  Local Browser Options (Without Login)
                </div>
                {hasDemoItems && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleAction(() => onClearDemo(false), true)}
                    className="min-h-[40px] px-3 rounded-lg border border-outline-variant bg-surface-container-low font-mono text-[12px] font-semibold text-primary hover:bg-surface-container cursor-pointer"
                  >
                    Remove Sample Demo Medicines (Keep My Added Items)
                  </button>
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleAction(() => onClearDemo(true), true)}
                  className="min-h-[40px] px-3 rounded-lg border border-error/40 bg-error-container/30 font-mono text-[12px] font-semibold text-error hover:bg-error-container/50 cursor-pointer"
                >
                  Clear All Demo Data (Start Blank Catalog)
                </button>
              </div>
            </>
          ) : needsInitialSetup || (isOwnerSignedIn && cloudStoreExists === false) ? (
            <>
              <div className="p-3 rounded-xl bg-surface-container-low border border-outline-variant/60 flex items-center gap-2.5">
                <span className="material-symbols-outlined text-[22px] text-secondary">
                  verified_user
                </span>
                <div className="min-w-0">
                  <div className="text-[13px] font-bold text-primary truncate">
                    Signed in as {user.displayName || user.email}
                  </div>
                  <div className="font-mono text-[11px] text-on-surface-variant truncate">
                    {user.email}
                  </div>
                </div>
              </div>

              <p className="text-[13px] text-on-surface-variant leading-relaxed">
                Choose how to initialize your cloud pharmacy database. Once initialized, demo data
                will never overwrite your real stock again:
              </p>

              <div className="flex flex-col gap-2.5">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleAction(() => onInitializeStore('fresh'), true)}
                  className="p-3.5 rounded-xl bg-primary text-on-primary text-left flex items-center justify-between gap-3 hover:opacity-95 disabled:opacity-60 cursor-pointer"
                >
                  <div>
                    <div className="font-bold text-[14px]">Start Fresh (No Demo Data)</div>
                    <div className="font-mono text-[11px] opacity-85">
                      Blank stock catalog — add your real items via GRN or PDF/Photo bill upload.
                    </div>
                  </div>
                  <span className="material-symbols-outlined text-[22px] shrink-0">
                    arrow_forward
                  </span>
                </button>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleAction(() => onInitializeStore('import'), true)}
                  className="p-3.5 rounded-xl border border-outline-variant bg-surface-container-low text-left flex items-center justify-between gap-3 hover:bg-surface-container disabled:opacity-60 cursor-pointer"
                >
                  <div>
                    <div className="font-bold text-[14px] text-primary">
                      Save Current Stock to Cloud
                    </div>
                    <div className="font-mono text-[11px] text-on-surface-variant">
                      Upload current items visible on screen to your cloud account.
                    </div>
                  </div>
                  <span className="material-symbols-outlined text-[22px] text-primary shrink-0">
                    cloud_upload
                  </span>
                </button>
              </div>
            </>
          ) : (
            /* === OWNER SIGNED-IN DASHBOARD === */
            <>
              <div className="p-3.5 rounded-xl bg-secondary-container/40 border border-secondary/30 flex flex-col gap-2.5">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="material-symbols-outlined text-[24px] text-secondary shrink-0">
                      {cloudSyncState?.status === 'offline'
                        ? 'cloud_queue'
                        : cloudSyncState?.status === 'syncing' || cloudLoading
                        ? 'cloud_sync'
                        : 'cloud_done'}
                    </span>
                    <div className="min-w-0">
                      <div className="text-[13px] font-bold text-primary">
                        {cloudSyncState?.status === 'offline'
                          ? 'Offline Cache Ready — Bills Save Locally'
                          : cloudSyncState?.status === 'syncing' || cloudLoading
                          ? 'Background Syncing...'
                          : cloudSyncState?.status === 'error'
                          ? 'Local Cache Active (Cloud Reconnecting)'
                          : 'Live Multi-Device Sync Active'}
                      </div>
                      <div className="font-mono text-[11px] text-on-surface-variant truncate">
                        Owner: {user.email}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {onForceSync && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleAction(onForceSync)}
                        className="px-2.5 py-1.5 rounded-lg bg-[#0b2e4e] text-white font-mono text-[11px] font-bold flex items-center gap-1 hover:bg-[#123d63] disabled:opacity-50 cursor-pointer"
                        title="Flush pending local bills & reconnect"
                      >
                        <RefreshCw size={12} className={busy ? 'animate-spin' : ''} />
                        <span>Sync</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleAction(onSignOut, true)}
                      className="px-2.5 py-1.5 rounded-lg border border-outline-variant bg-surface-container-lowest font-mono text-[11px] font-bold text-on-surface hover:bg-surface-container cursor-pointer shrink-0"
                    >
                      Sign Out
                    </button>
                  </div>
                </div>
                {cloudSyncState?.message && (
                  <div className="text-[11px] font-mono text-slate-600 bg-white/70 px-2.5 py-1.5 rounded-lg border border-slate-200/80">
                    {cloudSyncState.message}
                  </div>
                )}
              </div>

              {/* Pair Staff / 2nd Phone WITHOUT Gmail */}
              {onCreatePairing && (
                <div className="p-3.5 rounded-xl border border-emerald-200 bg-emerald-50/70 flex flex-col gap-3">
                  <div className="flex items-start gap-2.5">
                    <div className="w-9 h-9 rounded-xl bg-emerald-700 text-white flex items-center justify-center shrink-0">
                      <KeyRound size={18} />
                    </div>
                    <div className="min-w-0">
                      <div className="text-[13.5px] font-bold text-[#0b2e4e]">
                        Pair 2nd Phone / Staff (No Gmail Needed)
                      </div>
                      <div className="text-[11.5px] text-slate-600 mt-0.5 leading-snug">
                        Share a private pairing link or code with your staff phone so it syncs live
                        with your store <strong>without signing into your Gmail</strong>.
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_auto] gap-2">
                    <input
                      type="text"
                      value={newPairLabel}
                      onChange={(e) => setNewPairLabel(e.target.value)}
                      placeholder="Label (e.g. Counter Phone 2)"
                      maxLength={80}
                      className="min-h-[38px] px-2.5 rounded-lg border border-emerald-300 bg-white text-[12px] text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    />
                    <select
                      value={newPairHours}
                      onChange={(e) => setNewPairHours(Number(e.target.value))}
                      className="min-h-[38px] px-2 rounded-lg border border-emerald-300 bg-white font-mono text-[11.5px] font-semibold text-slate-700"
                    >
                      <option value={1}>Valid 1 hr</option>
                      <option value={24}>Valid 24 hrs</option>
                      <option value={168}>Valid 7 days</option>
                    </select>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleCreatePairingClick}
                      className="min-h-[38px] px-3 rounded-lg bg-emerald-700 text-white font-mono text-[11.5px] font-bold hover:bg-emerald-800 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                    >
                      + Create Code
                    </button>
                  </div>

                  {justCreatedPairing && (
                    <div className="p-2.5 rounded-lg bg-white border border-emerald-300 flex flex-col gap-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold text-emerald-800">
                          New Pairing Code ({justCreatedPairing.label})
                        </span>
                        <span className="font-mono text-[10px] text-slate-500">
                          {formatExpiryShort(justCreatedPairing.expiresAtMs)}
                        </span>
                      </div>
                      <div className="px-2.5 py-2 rounded-md bg-slate-50 border border-slate-200 font-mono text-[13px] font-bold tracking-wider text-center text-[#0b2e4e] select-all">
                        {formatPairingCode(justCreatedPairing.id)}
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            void copyText(
                              formatPairingCode(justCreatedPairing.id),
                              `code-${justCreatedPairing.id}`
                            )
                          }
                          className="min-h-[34px] px-2.5 rounded-lg border border-slate-200 bg-white font-mono text-[11px] font-bold text-slate-700 flex items-center justify-center gap-1 cursor-pointer hover:bg-slate-50"
                        >
                          {copiedId === `code-${justCreatedPairing.id}` ? (
                            <Check size={13} className="text-emerald-600" />
                          ) : (
                            <Copy size={13} />
                          )}
                          <span>
                            {copiedId === `code-${justCreatedPairing.id}` ? 'Copied!' : 'Copy Code'}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void copyText(
                              buildPairShareUrl(justCreatedPairing.id),
                              `link-${justCreatedPairing.id}`
                            )
                          }
                          className="min-h-[34px] px-2.5 rounded-lg bg-[#0b2e4e] text-white font-mono text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer hover:bg-[#123d63]"
                        >
                          {copiedId === `link-${justCreatedPairing.id}` ? (
                            <Check size={13} />
                          ) : (
                            <Link2 size={13} />
                          )}
                          <span>
                            {copiedId === `link-${justCreatedPairing.id}` ? 'Link Copied' : 'Copy Link'}
                          </span>
                        </button>
                      </div>
                    </div>
                  )}

                  {pairings.length > 0 && (
                    <div className="flex flex-col gap-1.5">
                      <div className="font-mono text-[10.5px] font-bold text-slate-600 uppercase">
                        Active Pairing Codes ({pairings.length})
                      </div>
                      {pairings.map((p) => (
                        <div
                          key={p.id}
                          className="px-2.5 py-2 rounded-lg bg-white border border-slate-200 flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="text-[11.5px] font-bold text-slate-800 truncate">
                              {p.label}{' '}
                              <span className="font-mono font-normal text-[10.5px] text-slate-500">
                                · {formatExpiryShort(p.expiresAtMs)}
                              </span>
                            </div>
                            <div className="font-mono text-[10.5px] text-slate-500 truncate">
                              {formatPairingCode(p.id)}
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                void copyText(buildPairShareUrl(p.id), `row-${p.id}`)
                              }
                              className="px-2 py-1 rounded-md border border-slate-200 font-mono text-[10px] font-bold text-[#0b2e4e] hover:bg-slate-50 cursor-pointer"
                            >
                              {copiedId === `row-${p.id}` ? 'Copied' : 'Link'}
                            </button>
                            {onRevokePairing && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  handleAction(async () => {
                                    await onRevokePairing(p.id);
                                    if (justCreatedPairing?.id === p.id) {
                                      setJustCreatedPairing(null);
                                    }
                                  })
                                }
                                className="px-2 py-1 rounded-md bg-red-50 text-red-700 font-mono text-[10px] font-bold hover:bg-red-100 cursor-pointer"
                              >
                                Revoke
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {pairedMembers.length > 0 && (
                    <div className="flex flex-col gap-1.5 pt-1 border-t border-emerald-200/80">
                      <div className="font-mono text-[10.5px] font-bold text-emerald-900 uppercase">
                        Paired No-Gmail Devices ({pairedMembers.length})
                      </div>
                      {pairedMembers.map((m) => (
                        <div
                          key={m.id}
                          className="px-2.5 py-2 rounded-lg bg-white border border-emerald-200 flex items-center justify-between gap-2"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <Smartphone size={15} className="text-emerald-700 shrink-0" />
                            <div className="min-w-0">
                              <div className="text-[12px] font-bold text-slate-900 truncate">
                                {m.deviceName}
                              </div>
                              <div className="text-[10.5px] text-slate-500 truncate">
                                Paired without Google · Staff Access
                              </div>
                            </div>
                          </div>
                          {onRevokeMember && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleAction(() => onRevokeMember(m.memberUid))}
                              className="px-2.5 py-1.5 rounded-lg border border-red-200 bg-red-50 text-red-700 font-mono text-[10.5px] font-bold flex items-center gap-1 hover:bg-red-100 shrink-0 cursor-pointer"
                            >
                              <UserX size={12} />
                              <span>Revoke</span>
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <PWAInstallButton variant="card" />

              {/* Connected Devices List */}
              <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                  <span className="font-mono text-[11px] font-bold text-[#0b2e4e] uppercase">
                    Active Sessions ({connectedDevices.length})
                  </span>
                  <span className="text-[11px] text-emerald-700 font-semibold">
                    Real-time sync on
                  </span>
                </div>
                {connectedDevices.length === 0 ? (
                  <div className="p-3 text-[12px] text-slate-500">
                    Registering this device session...
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {connectedDevices.map((dev) => {
                      const isThis = dev.id === currentDeviceId;
                      const IconComp =
                        dev.platform === 'mobile' || dev.platform === 'pwa'
                          ? Smartphone
                          : dev.platform === 'tablet'
                          ? Tablet
                          : Laptop;
                      return (
                        <div
                          key={dev.id}
                          className="px-3.5 py-2.5 flex items-center justify-between gap-2.5"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div
                              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                                isThis
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : 'bg-slate-100 text-slate-600'
                              }`}
                            >
                              <IconComp size={18} />
                            </div>
                            <div className="min-w-0">
                              <div className="text-[12.5px] font-bold text-slate-900 truncate flex items-center gap-1.5">
                                <span className="truncate">{dev.deviceName}</span>
                                {isThis && (
                                  <span className="text-[10px] font-bold text-emerald-700 shrink-0">
                                    (This Device)
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-slate-500 truncate">
                                {formatDeviceLastSeen(dev.lastSeenMs)} · View:{' '}
                                <span className="uppercase font-mono">{dev.uiMode}</span>
                              </div>
                            </div>
                          </div>
                          {!isThis && onRemoveDevice && (
                            <button
                              type="button"
                              onClick={() => handleAction(() => onRemoveDevice(dev.id))}
                              className="min-w-[34px] min-h-[34px] rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 flex items-center justify-center shrink-0 cursor-pointer"
                              title="Remove device from list"
                              aria-label={`Remove ${dev.deviceName}`}
                            >
                              <Trash2 size={15} />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="pt-2 border-t border-outline-variant/40 flex flex-col gap-2">
                <div className="font-mono text-[11px] font-bold text-on-surface-variant uppercase">
                  Data Cleanup Controls (Owner Only)
                </div>
                {hasDemoItems && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleAction(() => onClearDemo(false), true)}
                    className="min-h-[40px] px-3 rounded-lg border border-outline-variant bg-surface-container-low font-mono text-[12px] font-semibold text-primary hover:bg-surface-container cursor-pointer"
                  >
                    {busy ? 'Working...' : 'Remove Demo Sample Medicines (Keep My Added Stock)'}
                  </button>
                )}

                {!confirmWipeAll ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setConfirmWipeAll(true)}
                    className="min-h-[40px] px-3 rounded-lg border border-error/40 bg-error-container/20 font-mono text-[12px] font-semibold text-error hover:bg-error-container/40 cursor-pointer"
                  >
                    Clear Entire Cloud Store (Start 100% Blank)
                  </button>
                ) : (
                  <div className="p-3 rounded-lg bg-error-container/40 border border-error/40 flex flex-col gap-2">
                    <div className="font-mono text-[11px] font-bold text-error">
                      Are you sure? This deletes all medicines, batches, customers (except Walk-in),
                      H1 records &amp; stockists from cloud.
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setConfirmWipeAll(false)}
                        className="min-h-[38px] rounded-lg border border-outline-variant bg-surface-container-lowest font-mono text-[11px] font-bold cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleAction(() => onClearDemo(true), true)}
                        className="min-h-[38px] rounded-lg bg-error text-on-error font-mono text-[11px] font-bold cursor-pointer"
                      >
                        {busy ? 'Clearing...' : 'Yes, Start Blank'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}

          {anonDisabledHelp && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 text-[12px] leading-relaxed flex flex-col gap-1.5">
              <div className="font-bold">
                One-time setup needed in Firebase Console (Anonymous Sign-In)
              </div>
              <ol className="list-decimal list-inside space-y-1 text-[11.5px]">
                <li>
                  Open Firebase Console for project{' '}
                  <code className="font-mono bg-amber-100 px-1 rounded">
                    gen-lang-client-0796620463
                  </code>
                </li>
                <li>
                  Go to <strong>Authentication → Sign-in method</strong> and enable{' '}
                  <strong>Anonymous</strong>
                </li>
                <li>Come back here and tap Connect again.</li>
              </ol>
            </div>
          )}

          {errMsg && (
            <div className="px-3 py-2 rounded-lg bg-error-container text-on-error-container font-mono text-[11px] font-semibold">
              {errMsg}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
