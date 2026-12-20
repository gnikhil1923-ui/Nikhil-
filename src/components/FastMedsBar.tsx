import React, { useEffect, useMemo, useState } from 'react';
import {
  BillTier,
  CartLineItem,
  Medicine,
  MedicineBatch,
  ShiftBillEntry,
} from '../types/pharmacy';
import { formatINR, getBatchTierRate } from '../utils/billing';
import {
  AUTO_TOP_GROUP_ID,
  DEFAULT_FAST_GROUP_ID,
  FastMedicineGroup,
  computeAutoFastMedicineIds,
  formatFastMedLabel,
  loadFastGroups,
  pickBestBatchForFastAdd,
  saveFastGroups,
} from '../utils/fastMedicines';
import { PosQuickAddSeed } from './PosQuickAddModal';
import { PRESET_COMBO_GROUPS } from '../utils/comboGroups';

interface FastMedsBarProps {
  storeId?: string | null;
  medicines: Medicine[];
  batches: MedicineBatch[];
  cart: CartLineItem[];
  salesHistory?: ShiftBillEntry[];
  billTier: BillTier;
  blockExpiredSale: boolean;
  allowLooseTabs?: boolean;
  looseZeroStrDefault?: boolean;
  onToggleLooseZeroStrDefault?: () => void;
  compact?: boolean;
  onAddMedicine: (med: Medicine, batch: MedicineBatch, strips: number, looseTabs?: number) => void;
  onOpenQuickAdd?: (seed?: PosQuickAddSeed) => void;
  onOpenComboGroup?: (groupId: string) => void;
}

const GROUP_NAME_SUGGESTIONS = ['Gas Pack', 'Fever / Pain', 'Allergy', 'Daily Loose'];

