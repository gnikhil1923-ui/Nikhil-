import React, { useEffect, useState } from 'react';
import { SettingsSectionId, TabId } from '../types/pharmacy';
import { PWAInstallButton } from './PWAInstallButton';
import { useMobileKeyboard } from '../hooks/useMobileKeyboard';

interface BottomNavProps {
  activeTab: TabId;
  onSelectTab: (tab: TabId) => void;
  onOpenSettings: (section?: SettingsSectionId | null) => void;
  onOpenExpiryWatch: () => void;
  onOpenScanner?: () => void;
  onOpenRxScanner?: () => void;
  cloudUserEmail?: string | null;
  onOpenCloudSync?: () => void;
  expiryAlertCount?: number;
  isMobileApp?: boolean;
  uiMode?: 'auto' | 'mobile' | 'desktop';
  onChangeUiMode?: (mode: 'auto' | 'mobile' | 'desktop') => void;
  connectedDevicesCount?: number;
}

const NAV_ITEMS: { id: TabId; label: string; icon: string }[] = [
  { id: 'home', label: 'Home', icon: 'home' },
  { id: 'pos-billing', label: 'Sale', icon: 'point_of_sale' },
  { id: 'medicine-and-stock', label: 'Stock', icon: 'medication' },
  { id: 'purchased', label: 'Purchase', icon: 'local_shipping' },
];

const SETTINGS_MENU_ITEMS: {
  section: SettingsSectionId;
  label: string;
  icon: string;
}[] = [
  { section: 'invoice', label: 'Invoice & Store Details', icon: 'receipt_long' },
  { section: 'sales', label: 'Sales & Billing Rules', icon: 'tune' },
  { section: 'thermal', label: 'Thermal Printer Setup', icon: 'print' },
  { section: 'prefixes', label: 'Prefixes & Series', icon: 'tag' },
  { section: 'account', label: 'Account & Backup', icon: 'person' },
];

