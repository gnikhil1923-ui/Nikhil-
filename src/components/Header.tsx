import React, { useEffect, useState } from 'react';
import { PHARMACY_LOGO_URL } from '../data/mockPharmacyData';
import { CloudSyncStatus } from '../services/pharmacyCloud';
import { SettingsSectionId, TabId } from '../types/pharmacy';
import { PWAInstallButton } from './PWAInstallButton';

interface HeaderProps {
  activeTab: TabId;
  onSelectTab: (tab: TabId) => void;
  onOpenSettings: (section?: SettingsSectionId | null) => void;
  canGoBack?: boolean;
  onGoBack?: () => void;
  expiryAlertCount: number;
  onOpenExpiryWatch: () => void;
  onOpenScanner: () => void;
  onOpenRxScanner?: () => void;
  cloudUserEmail: string | null;
  cloudSyncStatus?: CloudSyncStatus;
  onOpenCloudSync: () => void;
  storeDlNo?: string;
  storeName?: string;
  onOpenCreateLedger?: () => void;
  onOpenSaltFinder?: () => void;
  isMobileApp?: boolean;
  uiMode?: 'auto' | 'mobile' | 'desktop';
  onChangeUiMode?: (mode: 'auto' | 'mobile' | 'desktop') => void;
  connectedDevicesCount?: number;
  onOpenQuickFinder?: () => void;
}

const PRIMARY_TABS: { id: TabId; label: string; icon: string }[] = [
  { id: 'home', label: 'Home', icon: 'home' },
  { id: 'sales', label: 'Sales', icon: 'receipt_long' },
  { id: 'medicine-and-stock', label: 'Stock', icon: 'medication' },
  { id: 'purchased', label: 'Purchase', icon: 'local_shipping' },
];

const DRAWER_SECONDARY_TABS: { id: TabId; label: string; sub: string; icon: string }[] = [
  {
    id: 'doctor-and-party-ledger',
    label: 'Credit Ledger',
    sub: 'Customer & doctor balances',
    icon: 'groups_2',
  },
  {
    id: 'monthly-analytics',
    label: 'Monthly Profit & Graphs',
    sub: 'Monthly sales, profit & purchases',
    icon: 'trending_up',
  },
  {
    id: 'reports',
    label: 'Cash & GST Reports',
    sub: 'Daily cash drawer & tax summary',
    icon: 'analytics',
  },
  {
    id: 'expiry-returns',
    label: 'Expiry Returns',
    sub: 'Return old stock to distributor',
    icon: 'assignment_return',
  },
  {
    id: 'stock-audit',
    label: 'Stock Audit',
    sub: 'Count & match rack inventory',
    icon: 'fact_check',
  },
  {
    id: 'drug-safety',
    label: 'Drug Safety Check',
    sub: 'Check duplicate salts & interactions',
    icon: 'health_and_safety',
  },
  {
    id: 'price-alerts',
    label: 'Margin & Slow Stock',
    sub: 'Loss alerts & non-moving items',
    icon: 'monitoring',
  },
  {
    id: 'activity-log',
    label: 'Activity Log',
    sub: 'Who created or edited bills',
    icon: 'history',
  },
];

const SETTINGS_MENU_ITEMS: {
  section: SettingsSectionId;
  label: string;
  icon: string;
}[] = [
  { section: 'invoice', label: 'Shop & Bill Details', icon: 'receipt_long' },
  { section: 'sales', label: 'Billing Rules', icon: 'tune' },
  { section: 'thermal', label: 'Printer Settings', icon: 'print' },
  { section: 'prefixes', label: 'Bill Number Series', icon: 'tag' },
  { section: 'account', label: 'Account & Backup', icon: 'person' },
];

const ALL_TAB_TITLES: Record<TabId, string> = {
  home: 'Home',
  'pos-billing': 'New Bill',
  'medicine-and-stock': 'Stock',
  sales: 'Sales',
  purchased: 'Purchase',
  'doctor-and-party-ledger': 'Credit Ledger',
  reports: 'Cash & GST',
  'monthly-analytics': 'Monthly Profit',
  'expiry-returns': 'Expiry Returns',
  'stock-audit': 'Stock Audit',
  'drug-safety': 'Drug Safety',
  'price-alerts': 'Margin Alerts',
  'activity-log': 'Activity Log',
  settings: 'Settings',
};