export const FastMedsBar: React.FC<FastMedsBarProps> = ({
  storeId,
  medicines,
  batches,
  cart,
  salesHistory = [],
  billTier,
  blockExpiredSale,
  allowLooseTabs = false,
  looseZeroStrDefault = false,
  onToggleLooseZeroStrDefault,
  compact = false,
  onAddMedicine,
  onOpenQuickAdd,
  onOpenComboGroup,
}) => {
  const [groups, setGroups] = useState<FastMedicineGroup[]>(() => loadFastGroups(storeId));
  const [activeGroupId, setActiveGroupId] = useState<string>(() => {
    const initial = loadFastGroups(storeId);
    const hasPinned = initial.some((g) => g.items.length > 0);
    return hasPinned ? initial[0].id : AUTO_TOP_GROUP_ID;
  });
  const [desktopExpanded, setDesktopExpanded] = useState(false);
  const [showExtraGroups, setShowExtraGroups] = useState(false);
  const [managerOpen, setManagerOpen] = useState(false);
  const [editingGroupId, setEditingGroupId] = useState<string>(() => DEFAULT_FAST_GROUP_ID);
  const [newGroupName, setNewGroupName] = useState('');
  const [renameDraft, setRenameDraft] = useState('');
  const [catalogSearch, setCatalogSearch] = useState('');
  const [justAddedKey, setJustAddedKey] = useState<string | null>(null);

  // Reload groups if store switches
  useEffect(() => {
    const loaded = loadFastGroups(storeId);
    setGroups(loaded);
    setEditingGroupId((prev) =>
      loaded.some((g) => g.id === prev) ? prev : loaded[0]?.id ?? DEFAULT_FAST_GROUP_ID
    );
    setActiveGroupId((prev) => {
      if (prev === AUTO_TOP_GROUP_ID) return prev;
      return loaded.some((g) => g.id === prev)
        ? prev
        : loaded.some((g) => g.items.length > 0)
          ? loaded[0].id
          : AUTO_TOP_GROUP_ID;
    });
  }, [storeId]);

  const persistGroups = (next: FastMedicineGroup[]) => {
    setGroups(next);
    saveFastGroups(next, storeId);
  };

  const medById = useMemo(() => {
    const map = new Map<string, Medicine>();
    for (const m of medicines) map.set(m.id, m);
    return map;
  }, [medicines]);

  const cartQtyByMedId = useMemo(() => {
    const map = new Map<string, number>();
    for (const line of cart) {
      map.set(line.medicineId, (map.get(line.medicineId) ?? 0) + (line.strips || 0));
    }
    return map;
  }, [cart]);

  const autoFastIds = useMemo(
    () => computeAutoFastMedicineIds(salesHistory, medicines, batches, blockExpiredSale, 12),
    [salesHistory, medicines, batches, blockExpiredSale]
  );

  const isAutoTab = activeGroupId === AUTO_TOP_GROUP_ID;
  const activeCustomGroup = useMemo(
    () => groups.find((g) => g.id === activeGroupId) ?? null,
    [groups, activeGroupId]
  );

  const activeTiles = useMemo(() => {
    if (isAutoTab) {
      return autoFastIds
        .map((medId) => {
          const med = medById.get(medId);
          if (!med) return null;
          const batch = pickBestBatchForFastAdd(batches, med.id, blockExpiredSale);
          const isLooseFirst = allowLooseTabs && looseZeroStrDefault && med.packSize > 1;
          return {
            medicineId: med.id,
            med,
            batch,
            defaultStrips: isLooseFirst ? 0 : 1,
            defaultLooseTabs: 0,
            isExplicitLoose: isLooseFirst,
            rate: batch ? getBatchTierRate(batch, billTier) : 0,
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x));
    }

    if (!activeCustomGroup) return [];
    return activeCustomGroup.items
      .map((item) => {
        const med = medById.get(item.medicineId);
        if (!med) return null;
        const batch = pickBestBatchForFastAdd(batches, med.id, blockExpiredSale);
        const looseVal = allowLooseTabs && med.packSize > 1 ? Math.max(0, item.defaultLooseTabs ?? 0) : 0;
        const strVal =
          allowLooseTabs && med.packSize > 1
            ? Math.max(0, item.defaultStrips)
            : Math.max(1, item.defaultStrips || 1);
        return {
          medicineId: med.id,
          med,
          batch,
          defaultStrips: strVal,
          defaultLooseTabs: looseVal,
          isExplicitLoose: allowLooseTabs && med.packSize > 1 && strVal === 0,
          rate: batch ? getBatchTierRate(batch, billTier) : 0,
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));
  }, [
    isAutoTab,
    autoFastIds,
    activeCustomGroup,
    medById,
    batches,
    blockExpiredSale,
    billTier,
    allowLooseTabs,
    looseZeroStrDefault,
  ]);

  const inStockCustomTiles = useMemo(
    () => (!isAutoTab ? activeTiles.filter((t) => Boolean(t.batch)) : []),
    [isAutoTab, activeTiles]
  );

  const handleTileClick = (
    med: Medicine,
    batch: MedicineBatch | null,
    defaultStrips: number,
    defaultLooseTabs: number
  ) => {
    if (!batch) {
      if (onOpenQuickAdd) {
        onOpenQuickAdd({ existingMedicine: med });
      }
      return;
    }
    onAddMedicine(med, batch, defaultStrips, defaultLooseTabs);
    setJustAddedKey(med.id);
    window.setTimeout(() => {
      setJustAddedKey((prev) => (prev === med.id ? null : prev));
    }, 360);
  };

  const handleAddEntireGroup = () => {
    if (inStockCustomTiles.length === 0) return;
    for (const tile of inStockCustomTiles) {
      if (tile.batch) {
        onAddMedicine(tile.med, tile.batch, tile.defaultStrips, tile.defaultLooseTabs);
      }
    }
    setJustAddedKey('__GROUP__');
    window.setTimeout(() => {
      setJustAddedKey((prev) => (prev === '__GROUP__' ? null : prev));
    }, 450);
  };

  const openManager = (groupId?: string) => {
    const targetId =
      groupId && groupId !== AUTO_TOP_GROUP_ID && groups.some((g) => g.id === groupId)
        ? groupId
        : groups[0]?.id ?? DEFAULT_FAST_GROUP_ID;
    const found = groups.find((g) => g.id === targetId);
    setEditingGroupId(targetId);
    setRenameDraft(found?.name ?? '');
    setCatalogSearch('');
    setManagerOpen(true);
  };

  const editingGroup = useMemo(
    () => groups.find((g) => g.id === editingGroupId) ?? groups[0] ?? null,
    [groups, editingGroupId]
  );

  useEffect(() => {
    if (managerOpen && editingGroup) {
      setRenameDraft(editingGroup.name);
    }
  }, [managerOpen, editingGroupId]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleCreateGroup = (rawName?: string) => {
    const name = (rawName ?? newGroupName).trim().slice(0, 40);
    if (!name) return;
    const newGroup: FastMedicineGroup = {
      id: `grp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name,
      items: [],
    };
    const next = [...groups, newGroup];
    persistGroups(next);
    setEditingGroupId(newGroup.id);
    setActiveGroupId(newGroup.id);
    setNewGroupName('');
    setRenameDraft(newGroup.name);
  };

  const handleRenameGroup = () => {
    if (!editingGroup) return;
    const trimmed = renameDraft.trim().slice(0, 40);
    if (!trimmed) return;
    const next = groups.map((g) => (g.id === editingGroup.id ? { ...g, name: trimmed } : g));
    persistGroups(next);
  };

  const handleDeleteGroup = (groupId: string) => {
    if (groups.length <= 1) return;
    const next = groups.filter((g) => g.id !== groupId);
    persistGroups(next);
    if (editingGroupId === groupId) {
      setEditingGroupId(next[0].id);
    }
    if (activeGroupId === groupId) {
      setActiveGroupId(next[0].id);
    }
  };

  const handleTogglePin = (medicineId: string) => {
    if (!editingGroup) return;
    const med = medById.get(medicineId);
    const startZeroStr = Boolean(allowLooseTabs && looseZeroStrDefault && (med?.packSize ?? 1) > 1);
    const exists = editingGroup.items.some((i) => i.medicineId === medicineId);
    const next = groups.map((g) => {
      if (g.id !== editingGroup.id) return g;
      return {
        ...g,
        items: exists
          ? g.items.filter((i) => i.medicineId !== medicineId)
          : [
              ...g.items,
              { medicineId, defaultStrips: startZeroStr ? 0 : 1, defaultLooseTabs: 0 },
            ],
      };
    });
    persistGroups(next);
  };

  const handleUpdateDefaultStrips = (medicineId: string, delta: number) => {
    if (!editingGroup) return;
    const med = medById.get(medicineId);
    const minStr = allowLooseTabs && (med?.packSize ?? 1) > 1 ? 0 : 1;
    const next = groups.map((g) => {
      if (g.id !== editingGroup.id) return g;
      return {
        ...g,
        items: g.items.map((i) =>
          i.medicineId === medicineId
            ? { ...i, defaultStrips: Math.min(20, Math.max(minStr, i.defaultStrips + delta)) }
            : i
        ),
      };
    });
    persistGroups(next);
  };

  const handleUpdateDefaultLoose = (medicineId: string, delta: number) => {
    if (!editingGroup) return;
    const med = medById.get(medicineId);
    const maxLoose = Math.max(1, (med?.packSize ?? 10) - 1);
    const next = groups.map((g) => {
      if (g.id !== editingGroup.id) return g;
      return {
        ...g,
        items: g.items.map((i) =>
          i.medicineId === medicineId
            ? {
                ...i,
                defaultLooseTabs: Math.min(
                  maxLoose,
                  Math.max(0, (i.defaultLooseTabs ?? 0) + delta)
                ),
              }
            : i
        ),
      };
    });
    persistGroups(next);
  };

  const filteredCatalog = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase();
    const pinnedSet = new Set(editingGroup?.items.map((i) => i.medicineId) ?? []);
    const list = q
      ? medicines.filter(
          (m) =>
            m.name.toLowerCase().includes(q) ||
            (m.salt && m.salt.toLowerCase().includes(q)) ||
            (m.manufacturer && m.manufacturer.toLowerCase().includes(q)) ||
            (m.rack && m.rack.toLowerCase().includes(q))
        )
      : medicines.slice(0, 60);

    return list
      .slice(0, 60)
      .map((med) => {
        const batch = pickBestBatchForFastAdd(batches, med.id, blockExpiredSale);
        return {
          med,
          batch,
          pinned: pinnedSet.has(med.id),
        };
      })
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || Number(Boolean(b.batch)) - Number(Boolean(a.batch)));
  }, [catalogSearch, medicines, batches, blockExpiredSale, editingGroup]);

  const showRowMode = cart.length > 0 && (compact || !desktopExpanded);

  return (
    <>
      <div
        className={`bg-white select-none ${
          compact ? 'px-0 py-1 mb-1' : 'px-4 py-2 border-b border-slate-200'
        }`}
      >
        {/* Default Ultra-Minimal Row: ONLY 3 Big Combo Group Buttons + Quiet "More" Toggle */}
        <div className="flex items-center gap-2 overflow-x-auto [scrollbar-width:none]">
          {onOpenComboGroup &&
            PRESET_COMBO_GROUPS.map((grp) => (
              <button
                key={grp.id}
                type="button"
                tabIndex={-1}
                onClick={() => onOpenComboGroup(grp.id)}
                className={`px-3.5 rounded-xl bg-[#e6f3f1] hover:bg-[#006763] hover:text-white border border-[#006763]/35 text-[#003734] text-[13.5px] font-bold whitespace-nowrap shrink-0 cursor-pointer transition-colors inline-flex items-center gap-1.5 ${
                  compact ? 'min-h-[42px]' : 'min-h-[40px]'
                }`}
                title={grp.subtitle}
              >
                <span className="material-symbols-outlined text-[17px] opacity-80">medication</span>
                <span>{grp.shortLabel}</span>
              </button>
            ))}

          <button
            type="button"
            tabIndex={-1}
            onClick={() => setShowExtraGroups((v) => !v)}
            className={`px-3 rounded-xl border text-[13px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors inline-flex items-center gap-1 ml-auto ${
              compact ? 'min-h-[42px]' : 'min-h-[40px]'
            } ${
              showExtraGroups
                ? 'bg-[#0b2e4e] text-white border-[#0b2e4e]'
                : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
            }`}
          >
            <span>{showExtraGroups ? 'Hide' : 'More Meds'}</span>
            <span className="material-symbols-outlined text-[18px]">
              {showExtraGroups ? 'expand_less' : 'expand_more'}
            </span>
          </button>
        </div>

        {/* Hidden by default: Custom Fast Groups, Most Sold, 0 Str & Tile Grid */}
        {showExtraGroups && (
          <div className="mt-2.5 pt-2.5 border-t border-slate-200">
            <div className="flex items-center gap-1.5 justify-between flex-wrap">
              <div className="flex items-center gap-1.5 overflow-x-auto max-w-full pb-0.5 [scrollbar-width:none]">
                {groups.map((grp) => {
                  const active = activeGroupId === grp.id;
                  return (
                    <button
                      key={grp.id}
                      type="button"
                      tabIndex={-1}
                      onClick={() => setActiveGroupId(grp.id)}
                      className={`px-3 py-1.5 rounded-lg text-[12.5px] font-bold whitespace-nowrap border cursor-pointer transition-colors shrink-0 ${
                        compact ? 'min-h-[36px]' : 'min-h-[34px]'
                      } ${
                        active
                          ? 'bg-[#006763] text-white border-[#00514e]'
                          : 'bg-white text-[#0b2e4e] border-slate-300 hover:bg-[#e6f3f1]'
                      }`}
                    >
                      {grp.name}
                      {grp.items.length > 0 && (
                        <span className={`ml-1 font-mono text-[11px] ${active ? 'text-[#cceee9]' : 'text-slate-500'}`}>
                          {grp.items.length}
                        </span>
                      )}
                    </button>
                  );
                })}

                <button
                  type="button"
                  tabIndex={-1}
                  onClick={() => setActiveGroupId(AUTO_TOP_GROUP_ID)}
                  className={`px-3 py-1.5 rounded-lg text-[12.5px] font-bold whitespace-nowrap border cursor-pointer transition-colors shrink-0 inline-flex items-center gap-1 ${
                    compact ? 'min-h-[36px]' : 'min-h-[34px]'
                  } ${
                    isAutoTab
                      ? 'bg-[#0b2e4e] text-white border-[#08223a]'
                      : 'bg-white text-[#0b2e4e] border-slate-300 hover:bg-[#dfeef7]'
                  }`}
                >
                  <span className="material-symbols-outlined text-[15px]">trending_up</span>
                  Top Sold
                </button>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {allowLooseTabs && onToggleLooseZeroStrDefault && (
                  <button
                    type="button"
                    tabIndex={-1}
                    onClick={onToggleLooseZeroStrDefault}
                    title={
                      looseZeroStrDefault
                        ? 'ON: New loose items start at 0 strips'
                        : 'OFF: New items start at 1 strip'
                    }
                    className={`px-2.5 py-1.5 rounded-lg text-[12px] font-bold whitespace-nowrap border cursor-pointer transition-colors inline-flex items-center gap-1 ${
                      compact ? 'min-h-[36px]' : 'min-h-[34px]'
                    } ${
                      looseZeroStrDefault
                        ? 'bg-[#047857] text-white border-[#065f46]'
                        : 'bg-white text-[#0b2e4e] border-slate-300 hover:bg-[#e6f3f1]'
                    }`}
                  >
                    <span className="material-symbols-outlined text-[14px]">medication</span>
                    {looseZeroStrDefault ? '0 Str ON' : '0 Str'}
                  </button>
                )}

                {!isAutoTab && inStockCustomTiles.length >= 2 && (
                  <button
                    type="button"
                    tabIndex={-1}
                    onClick={handleAddEntireGroup}
                    className={`px-2.5 py-1.5 rounded-lg text-[12px] font-bold whitespace-nowrap border cursor-pointer transition-colors inline-flex items-center gap-1 ${
                      compact ? 'min-h-[36px]' : 'min-h-[34px]'
                    } ${
                      justAddedKey === '__GROUP__'
                        ? 'bg-[#047857] text-white border-[#065f46]'
                        : 'bg-[#006763] text-white border-[#00514e] hover:bg-[#00514e]'
                    }`}
                  >
                    <span className="material-symbols-outlined text-[15px]">playlist_add</span>
                    Add All ({inStockCustomTiles.length})
                  </button>
                )}

                {!compact && cart.length > 0 && (
                  <button
                    type="button"
                    tabIndex={-1}
                    onClick={() => setDesktopExpanded((v) => !v)}
                    className="px-2 py-1.5 rounded-lg min-h-[34px] text-[12px] font-bold text-[#0b2e4e] bg-white border border-slate-300 hover:bg-slate-50 cursor-pointer inline-flex items-center gap-0.5"
                    title={desktopExpanded ? 'Collapse to row' : 'Show all'}
                  >
                    <span className="material-symbols-outlined text-[16px]">
                      {desktopExpanded ? 'unfold_less' : 'unfold_more'}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  tabIndex={-1}
                  onClick={() => openManager(isAutoTab ? undefined : activeGroupId)}
                  className={`px-2.5 py-1.5 rounded-lg text-[12px] font-bold whitespace-nowrap bg-white text-[#0b2e4e] border border-slate-300 hover:bg-slate-50 cursor-pointer inline-flex items-center gap-1 ${
                    compact ? 'min-h-[36px]' : 'min-h-[34px]'
                  }`}
                >
                  <span className="material-symbols-outlined text-[15px]">tune</span>
                  Setup
                </button>
              </div>
            </div>

            {activeTiles.length === 0 ? (
              <div className="mt-2 py-3 px-3 rounded-xl bg-slate-50 border border-dashed border-slate-300 flex flex-wrap items-center justify-between gap-2">
                <p className="text-[12.5px] text-slate-600">
                  {isAutoTab
                    ? 'As you bill medicines, your top-selling items will appear here automatically.'
                    : `No medicines in "${activeCustomGroup?.name ?? 'Group'}" yet.`}
                </p>
                <button
                  type="button"
                  tabIndex={-1}
                  onClick={() => openManager(isAutoTab ? undefined : activeGroupId)}
                  className="px-3 py-1.5 rounded-lg text-[12.5px] font-bold bg-[#006763] text-white cursor-pointer min-h-[34px]"
                >
                  + Add Medicine
                </button>
              </div>
            ) : (
              <div
                className={`mt-2 ${
                  showRowMode
                    ? 'flex items-stretch gap-2 overflow-x-auto pb-1 [scrollbar-width:thin]'
                    : compact
                      ? 'grid grid-cols-2 sm:grid-cols-3 gap-2'
                      : 'grid grid-cols-3 md:grid-cols-4 xl:grid-cols-6 gap-2'
                }`}
              >
                {activeTiles.map((tile) => {
                  const inCartQty = cartQtyByMedId.get(tile.medicineId) ?? 0;
                  const isOut = !tile.batch;
                  const isFlashing = justAddedKey === tile.medicineId;
                  const label = formatFastMedLabel(tile.med.name);

                  return (
                    <button
                      key={`${activeGroupId}-${tile.medicineId}`}
                      type="button"
                      tabIndex={-1}
                      onClick={() =>
                        handleTileClick(tile.med, tile.batch, tile.defaultStrips, tile.defaultLooseTabs)
                      }
                      className={`relative text-left rounded-xl border px-2.5 py-2 transition-colors cursor-pointer flex flex-col justify-between ${
                        compact ? 'min-h-[50px]' : 'min-h-[46px]'
                      } ${showRowMode ? 'min-w-[140px] max-w-[175px] shrink-0' : 'w-full'} ${
                        isFlashing
                          ? 'bg-[#d1fae5] border-[#059669] text-[#064e3b]'
                          : isOut
                            ? 'bg-slate-50 border-dashed border-slate-300 text-slate-400 hover:bg-slate-100'
                            : inCartQty > 0
                              ? 'bg-[#e6f3f1] border-[#006763] text-[#0b2e4e]'
                              : 'bg-white border-slate-200 text-[#0b2e4e] hover:bg-[#e6f3f1] hover:border-[#006763]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-1">
                        <span className="text-[12.5px] font-bold leading-tight truncate">
                          {label}
                        </span>
                        {inCartQty > 0 && (
                          <span className="px-1.5 py-0 rounded text-[10.5px] font-mono font-bold bg-[#006763] text-white leading-[16px] shrink-0 tabular-nums">
                            ×{inCartQty}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center justify-between gap-1 mt-0.5 text-[11px] font-mono tabular-nums">
                        {isOut ? (
                          <span className="text-[11px] text-rose-600 font-semibold">
                            {onOpenQuickAdd ? '+ Add Stock' : 'Out'}
                          </span>
                        ) : (
                          <>
                            <span className="font-bold text-[#006763]">
                              {formatINR(tile.rate)}
                            </span>
                            <span className="text-slate-500">
                              {tile.isExplicitLoose
                                ? tile.defaultLooseTabs > 0
                                  ? `${tile.defaultLooseTabs} tab`
                                  : 'Loose'
                                : `${tile.batch?.stripsInStock ?? 0} str`}
                            </span>
                          </>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Manage Common Medicine Groups Modal */}
      {managerOpen && (
        <div
          className="fixed inset-0 z-[110] bg-slate-900/55 flex items-center justify-center p-2 sm:p-4"
          onClick={() => setManagerOpen(false)}
        >
          <div
            className="bg-white border border-[#6f94aa] shadow-xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="flex items-center justify-between px-4 py-3 bg-[#0b2e4e] text-white shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <span className="material-symbols-outlined text-[20px] text-[#7ce0d3]">bolt</span>
                <div className="min-w-0">
                  <h3 className="text-[15px] font-bold leading-tight">
                    Common Medicine Groups
                  </h3>
                  <p className="text-[11.5px] text-slate-300 truncate">
                    Create groups for fast 1-tap billing
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setManagerOpen(false)}
                className="min-h-[34px] min-w-[34px] flex items-center justify-center hover:bg-white/15 cursor-pointer"
                aria-label="Close"
              >
                <span className="material-symbols-outlined text-[20px]">close</span>
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 min-h-0 flex flex-col sm:flex-row overflow-hidden">
              {/* Left Sidebar: Groups list + Create */}
              <div className="sm:w-56 border-b sm:border-b-0 sm:border-r border-[#cbd5e1] bg-[#f8fbfd] p-3 flex flex-col gap-2 shrink-0 overflow-y-auto">
                <p className="text-[11px] font-bold text-slate-500">
                  Your Groups
                </p>
                <div className="flex sm:flex-col gap-1 overflow-x-auto pb-1 sm:pb-0">
                  {groups.map((g) => {
                    const active = editingGroup?.id === g.id;
                    return (
                      <div
                        key={g.id}
                        className={`flex items-center justify-between gap-1 border px-2 py-1.5 cursor-pointer shrink-0 ${
                          active
                            ? 'bg-[#e6f3f1] border-[#006763] text-[#0b2e4e]'
                            : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                        }`}
                        onClick={() => setEditingGroupId(g.id)}
                      >
                        <div className="min-w-0">
                          <div className="text-[12.5px] font-bold truncate">{g.name}</div>
                          <div className="text-[10.5px] font-mono text-slate-500">
                            {g.items.length} items
                          </div>
                        </div>
                        {groups.length > 1 && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteGroup(g.id);
                            }}
                            title="Delete group"
                            className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer shrink-0"
                          >
                            <span className="material-symbols-outlined text-[15px]">delete</span>
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>

                <div className="pt-2 border-t border-slate-200 flex flex-col gap-1.5">
                  <label className="text-[11px] font-bold text-slate-500">
                    New Group
                  </label>
                  <div className="flex gap-1">
                    <input
                      type="text"
                      value={newGroupName}
                      onChange={(e) => setNewGroupName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleCreateGroup();
                      }}
                      placeholder="e.g. Fever Pack"
                      className="flex-1 min-w-0 px-2 py-1.5 text-[12px] bg-white border border-slate-300 focus:outline-none focus:border-[#006763]"
                    />
                    <button
                      type="button"
                      onClick={() => handleCreateGroup()}
                      className="px-2.5 py-1.5 bg-[#006763] text-white text-[12px] font-bold cursor-pointer hover:bg-[#00514e]"
                    >
                      Add
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1 mt-0.5">
                    {GROUP_NAME_SUGGESTIONS.filter(
                      (s) => !groups.some((g) => g.name.toLowerCase() === s.toLowerCase())
                    ).map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => handleCreateGroup(s)}
                        className="px-1.5 py-0.5 text-[10.5px] font-semibold bg-white border border-slate-300 text-slate-600 hover:bg-[#e6f3f1] hover:border-[#006763] cursor-pointer"
                      >
                        + {s}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Right Panel: Edit selected group + search catalog */}
              <div className="flex-1 min-w-0 min-h-0 flex flex-col p-3 gap-2.5 overflow-hidden">
                {editingGroup && (
                  <>
                    {/* Group rename row */}
                    <div className="flex items-center gap-2 shrink-0">
                      <input
                        type="text"
                        value={renameDraft}
                        onChange={(e) => setRenameDraft(e.target.value)}
                        onBlur={handleRenameGroup}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleRenameGroup();
                        }}
                        className="flex-1 min-w-0 px-2.5 py-1.5 text-[13px] font-bold text-[#0b2e4e] border border-[#b8cedc] focus:outline-none focus:border-[#006763]"
                      />
                      <button
                        type="button"
                        onClick={handleRenameGroup}
                        className="px-2.5 py-1.5 text-[11.5px] font-bold bg-[#dfeef7] text-[#0b2e4e] border border-[#8fb2c9] hover:bg-[#cce2ef] cursor-pointer"
                      >
                        Rename
                      </button>
                    </div>

                    {/* Pinned items strip with default strips + loose steppers */}
                    {editingGroup.items.length > 0 && (
                      <div className="shrink-0 bg-[#f8fbfd] border border-[#cbd5e1] p-2">
                        <div className="text-[11px] font-bold text-slate-500 mb-1.5">
                          Items in {editingGroup.name} ({editingGroup.items.length}) — Str / Tab
                        </div>
                        <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto">
                          {editingGroup.items.map((item) => {
                            const med = medById.get(item.medicineId);
                            if (!med) return null;
                            const canLoose = allowLooseTabs && med.packSize > 1;
                            return (
                              <div
                                key={item.medicineId}
                                className="inline-flex items-center gap-1 bg-white border border-[#006763] px-1.5 py-0.5 text-[11px]"
                              >
                                <span className="font-bold text-[#0b2e4e] max-w-[120px] truncate">
                                  {formatFastMedLabel(med.name)}
                                </span>
                                <span className="text-[10px] text-slate-500">Str:</span>
                                <button
                                  type="button"
                                  onClick={() => handleUpdateDefaultStrips(item.medicineId, -1)}
                                  className="w-5 h-5 flex items-center justify-center bg-slate-100 hover:bg-slate-200 font-bold cursor-pointer"
                                >
                                  -
                                </button>
                                <span className="font-mono font-bold w-4 text-center tabular-nums">
                                  {item.defaultStrips}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => handleUpdateDefaultStrips(item.medicineId, 1)}
                                  className="w-5 h-5 flex items-center justify-center bg-slate-100 hover:bg-slate-200 font-bold cursor-pointer"
                                >
                                  +
                                </button>
                                {canLoose && (
                                  <>
                                    <span className="text-[10px] text-[#047857] ml-0.5">
                                      Tab:
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => handleUpdateDefaultLoose(item.medicineId, -1)}
                                      className="w-5 h-5 flex items-center justify-center bg-emerald-50 hover:bg-emerald-100 text-[#047857] font-bold cursor-pointer"
                                    >
                                      -
                                    </button>
                                    <span className="font-mono font-bold w-4 text-center tabular-nums text-[#047857]">
                                      {item.defaultLooseTabs ?? 0}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => handleUpdateDefaultLoose(item.medicineId, 1)}
                                      className="w-5 h-5 flex items-center justify-center bg-emerald-50 hover:bg-emerald-100 text-[#047857] font-bold cursor-pointer"
                                    >
                                      +
                                    </button>
                                  </>
                                )}
                                <button
                                  type="button"
                                  onClick={() => handleTogglePin(item.medicineId)}
                                  className="w-5 h-5 flex items-center justify-center text-rose-500 hover:bg-rose-50 cursor-pointer"
                                  title="Remove"
                                >
                                  <span className="material-symbols-outlined text-[14px]">close</span>
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Search store medicines */}
                    <div className="flex items-center gap-2 shrink-0">
                      <div className="flex-1 flex items-center gap-1.5 px-2.5 py-1.5 bg-white border border-[#8fb2c9] focus-within:border-[#006763]">
                        <span className="material-symbols-outlined text-[17px] text-slate-400">
                          search
                        </span>
                        <input
                          type="text"
                          value={catalogSearch}
                          onChange={(e) => setCatalogSearch(e.target.value)}
                          placeholder="Search medicine name..."
                          className="flex-1 min-w-0 text-[13px] focus:outline-none"
                          autoFocus
                        />
                        {catalogSearch && (
                          <button
                            type="button"
                            onClick={() => setCatalogSearch('')}
                            className="text-slate-400 hover:text-slate-700 cursor-pointer"
                          >
                            <span className="material-symbols-outlined text-[16px]">close</span>
                          </button>
                        )}
                      </div>
                      {onOpenQuickAdd && (
                        <button
                          type="button"
                          onClick={() => {
                            const seedName = catalogSearch.trim();
                            setManagerOpen(false);
                            onOpenQuickAdd(seedName ? { initialName: seedName } : undefined);
                          }}
                          className="px-2.5 py-1.5 min-h-[34px] text-[12px] font-bold bg-[#dfeef7] text-[#0b2e4e] border border-[#8fb2c9] hover:bg-[#cce2ef] cursor-pointer whitespace-nowrap"
                        >
                          + New Med
                        </button>
                      )}
                    </div>

                    {/* Catalog list */}
                    <div className="flex-1 min-h-0 overflow-y-auto border border-slate-200 divide-y divide-slate-100">
                      {filteredCatalog.length === 0 ? (
                        <div className="p-6 text-center flex flex-col items-center gap-2">
                          <p className="text-[13px] text-slate-600">
                            "{catalogSearch}" not found in stock.
                          </p>
                          {onOpenQuickAdd && (
                            <button
                              type="button"
                              onClick={() => {
                                const seedName = catalogSearch.trim();
                                setManagerOpen(false);
                                onOpenQuickAdd(seedName ? { initialName: seedName } : undefined);
                              }}
                              className="px-3 py-1.5 bg-[#006763] text-white text-[12.5px] font-bold cursor-pointer hover:bg-[#00514e]"
                            >
                              + Add "{catalogSearch}" to stock
                            </button>
                          )}
                        </div>
                      ) : (
                        filteredCatalog.map(({ med, batch, pinned }) => (
                          <button
                            key={med.id}
                            type="button"
                            onClick={() => handleTogglePin(med.id)}
                            className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                              pinned ? 'bg-[#e6f3f1]' : 'bg-white hover:bg-slate-50'
                            }`}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="text-[13px] font-bold text-[#0b2e4e] truncate">
                                {med.name}
                              </div>
                              <div className="text-[11px] text-slate-500 truncate">
                                {med.salt || med.manufacturer || 'Medicine'}
                                {med.rack ? ` · Rack ${med.rack}` : ''}
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <span
                                className={`text-[11px] font-mono tabular-nums ${
                                  batch ? 'text-[#047857] font-bold' : 'text-rose-600'
                                }`}
                              >
                                {batch
                                  ? `${formatINR(getBatchTierRate(batch, billTier))} · ${batch.stripsInStock} str`
                                  : 'No stock'}
                              </span>
                              <span
                                className={`px-2 py-0.5 text-[11px] font-bold border ${
                                  pinned
                                    ? 'bg-[#006763] text-white border-[#00514e]'
                                    : 'bg-white text-[#0b2e4e] border-slate-300'
                                }`}
                              >
                                {pinned ? 'Added ✓' : '+ Add'}
                              </span>
                            </div>
                          </button>
                        ))
                      )}
                    </div>
                  </>
                )}
              </div>
            </div>

            {/* Footer */}
            <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2 shrink-0">
              <span className="text-[11.5px] text-slate-500">
                Changes save automatically.
              </span>
              <button
                type="button"
                onClick={() => setManagerOpen(false)}
                className="px-5 py-1.5 rounded-lg bg-[#0b2e4e] text-white text-[13px] font-bold cursor-pointer hover:bg-[#08223a]"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