export const BottomNav: React.FC<BottomNavProps> = ({
  activeTab,
  onSelectTab,
  onOpenSettings,
  onOpenExpiryWatch,
  onOpenScanner,
  onOpenRxScanner,
  cloudUserEmail = null,
  onOpenCloudSync,
  expiryAlertCount = 0,
  isMobileApp = false,
  uiMode = 'auto',
  onChangeUiMode,
  connectedDevicesCount = 0,
}) => {
  const [moreOpen, setMoreOpen] = useState(false);
  const { isKeyboardOpen } = useMobileKeyboard(isMobileApp);

  useEffect(() => {
    if (!moreOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMoreOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [moreOpen]);

  const isMoreActive =
    activeTab === 'doctor-and-party-ledger' ||
    activeTab === 'reports' ||
    activeTab === 'expiry-returns' ||
    activeTab === 'stock-audit' ||
    activeTab === 'drug-safety' ||
    activeTab === 'price-alerts' ||
    activeTab === 'activity-log' ||
    activeTab === 'settings';

  return (
    <>
      {moreOpen && (
        <div
          onClick={() => setMoreOpen(false)}
          className={`no-print ${isMobileApp ? '' : 'md:hidden'} fixed inset-0 z-40 bg-slate-900/45`}
          aria-hidden="true"
        />
      )}

      {moreOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="More Options Menu"
          className={`no-print ${
            isMobileApp ? 'max-w-[480px] mx-auto border-x' : 'md:hidden'
          } fixed bottom-14 left-0 right-0 z-50 rounded-t-3xl bg-white border-t border-slate-200 shadow-2xl max-h-[78vh] flex flex-col overflow-hidden`}
        >
          {/* Sheet Drag Handle & Header */}
          <div className="px-4 pt-2.5 pb-2 border-b border-slate-100 shrink-0">
            <div className="w-10 h-1 rounded-full bg-slate-300 mx-auto mb-2" aria-hidden="true" />
            <div className="flex items-center justify-between">
              <span className="text-[14px] font-extrabold text-[#0b2e4e]">More Options</span>
              <button
                type="button"
                onClick={() => setMoreOpen(false)}
                aria-label="Close more menu"
                className="min-h-[38px] min-w-[38px] rounded-xl text-slate-500 hover:bg-slate-100 flex items-center justify-center cursor-pointer"
              >
                <span className="material-symbols-outlined text-[20px]">close</span>
              </button>
            </div>
          </div>

          {/* Scrollable Sheet Content */}
          <div className="overflow-y-auto px-3 py-3 flex flex-col gap-4 pb-5">
            <PWAInstallButton variant="card" />

            {/* Registers & Tools */}
            <div>
              <div className="px-2 pb-1.5 font-mono text-[10.5px] font-bold uppercase tracking-wider text-slate-400">
                Bills, Registers &amp; Reports
              </div>
              <div className="divide-y divide-slate-100">
                <button
                  type="button"
                  onClick={() => {
                    setMoreOpen(false);
                    onSelectTab('sales');
                  }}
                  className={`w-full min-h-[48px] px-2.5 py-2 rounded-xl text-left flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                    activeTab === 'sales'
                      ? 'bg-[#0b2e4e]/8 text-[#0b2e4e]'
                      : 'text-slate-800 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="material-symbols-outlined text-[20px] shrink-0">
                      receipt_long
                    </span>
                    <div className="min-w-0">
                      <div className="text-[13.5px] font-semibold truncate">
                        Sales History &amp; Returns
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">
                        All bills, reprints &amp; Credit Notes
                      </div>
                    </div>
                  </div>
                  <span className="material-symbols-outlined text-[18px] text-slate-400 shrink-0">
                    chevron_right
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setMoreOpen(false);
                    onSelectTab('doctor-and-party-ledger');
                  }}
                  className={`w-full min-h-[46px] px-2.5 py-2 rounded-xl text-left flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                    activeTab === 'doctor-and-party-ledger'
                      ? 'bg-[#0b2e4e]/8 text-[#0b2e4e]'
                      : 'text-slate-800 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="material-symbols-outlined text-[20px] shrink-0">
                      groups_2
                    </span>
                    <div className="min-w-0">
                      <div className="text-[13.5px] font-semibold truncate">
                        Party &amp; Doctor Ledger
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">
                        Customer Khata &amp; Sch H1 Register
                      </div>
                    </div>
                  </div>
                  <span className="material-symbols-outlined text-[18px] text-slate-400 shrink-0">
                    chevron_right
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setMoreOpen(false);
                    onSelectTab('reports');
                  }}
                  className={`w-full min-h-[46px] px-2.5 py-2 rounded-xl text-left flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                    activeTab === 'reports'
                      ? 'bg-[#0b2e4e]/8 text-[#0b2e4e]'
                      : 'text-slate-800 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="material-symbols-outlined text-[20px] shrink-0">
                      analytics
                    </span>
                    <div className="min-w-0">
                      <div className="text-[13.5px] font-semibold truncate">
                        GST &amp; Cashbook (Galla)
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">
                        GSTR-1/2/3B &amp; Daily Counter Cash
                      </div>
                    </div>
                  </div>
                  <span className="material-symbols-outlined text-[18px] text-slate-400 shrink-0">
                    chevron_right
                  </span>
                </button>

                {(
                  [
                    {
                      id: 'expiry-returns' as TabId,
                      label: 'Expiry Returns & Claims',
                      sub: 'Distributor return sheet & claim status',
                      icon: 'assignment_return',
                    },
                    {
                      id: 'stock-audit' as TabId,
                      label: 'Stock Audit & Rack Tally',
                      sub: 'Rack-wise physical count milayein',
                      icon: 'fact_check',
                    },
                    {
                      id: 'drug-safety' as TabId,
                      label: 'Salt Safety & Interaction',
                      sub: 'Duplicate salt & combo check',
                      icon: 'health_and_safety',
                    },
                    {
                      id: 'price-alerts' as TabId,
                      label: 'Margins & Dead Stock',
                      sub: 'Loss alerts & better-margin swaps',
                      icon: 'monitoring',
                    },
                    {
                      id: 'activity-log' as TabId,
                      label: 'Activity & Audit Log',
                      sub: 'Store actions & staff timeline',
                      icon: 'history',
                    },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setMoreOpen(false);
                      onSelectTab(item.id);
                    }}
                    className={`w-full min-h-[46px] px-2.5 py-2 rounded-xl text-left flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                      activeTab === item.id
                        ? 'bg-[#0b2e4e]/8 text-[#0b2e4e]'
                        : 'text-slate-800 hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="material-symbols-outlined text-[20px] text-[#006763] shrink-0">
                        {item.icon}
                      </span>
                      <div className="min-w-0">
                        <div className="text-[13.5px] font-semibold truncate">{item.label}</div>
                        <div className="text-[11px] text-slate-500 truncate">{item.sub}</div>
                      </div>
                    </div>
                    <span className="material-symbols-outlined text-[18px] text-slate-400 shrink-0">
                      chevron_right
                    </span>
                  </button>
                ))}

                <button
                  type="button"
                  onClick={() => {
                    setMoreOpen(false);
                    onOpenExpiryWatch();
                  }}
                  className="w-full min-h-[46px] px-2.5 py-2 rounded-xl text-left flex items-center justify-between gap-2 text-slate-800 hover:bg-slate-50 cursor-pointer transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="material-symbols-outlined text-[20px] text-red-600 shrink-0">
                      event_busy
                    </span>
                    <div className="min-w-0">
                      <div className="text-[13.5px] font-semibold truncate">Expiry Watch</div>
                      <div className="text-[11px] text-slate-500 truncate">
                        Expired, 1M / 3M / 6M stock
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {expiryAlertCount > 0 && (
                      <span className="font-mono text-[11px] font-bold text-red-600 tabular-nums">
                        {expiryAlertCount}
                      </span>
                    )}
                    <span className="material-symbols-outlined text-[18px] text-slate-400">
                      chevron_right
                    </span>
                  </div>
                </button>

                {onOpenScanner && (
                  <button
                    type="button"
                    onClick={() => {
                      setMoreOpen(false);
                      onOpenScanner();
                    }}
                    className="w-full min-h-[46px] px-2.5 py-2 rounded-xl text-left flex items-center justify-between gap-2 text-slate-800 hover:bg-slate-50 cursor-pointer transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="material-symbols-outlined text-[20px] text-[#0b2e4e] shrink-0">
                        qr_code_scanner
                      </span>
                      <div className="min-w-0">
                        <div className="text-[13.5px] font-semibold truncate">
                          Barcode / Rx Scanner
                        </div>
                        <div className="text-[11px] text-slate-500 truncate">
                          Scan medicine strip or QR
                        </div>
                      </div>
                    </div>
                    <span className="material-symbols-outlined text-[18px] text-slate-400 shrink-0">
                      chevron_right
                    </span>
                  </button>
                )}

                {onOpenRxScanner && (
                  <button
                    type="button"
                    onClick={() => {
                      setMoreOpen(false);
                      onOpenRxScanner();
                    }}
                    className="w-full min-h-[46px] px-2.5 py-2 rounded-xl text-left flex items-center justify-between gap-2 text-slate-800 hover:bg-[#E6F3F1]/60 cursor-pointer transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="material-symbols-outlined text-[20px] text-[#006763] shrink-0">
                        document_scanner
                      </span>
                      <div className="min-w-0">
                        <div className="text-[13.5px] font-semibold truncate text-[#003734]">
                          AI Prescription Reader (Rx)
                        </div>
                        <div className="text-[11px] text-slate-500 truncate">
                          Parcha photo se dawai &amp; stock check karein
                        </div>
                      </div>
                    </div>
                    <span className="material-symbols-outlined text-[18px] text-slate-400 shrink-0">
                      chevron_right
                    </span>
                  </button>
                )}
              </div>
            </div>

            {/* Cloud Sync */}
            {onOpenCloudSync && (
              <div>
                <div className="px-2 pb-1.5 font-mono text-[10.5px] font-bold uppercase tracking-wider text-slate-400">
                  Cloud Sync
                </div>
                <div className="divide-y divide-slate-100">
                  <button
                    type="button"
                    onClick={() => {
                      setMoreOpen(false);
                      onOpenCloudSync();
                    }}
                    className="w-full min-h-[46px] px-2.5 py-2 rounded-xl text-left flex items-center justify-between gap-2 text-slate-800 hover:bg-slate-50 cursor-pointer transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className={`material-symbols-outlined text-[20px] shrink-0 ${
                          cloudUserEmail ? 'text-emerald-700' : 'text-slate-500'
                        }`}
                      >
                        {cloudUserEmail ? 'cloud_done' : 'cloud_off'}
                      </span>
                      <div className="min-w-0">
                        <div className="text-[13.5px] font-semibold truncate">
                          {cloudUserEmail
                            ? connectedDevicesCount > 1
                              ? `Cloud Sync (${connectedDevicesCount} Devices)`
                              : 'Cloud Sync Active'
                            : 'Cloud Login & Sync'}
                        </div>
                        <div className="text-[11px] text-slate-500 truncate">
                          {cloudUserEmail || 'Back up & sync across 2 devices'}
                        </div>
                      </div>
                    </div>
                    <span className="material-symbols-outlined text-[18px] text-slate-400 shrink-0">
                      chevron_right
                    </span>
                  </button>

                  {onChangeUiMode && (
                    <div className="px-2.5 py-2.5 flex items-center justify-between gap-2">
                      <div>
                        <div className="text-[13px] font-semibold text-slate-800">
                          App Interface Mode
                        </div>
                        <div className="text-[11px] text-slate-500">
                          Switch between Mobile App &amp; Desktop ERP
                        </div>
                      </div>
                      <div className="flex items-center gap-1 bg-slate-100 rounded-xl p-0.5 shrink-0">
                        {(['auto', 'mobile', 'desktop'] as const).map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => {
                              onChangeUiMode(m);
                              setMoreOpen(false);
                            }}
                            className={`px-2.5 py-1.5 rounded-lg text-[10.5px] font-bold uppercase cursor-pointer ${
                              uiMode === m
                                ? 'bg-[#0b2e4e] text-white'
                                : 'text-slate-600'
                            }`}
                          >
                            {m}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Settings */}
            <div>
              <div className="px-2 pb-1.5 flex items-center justify-between">
                <span className="font-mono text-[10.5px] font-bold uppercase tracking-wider text-slate-400">
                  Settings
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setMoreOpen(false);
                    onOpenSettings(null);
                  }}
                  className="font-mono text-[11px] font-semibold text-[#0b2e4e] hover:underline cursor-pointer"
                >
                  Open All
                </button>
              </div>
              <div className="divide-y divide-slate-100">
                {SETTINGS_MENU_ITEMS.map((item) => (
                  <button
                    key={item.section}
                    type="button"
                    onClick={() => {
                      setMoreOpen(false);
                      onOpenSettings(item.section);
                    }}
                    className="w-full min-h-[44px] px-2.5 py-2 rounded-xl text-left flex items-center justify-between gap-2.5 text-slate-700 hover:bg-slate-50 cursor-pointer transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="material-symbols-outlined text-[19px] text-slate-500 shrink-0">
                        {item.icon}
                      </span>
                      <span className="text-[13px] font-semibold truncate">{item.label}</span>
                    </div>
                    <span className="material-symbols-outlined text-[18px] text-slate-400 shrink-0">
                      chevron_right
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {!isKeyboardOpen && (
      <nav
        aria-label="Mobile bottom navigation"
        className={`no-print ${
          isMobileApp ? 'max-w-[480px] mx-auto border-x' : 'md:hidden'
        } fixed bottom-0 left-0 right-0 z-40 pb-safe bg-white md:bg-white/95 md:backdrop-blur-md border-t border-slate-200/80 shadow-[0_-2px_12px_rgba(15,23,42,0.05)]`}
      >
        <div className="grid grid-cols-5 items-center h-14 px-1">
          {NAV_ITEMS.map((item) => {
            const isActive =
              (activeTab === item.id ||
                (item.id === 'pos-billing' && activeTab === 'sales')) &&
              !moreOpen;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  onSelectTab(item.id);
                }}
                aria-current={isActive ? 'page' : undefined}
                className={`flex flex-col items-center justify-center min-h-[44px] w-full transition-colors cursor-pointer ${
                  isActive ? 'text-[#0b2e4e] font-bold' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <span
                  className={`w-10 h-6 flex items-center justify-center rounded-lg transition-colors ${
                    isActive ? 'bg-[#0b2e4e]/10 text-[#0b2e4e]' : ''
                  }`}
                >
                  <span className="material-symbols-outlined text-[19px]">{item.icon}</span>
                </span>
                <span className="text-[10.5px] leading-tight mt-0.5 whitespace-nowrap">
                  {item.label}
                </span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => setMoreOpen((o) => !o)}
            aria-expanded={moreOpen}
            className={`relative flex flex-col items-center justify-center min-h-[44px] w-full transition-colors cursor-pointer ${
              isMoreActive || moreOpen
                ? 'text-[#0b2e4e] font-bold'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <span
              className={`relative w-10 h-6 flex items-center justify-center rounded-lg transition-colors ${
                isMoreActive || moreOpen ? 'bg-[#0b2e4e]/10 text-[#0b2e4e]' : ''
              }`}
            >
              <span className="material-symbols-outlined text-[19px]">
                {moreOpen ? 'close' : 'apps'}
              </span>
              {expiryAlertCount > 0 && !moreOpen && (
                <span
                  aria-hidden="true"
                  className="absolute top-0.5 right-1.5 w-1.5 h-1.5 rounded-full bg-red-500"
                />
              )}
            </span>
            <span className="text-[10.5px] leading-tight mt-0.5 whitespace-nowrap">More</span>
          </button>
        </div>
      </nav>
      )}
    </>
  );
};