export const Header: React.FC<HeaderProps> = ({
  activeTab,
  onSelectTab,
  onOpenSettings,
  canGoBack = false,
  onGoBack,
  expiryAlertCount,
  onOpenExpiryWatch,
  onOpenScanner,
  onOpenRxScanner,
  cloudUserEmail,
  cloudSyncStatus = 'synced',
  onOpenCloudSync,
  storeDlNo = 'UP-52/20B/21B-4921',
  storeName,
  onOpenCreateLedger,
  onOpenSaltFinder,
  isMobileApp = false,
  uiMode = 'auto',
  onChangeUiMode,
  connectedDevicesCount = 0,
  onOpenQuickFinder,
}) => {
  const [logoError, setLogoError] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);

  useEffect(() => {
    if (!drawerOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setDrawerOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [drawerOpen]);

  const currentTitle = ALL_TAB_TITLES[activeTab] ?? 'Home';

  const navigateAndClose = (tab: TabId) => {
    setDrawerOpen(false);
    onSelectTab(tab);
  };

  return (
    <>
      <header
        className={`no-print fixed top-0 left-0 right-0 z-40 pt-safe bg-white md:bg-white/95 md:backdrop-blur-md border-b border-slate-200/80 ${
          isMobileApp ? 'max-w-[480px] mx-auto border-x' : ''
        }`}
      >
        <div
          className={`mx-auto px-2.5 flex items-center justify-between gap-2 ${
            isMobileApp ? 'h-[50px]' : 'max-w-[1440px] h-14 md:h-15 md:px-5 md:gap-4'
          }`}
        >
          {/* Left: 3-Line Menu Trigger + Optional Back + Clean Brand */}
          <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0 flex-1 md:flex-initial">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open main navigation menu"
              aria-expanded={drawerOpen}
              title="Menu"
              className="relative min-h-[44px] min-w-[44px] md:min-h-[38px] md:min-w-[38px] rounded-xl text-slate-700 hover:bg-slate-100 hover:text-[#0b2e4e] flex items-center justify-center cursor-pointer shrink-0 active:scale-95 transition-colors"
            >
              <span className="material-symbols-outlined text-[24px]">menu</span>
              {expiryAlertCount > 0 && (
                <span
                  aria-hidden="true"
                  className="absolute top-2.5 right-2.5 md:top-2 md:right-2 w-2 h-2 rounded-full bg-red-500 ring-2 ring-white"
                />
              )}
            </button>

            {canGoBack && onGoBack && (
              <button
                type="button"
                onClick={onGoBack}
                aria-label="Go back (Esc or Alt+Left)"
                title="Back (Esc / Alt+←)"
                className="min-h-[38px] min-w-[38px] px-2 sm:px-2.5 rounded-xl bg-slate-100/90 hover:bg-slate-200/90 text-[#0b2e4e] text-[12px] font-bold flex items-center justify-center gap-1 cursor-pointer shrink-0 active:scale-95 transition-colors whitespace-nowrap"
              >
                <span className="material-symbols-outlined text-[18px]">arrow_back</span>
                <span className="hidden sm:inline">Back</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => onSelectTab('home')}
              className="flex items-center gap-2 min-w-0 text-left cursor-pointer"
            >
              {!logoError ? (
                <img
                  src={PHARMACY_LOGO_URL}
                  alt="Marg Pharma ERP"
                  referrerPolicy="no-referrer"
                  onError={() => setLogoError(true)}
                  className="h-7 w-auto object-contain shrink-0 rounded"
                />
              ) : (
                <div className="w-7 h-7 rounded-lg bg-[#0b2e4e] flex items-center justify-center text-white shrink-0">
                  <span className="material-symbols-outlined text-[17px]">local_pharmacy</span>
                </div>
              )}
              <div className="min-w-0 flex items-baseline gap-2">
                <span className="text-[15px] sm:text-[16px] font-extrabold text-[#0b2e4e] tracking-tight truncate">
                  {storeName?.trim() || 'Marg Pharma ERP'}
                </span>
                <span
                  className={`${
                    isMobileApp ? 'inline' : 'md:hidden'
                  } text-[11px] font-medium text-slate-500 truncate`}
                >
                  · {currentTitle}
                </span>
              </div>
            </button>
          </div>

          {/* Center: Clean Minimal Primary Tabs (Desktop only) */}
          {!isMobileApp && (
            <nav
              aria-label="Primary sections"
              className="hidden md:flex items-center gap-1 shrink-0"
            >
              {PRIMARY_TABS.map((tab) => {
                const isActive =
                  activeTab === tab.id || (tab.id === 'sales' && activeTab === 'pos-billing');
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => onSelectTab(tab.id)}
                    aria-current={isActive ? 'page' : undefined}
                    className={`relative flex items-center gap-1.5 px-3 py-2 rounded-lg text-[13px] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      isActive
                        ? 'bg-[#0b2e4e]/8 text-[#0b2e4e] font-bold'
                        : 'text-slate-600 font-medium hover:text-[#0b2e4e] hover:bg-slate-100/80'
                    }`}
                  >
                    <span className="material-symbols-outlined text-[18px]">{tab.icon}</span>
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </nav>
          )}

          {/* Right: Quiet Utility Actions */}
          <div className="flex items-center gap-1 shrink-0">
            {onOpenQuickFinder && (
              <button
                type="button"
                onClick={onOpenQuickFinder}
                title="Search anything (Ctrl+K)"
                aria-label="Quick search anything"
                className="min-h-[38px] min-w-[38px] sm:px-2.5 inline-flex items-center justify-center gap-1.5 rounded-xl text-[12px] font-semibold text-[#0b2e4e] hover:bg-slate-100 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
              >
                <span className="material-symbols-outlined text-[19px]">search</span>
                <span className="hidden xl:inline">Search</span>
              </button>
            )}
            {onChangeUiMode && (
              <button
                type="button"
                onClick={() => onChangeUiMode(isMobileApp ? 'desktop' : 'mobile')}
                title={isMobileApp ? 'Switch to desktop view' : 'Switch to mobile view'}
                aria-label={isMobileApp ? 'Switch to desktop view' : 'Switch to mobile view'}
                className="min-h-[38px] px-2.5 inline-flex items-center justify-center gap-1.5 rounded-xl text-[12px] font-bold text-[#0b2e4e] bg-slate-100/90 hover:bg-slate-200/80 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
              >
                <span className="material-symbols-outlined text-[18px]">
                  {isMobileApp ? 'desktop_windows' : 'smartphone'}
                </span>
                <span className="hidden lg:inline">
                  {isMobileApp ? 'Desktop' : 'Phone'}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={onOpenCloudSync}
              aria-label={cloudUserEmail ? `Cloud sync: ${cloudUserEmail}` : 'Cloud sync'}
              title={
                cloudUserEmail
                  ? cloudSyncStatus === 'offline'
                    ? `Saved offline (${cloudUserEmail})`
                    : cloudSyncStatus === 'syncing'
                    ? `Syncing (${cloudUserEmail})`
                    : `Synced: ${cloudUserEmail}`
                  : 'Sign in & backup'
              }
              className={`${
                isMobileApp ? 'inline-flex min-h-[40px] min-w-[40px]' : 'hidden sm:inline-flex min-h-[38px] px-2.5'
              } items-center justify-center gap-1.5 rounded-xl text-[12px] font-semibold transition-colors cursor-pointer shrink-0 whitespace-nowrap ${
                !cloudUserEmail
                  ? 'text-slate-600 hover:bg-slate-100 hover:text-[#0b2e4e]'
                  : cloudSyncStatus === 'offline'
                  ? 'text-amber-700 hover:bg-amber-50'
                  : cloudSyncStatus === 'syncing'
                  ? 'text-sky-700 hover:bg-sky-50'
                  : cloudSyncStatus === 'error'
                  ? 'text-amber-700 hover:bg-amber-50'
                  : 'text-emerald-700 hover:bg-emerald-50'
              }`}
            >
              <span className="material-symbols-outlined text-[19px]">
                {!cloudUserEmail
                  ? 'cloud_off'
                  : cloudSyncStatus === 'offline'
                  ? 'cloud_queue'
                  : cloudSyncStatus === 'syncing'
                  ? 'cloud_sync'
                  : cloudSyncStatus === 'error'
                  ? 'cloud_alert'
                  : 'cloud_done'}
              </span>
              {!isMobileApp && (
                <span className="hidden xl:inline text-[11.5px]">
                  {!cloudUserEmail
                    ? 'Backup'
                    : cloudSyncStatus === 'offline'
                    ? 'Offline'
                    : cloudSyncStatus === 'syncing'
                    ? 'Syncing...'
                    : cloudSyncStatus === 'error'
                    ? 'Local Save'
                    : connectedDevicesCount > 1
                    ? `Synced (${connectedDevicesCount})`
                    : 'Synced'}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={onOpenScanner}
              aria-label="Open scanner"
              title="Scan medicine or prescription"
              className={`flex items-center justify-center gap-1.5 rounded-xl text-[#0b2e4e] hover:bg-slate-100 active:scale-95 transition-colors cursor-pointer shrink-0 whitespace-nowrap ${
                isMobileApp
                  ? 'min-h-[42px] min-w-[42px]'
                  : 'min-h-[44px] min-w-[44px] md:min-h-[38px] md:min-w-0 md:px-3 md:rounded-lg'
              }`}
            >
              <span className="material-symbols-outlined text-[20px] md:text-[18px]">
                qr_code_scanner
              </span>
              {!isMobileApp && <span className="hidden lg:inline text-[12.5px] font-semibold">Scan</span>}
            </button>
          </div>
        </div>
      </header>

      {/* 3-Line Slide-Out Navigation Drawer */}
      {drawerOpen && (
        <div className="no-print fixed inset-0 z-50 flex">
          <div
            onClick={() => setDrawerOpen(false)}
            className="fixed inset-0 bg-slate-900/40 md:backdrop-blur-xs transition-opacity"
            aria-hidden="true"
          />

          <aside
            role="dialog"
            aria-modal="true"
            aria-label="Main Navigation Drawer"
            className="relative z-10 w-[300px] sm:w-[330px] max-w-[88vw] h-full bg-white border-r border-slate-200 shadow-2xl flex flex-col overflow-hidden"
          >
            {/* Drawer Masthead */}
            <div className="px-4 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2 pt-safe">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-[#0b2e4e] text-white flex items-center justify-center shrink-0">
                  <span className="material-symbols-outlined text-[20px]">local_pharmacy</span>
                </div>
                <div className="min-w-0">
                  <div className="text-[14.5px] font-extrabold text-[#0b2e4e] truncate">
                    {storeName?.trim() || 'Marg Pharma ERP'}
                  </div>
                  <div className="font-mono text-[10.5px] text-slate-500 truncate">
                    DL: {storeDlNo}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="Close navigation menu"
                className="min-h-[40px] min-w-[40px] rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 flex items-center justify-center cursor-pointer shrink-0"
              >
                <span className="material-symbols-outlined text-[21px]">close</span>
              </button>
            </div>

            {/* Cloud Sync Quick Control */}
            <div className="px-3 py-2.5 bg-slate-50/80 border-b border-slate-200/80 flex flex-col gap-1">
              <button
                type="button"
                onClick={() => {
                  setDrawerOpen(false);
                  onOpenCloudSync();
                }}
                className="w-full min-h-[42px] px-2.5 py-1.5 rounded-lg hover:bg-white text-left flex items-center justify-between gap-2 cursor-pointer transition-colors"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    className={`material-symbols-outlined text-[19px] shrink-0 ${
                      !cloudUserEmail
                        ? 'text-slate-500'
                        : cloudSyncStatus === 'offline' || cloudSyncStatus === 'error'
                        ? 'text-amber-600'
                        : cloudSyncStatus === 'syncing'
                        ? 'text-sky-600'
                        : 'text-emerald-700'
                    }`}
                  >
                    {!cloudUserEmail
                      ? 'cloud_off'
                      : cloudSyncStatus === 'offline'
                      ? 'cloud_queue'
                      : cloudSyncStatus === 'syncing'
                      ? 'cloud_sync'
                      : 'cloud_done'}
                  </span>
                  <div className="min-w-0">
                    <div className="text-[12.5px] font-bold text-slate-900 truncate">
                      {!cloudUserEmail
                        ? 'Cloud Backup & Sign In'
                        : cloudSyncStatus === 'offline'
                        ? 'Saved Offline'
                        : cloudSyncStatus === 'syncing'
                        ? 'Syncing...'
                        : connectedDevicesCount > 1
                        ? `Sync Active (${connectedDevicesCount} devices)`
                        : 'Sync Active'}
                    </div>
                    <div className="font-mono text-[10.5px] text-slate-500 truncate">
                      {cloudUserEmail || 'Sign in to sync across devices'}
                    </div>
                  </div>
                </div>
                <span className="material-symbols-outlined text-[17px] text-slate-400 shrink-0">
                  chevron_right
                </span>
              </button>

              {onChangeUiMode && (
                <div className="px-2.5 py-1.5 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-slate-500">
                    Layout
                  </span>
                  <div className="flex items-center gap-1 bg-white border border-slate-200 rounded-lg p-0.5">
                    {([
                      { id: 'auto', label: 'Auto' },
                      { id: 'mobile', label: 'Phone' },
                      { id: 'desktop', label: 'Desktop' },
                    ] as const).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => onChangeUiMode(m.id)}
                        className={`px-2 py-1 rounded-md text-[10.5px] font-bold cursor-pointer ${
                          uiMode === m.id
                            ? 'bg-[#0b2e4e] text-white'
                            : 'text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="px-1 pt-1">
                <PWAInstallButton variant="card" />
              </div>
            </div>

            {/* Scrollable Navigation Sections */}
            <div className="flex-1 overflow-y-auto px-3 py-3 flex flex-col gap-4">
              {/* Primary Workspace */}
              <div>
                <div className="px-2.5 pb-1.5 text-[11px] font-bold text-slate-400">
                  Main Pages
                </div>
                <div className="flex flex-col gap-0.5">
                  {PRIMARY_TABS.map((tab) => {
                    const isActive = activeTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => navigateAndClose(tab.id)}
                        className={`w-full min-h-[44px] px-3 py-2 rounded-xl text-left flex items-center gap-3 cursor-pointer transition-colors ${
                          isActive
                            ? 'bg-[#0b2e4e]/8 text-[#0b2e4e] font-bold'
                            : 'text-slate-700 font-medium hover:bg-slate-100/80'
                        }`}
                      >
                        <span className="material-symbols-outlined text-[20px] shrink-0">
                          {tab.icon}
                        </span>
                        <span className="text-[14px] truncate">{tab.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Registers, Reports & Tools */}
              <div>
                <div className="px-2.5 pb-1.5 text-[11px] font-bold text-slate-400">
                  Reports & Tools
                </div>
                <div className="flex flex-col gap-0.5">
                  {DRAWER_SECONDARY_TABS.map((item) => {
                    const isActive = activeTab === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => navigateAndClose(item.id)}
                        className={`w-full min-h-[46px] px-3 py-2 rounded-xl text-left flex items-center gap-3 cursor-pointer transition-colors ${
                          isActive
                            ? 'bg-[#0b2e4e]/8 text-[#0b2e4e] font-bold'
                            : 'text-slate-700 hover:bg-slate-100/80'
                        }`}
                      >
                        <span className="material-symbols-outlined text-[20px] shrink-0">
                          {item.icon}
                        </span>
                        <div className="min-w-0">
                          <div className="text-[13.5px] font-semibold leading-tight truncate">
                            {item.label}
                          </div>
                          <div className="text-[11px] text-slate-500 truncate mt-0.5">{item.sub}</div>
                        </div>
                      </button>
                    );
                  })}

                  <button
                    type="button"
                    onClick={() => {
                      setDrawerOpen(false);
                      onOpenExpiryWatch();
                    }}
                    className="w-full min-h-[46px] px-3 py-2 rounded-xl text-left flex items-center justify-between gap-2 text-slate-700 hover:bg-slate-100/80 cursor-pointer transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="material-symbols-outlined text-[20px] text-red-600 shrink-0">
                        event_busy
                      </span>
                      <div className="min-w-0">
                        <div className="text-[13.5px] font-semibold leading-tight truncate">
                          Expiry Watch
                        </div>
                        <div className="text-[11px] text-slate-500 truncate mt-0.5">
                          Expiring & near-expiry stock
                        </div>
                      </div>
                    </div>
                    {expiryAlertCount > 0 && (
                      <span className="font-mono text-[11px] font-bold text-red-600 tabular-nums shrink-0">
                        {expiryAlertCount}
                      </span>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setDrawerOpen(false);
                      onOpenScanner();
                    }}
                    className="w-full min-h-[44px] px-3 py-2 rounded-xl text-left flex items-center justify-between gap-2 text-slate-700 hover:bg-slate-100/80 cursor-pointer transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="material-symbols-outlined text-[20px] text-[#0b2e4e] shrink-0">
                        qr_code_scanner
                      </span>
                      <span className="text-[13.5px] font-semibold truncate">
                        Barcode / Rx Scanner
                      </span>
                    </div>
                  </button>

                  {onOpenRxScanner && (
                    <button
                      type="button"
                      onClick={() => {
                        setDrawerOpen(false);
                        onOpenRxScanner();
                      }}
                      className="w-full min-h-[46px] px-3 py-2 rounded-xl text-left flex items-center justify-between gap-2 text-slate-700 hover:bg-[#E6F3F1]/60 cursor-pointer transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="material-symbols-outlined text-[20px] text-[#006763] shrink-0">
                          document_scanner
                        </span>
                        <div className="min-w-0">
                          <div className="text-[13.5px] font-semibold leading-tight truncate text-[#003734]">
                            Read Prescription
                          </div>
                          <div className="text-[11px] text-slate-500 truncate mt-0.5">
                            Check stock from photo
                          </div>
                        </div>
                      </div>
                      <span className="material-symbols-outlined text-[16px] text-slate-400 shrink-0">
                        chevron_right
                      </span>
                    </button>
                  )}

                  {onOpenQuickFinder && (
                    <button
                      type="button"
                      onClick={() => {
                        setDrawerOpen(false);
                        onOpenQuickFinder();
                      }}
                      className="w-full min-h-[46px] px-3 py-2 rounded-xl text-left flex items-center justify-between gap-2 text-slate-700 hover:bg-slate-100/80 cursor-pointer transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="material-symbols-outlined text-[20px] text-[#006763] shrink-0">
                          search
                        </span>
                        <div className="min-w-0">
                          <div className="text-[13.5px] font-semibold leading-tight truncate">
                            Quick Search (Voice / Text)
                          </div>
                          <div className="text-[11px] text-slate-500 truncate mt-0.5">
                            Jump to any item, party or page
                          </div>
                        </div>
                      </div>
                    </button>
                  )}

                  {onOpenSaltFinder && (
                    <button
                      type="button"
                      onClick={() => {
                        setDrawerOpen(false);
                        onOpenSaltFinder();
                      }}
                      className="w-full min-h-[46px] px-3 py-2 rounded-xl text-left flex items-center justify-between gap-2 text-slate-700 hover:bg-slate-100/80 cursor-pointer transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="material-symbols-outlined text-[20px] text-[#006b53] shrink-0">
                          biotech
                        </span>
                        <div className="min-w-0">
                          <div className="text-[13.5px] font-semibold leading-tight truncate">
                            Salt Finder
                          </div>
                          <div className="text-[11px] text-slate-500 truncate mt-0.5">
                            Find formula by brand name
                          </div>
                        </div>
                      </div>
                    </button>
                  )}

                  {onOpenCreateLedger && (
                    <button
                      type="button"
                      onClick={() => {
                        setDrawerOpen(false);
                        onOpenCreateLedger();
                      }}
                      className="w-full min-h-[44px] px-3 py-2 rounded-xl text-left flex items-center justify-between gap-2 text-slate-700 hover:bg-slate-100/80 cursor-pointer transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="material-symbols-outlined text-[20px] text-[#294d50] shrink-0">
                          person_add
                        </span>
                        <div className="min-w-0">
                          <div className="text-[13.5px] font-semibold leading-tight truncate">
                            Add New Party
                          </div>
                          <div className="text-[11px] text-slate-500 truncate mt-0.5">
                            Add customer or distributor
                          </div>
                        </div>
                      </div>
                      <span className="material-symbols-outlined text-[16px] text-slate-400 shrink-0">
                        chevron_right
                      </span>
                    </button>
                  )}
                </div>
              </div>

              {/* Settings & Preferences */}
              <div>
                <div className="px-2.5 pb-1.5 flex items-center justify-between">
                  <span className="text-[11px] font-bold text-slate-400">
                    Settings
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setDrawerOpen(false);
                      onOpenSettings(null);
                    }}
                    className="text-[11.5px] font-semibold text-[#0b2e4e] hover:underline cursor-pointer"
                  >
                    View All
                  </button>
                </div>
                <div className="flex flex-col gap-0.5">
                  {SETTINGS_MENU_ITEMS.map((item) => (
                    <button
                      key={item.section}
                      type="button"
                      onClick={() => {
                        setDrawerOpen(false);
                        onOpenSettings(item.section);
                      }}
                      className="w-full min-h-[42px] px-3 py-1.5 rounded-xl text-left flex items-center justify-between gap-2 text-slate-700 hover:bg-slate-100/80 cursor-pointer transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="material-symbols-outlined text-[19px] text-slate-500 shrink-0">
                          {item.icon}
                        </span>
                        <span className="text-[13px] font-medium truncate">{item.label}</span>
                      </div>
                      <span className="material-symbols-outlined text-[16px] text-slate-400 shrink-0">
                        chevron_right
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </aside>
        </div>
      )}
    </>
  );
};
