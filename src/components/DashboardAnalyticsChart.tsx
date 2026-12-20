import React, { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowRight, BarChart3, TrendingUp } from 'lucide-react';
import { formatINR, round2 } from '../utils/billing';
import { AnalyticsRangeId, AnalyticsRangeSummary } from '../utils/homeMetrics';

interface DashboardAnalyticsChartProps {
  analyticsSeries: Record<AnalyticsRangeId, AnalyticsRangeSummary>;
  compact?: boolean;
  onOpenMonthlyAnalytics?: () => void;
}

type MetricKey = 'salesAmount' | 'profitAmount' | 'purchaseAmount' | 'distributorPaidAmount';
type GraphMode = 'overall' | 'sale' | 'profit' | 'purchase';

const RANGE_OPTIONS: Array<{ id: AnalyticsRangeId; label: string; shortLabel: string }> = [
  { id: '7d', label: '7 Days', shortLabel: '7D' },
  { id: '30d', label: '30 Days', shortLabel: '30D' },
  { id: '6m', label: '6 Months', shortLabel: '6M' },
  { id: '1y', label: '1 Year', shortLabel: '1Y' },
];

const GRAPH_MODE_OPTIONS: Array<{ id: GraphMode; label: string; shortLabel: string }> = [
  { id: 'overall', label: 'Overall', shortLabel: 'Overall' },
  { id: 'sale', label: 'Sale', shortLabel: 'Sale' },
  { id: 'profit', label: 'Profit', shortLabel: 'Profit' },
  { id: 'purchase', label: 'Maal (Purchase)', shortLabel: 'Maal' },
];

const METRIC_META: Record<
  MetricKey,
  { label: string; shortLabel: string; color: string }
> = {
  salesAmount: {
    label: 'Sale',
    shortLabel: 'Sale',
    color: '#006763',
  },
  profitAmount: {
    label: 'Profit',
    shortLabel: 'Profit',
    color: '#15803D',
  },
  purchaseAmount: {
    label: 'Maal (Purchase)',
    shortLabel: 'Maal',
    color: '#37608F',
  },
  distributorPaidAmount: {
    label: 'Distributor Paid',
    shortLabel: 'Paid Out',
    color: '#C2410C',
  },
};

const ALL_METRICS: MetricKey[] = [
  'salesAmount',
  'profitAmount',
  'purchaseAmount',
  'distributorPaidAmount',
];

function formatCompactINR(val: number): string {
  const abs = Math.abs(val);
  const sign = val < 0 ? '-' : '';
  if (abs >= 100000) return `${sign}₹${(abs / 100000).toFixed(abs >= 1000000 ? 0 : 1)}L`;
  if (abs >= 1000) return `${sign}₹${(abs / 1000).toFixed(abs >= 10000 ? 0 : 1)}k`;
  return `${sign}₹${Math.round(abs)}`;
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{
    dataKey?: string;
    value?: number;
    payload?: { fullLabel?: string };
  }>;
}

const ChartTooltip: React.FC<CustomTooltipProps> = ({ active, payload }) => {
  if (!active || !payload || payload.length === 0) return null;
  const fullLabel = payload[0]?.payload?.fullLabel ?? '';
  return (
    <div className="rounded-xl bg-[#171D1C] text-white px-3 py-2.5 shadow-xl border border-white/10 text-[11.5px] min-w-[168px]">
      <div className="font-semibold text-white/90 pb-1.5 mb-1.5 border-b border-white/15">
        {fullLabel}
      </div>
      <div className="flex flex-col gap-1 tabular-nums">
        {payload.map((entry) => {
          const key = entry.dataKey as MetricKey;
          const meta = METRIC_META[key];
          if (!meta) return null;
          const numericVal = Number(entry.value ?? 0);
          return (
            <div key={key} className="flex items-center justify-between gap-4">
              <span className="inline-flex items-center gap-1.5 text-white/80">
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{
                    backgroundColor:
                      key === 'profitAmount' && numericVal < 0 ? '#EF4444' : meta.color,
                  }}
                />
                {meta.shortLabel}
              </span>
              <span
                className={`font-bold ${
                  key === 'profitAmount' && numericVal < 0 ? 'text-red-300' : 'text-white'
                }`}
              >
                {formatINR(numericVal, false)}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export const DashboardAnalyticsChart: React.FC<DashboardAnalyticsChartProps> = ({
  analyticsSeries,
  compact = false,
  onOpenMonthlyAnalytics,
}) => {
  const [rangeId, setRangeId] = useState<AnalyticsRangeId>('7d');
  const [graphMode, setGraphMode] = useState<GraphMode>('overall');
  const [chartType, setChartType] = useState<'bar' | 'area'>('bar');
  const [visibleOverallMetrics, setVisibleOverallMetrics] = useState<Record<MetricKey, boolean>>({
    salesAmount: true,
    profitAmount: true,
    purchaseAmount: true,
    distributorPaidAmount: true,
  });

  const activeData = analyticsSeries[rangeId];

  const activeKeys = useMemo<MetricKey[]>(() => {
    if (graphMode === 'sale') return ['salesAmount'];
    if (graphMode === 'profit') return ['profitAmount'];
    if (graphMode === 'purchase') return ['purchaseAmount', 'distributorPaidAmount'];
    return ALL_METRICS.filter((k) => visibleOverallMetrics[k]);
  }, [graphMode, visibleOverallMetrics]);

  const hasAnyValue = useMemo(
    () =>
      activeData.points.some((pt) =>
        activeKeys.some((k) => pt[k] !== 0)
      ),
    [activeData, activeKeys]
  );

  const toggleOverallMetric = (key: MetricKey) => {
    if (graphMode !== 'overall') {
      setGraphMode('overall');
      setVisibleOverallMetrics({
        salesAmount: key === 'salesAmount',
        profitAmount: key === 'profitAmount',
        purchaseAmount: key === 'purchaseAmount',
        distributorPaidAmount: key === 'distributorPaidAmount',
      });
      return;
    }
    setVisibleOverallMetrics((prev) => {
      const enabledCount = ALL_METRICS.filter((k) => prev[k]).length;
      if (prev[key] && enabledCount === 1) return prev;
      return { ...prev, [key]: !prev[key] };
    });
  };

  const singleMetricStats = useMemo(() => {
    const primaryKey: MetricKey | null =
      graphMode === 'sale'
        ? 'salesAmount'
        : graphMode === 'profit'
        ? 'profitAmount'
        : graphMode === 'purchase'
        ? 'purchaseAmount'
        : null;
    if (!primaryKey) return null;

    const vals = activeData.points.map((pt) => pt[primaryKey]);
    const nonZeroCount = vals.filter((v) => v !== 0).length;
    const total = vals.reduce((s, v) => round2(s + v), 0);
    const avg = activeData.points.length > 0 ? round2(total / activeData.points.length) : 0;
    const bestPt = [...activeData.points].sort((a, b) => b[primaryKey] - a[primaryKey])[0];
    const marginPct =
      activeData.salesTotal > 0
        ? round2((activeData.profitTotal / activeData.salesTotal) * 100)
        : 0;

    return {
      primaryKey,
      total,
      avg,
      bestLabel: bestPt && bestPt[primaryKey] > 0 ? bestPt.label : '—',
      bestVal: bestPt ? bestPt[primaryKey] : 0,
      activeCount: nonZeroCount,
      marginPct,
    };
  }, [activeData, graphMode]);

  const titleByMode: Record<GraphMode, string> = {
    overall: 'Overall Business Graph',
    sale: 'Sale Graph',
    profit: 'Profit Graph',
    purchase: 'Maal (Purchase) & Paid Out Graph',
  };

  const rangeSubtitle =
    rangeId === '7d'
      ? 'Today, Yesterday, Parso & last 7 days'
      : rangeId === '30d'
      ? 'Daily breakdown over last 30 days'
      : rangeId === '6m'
      ? 'Month-by-month last 6 months'
      : 'Full 12-month yearly view';

  const summaryMap: Record<MetricKey, number> = {
    salesAmount: activeData.salesTotal,
    profitAmount: activeData.profitTotal,
    purchaseAmount: activeData.purchaseTotal,
    distributorPaidAmount: activeData.distributorPaidTotal,
  };

  const hasNegativeProfit =
    activeKeys.includes('profitAmount') &&
    activeData.points.some((pt) => pt.profitAmount < 0);

  const xInterval = rangeId === '30d' ? (compact ? 6 : 4) : 0;

  return (
    <article className="bg-white border border-[#BCC9C7] rounded-xl p-4 sm:p-5 flex flex-col gap-3.5 tabular-nums">
      {/* Header + Range Tabs + Chart Mode */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h3 className={`${compact ? 'text-[14px]' : 'text-[15px]'} font-semibold text-[#171D1C]`}>
              {titleByMode[graphMode]}
            </h3>
            {onOpenMonthlyAnalytics && (
              <button
                type="button"
                onClick={onOpenMonthlyAnalytics}
                className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-[#006763] hover:underline whitespace-nowrap cursor-pointer"
              >
                <span>Monthly Report</span>
                <ArrowRight size={13} />
              </button>
            )}
          </div>
          <p className="text-[11.5px] text-[#3D4948] truncate">{rangeSubtitle}</p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div
            role="tablist"
            aria-label="Analytics graph range"
            className="inline-flex rounded-lg bg-[#F0F5F3] p-0.5 border border-[#BCC9C7]"
          >
            {RANGE_OPTIONS.map((opt) => {
              const active = rangeId === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setRangeId(opt.id)}
                  className={`px-2.5 py-1 rounded text-[11.5px] font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    active ? 'bg-white text-[#171D1C] shadow-xs' : 'text-[#3D4948] hover:text-[#171D1C]'
                  }`}
                >
                  {compact ? opt.shortLabel : opt.label}
                </button>
              );
            })}
          </div>

          <div className="inline-flex rounded-lg bg-[#F0F5F3] p-0.5 border border-[#BCC9C7]">
            <button
              type="button"
              onClick={() => setChartType('bar')}
              aria-label="Bar chart"
              title="Bar chart"
              className={`w-7 h-7 rounded flex items-center justify-center cursor-pointer transition-colors ${
                chartType === 'bar' ? 'bg-white text-[#006763] shadow-xs' : 'text-[#3D4948]'
              }`}
            >
              <BarChart3 size={14} />
            </button>
            <button
              type="button"
              onClick={() => setChartType('area')}
              aria-label="Trend line chart"
              title="Trend line chart"
              className={`w-7 h-7 rounded flex items-center justify-center cursor-pointer transition-colors ${
                chartType === 'area' ? 'bg-white text-[#006763] shadow-xs' : 'text-[#3D4948]'
              }`}
            >
              <TrendingUp size={14} />
            </button>
          </div>
        </div>
      </div>

      {/* Dedicated Graph Switcher: Overall / Sale / Profit / Maal */}
      <div
        role="tablist"
        aria-label="Graph view mode"
        className="flex items-center gap-1 p-1 rounded-lg bg-[#F0F5F3] border border-[#BCC9C7]/80 overflow-x-auto"
      >
        {GRAPH_MODE_OPTIONS.map((opt) => {
          const active = graphMode === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setGraphMode(opt.id)}
              className={`flex-1 min-w-fit px-3 py-1.5 rounded-md text-[12px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                active
                  ? 'bg-white text-[#006763] shadow-xs'
                  : 'text-[#3D4948] hover:text-[#171D1C]'
              }`}
            >
              {compact ? opt.shortLabel : opt.label}
            </button>
          );
        })}
      </div>

      {/* Contextual Summary Strip: 4 series boxes in Overall mode, Focused KPIs in single-metric mode */}
      {graphMode === 'overall' ? (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {ALL_METRICS.map((key) => {
            const meta = METRIC_META[key];
            const isOn = visibleOverallMetrics[key];
            const totalVal = summaryMap[key];
            return (
              <button
                key={key}
                type="button"
                onClick={() => toggleOverallMetric(key)}
                aria-pressed={isOn}
                className={`rounded-lg border px-2.5 py-2 text-left transition-colors cursor-pointer ${
                  isOn
                    ? 'bg-white border-[#BCC9C7] hover:border-[#006763]'
                    : 'bg-[#F6FAF9] border-[#BCC9C7]/60 opacity-55'
                }`}
              >
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#3D4948]">
                  <span
                    className="w-2 h-2 rounded-xs shrink-0"
                    style={{ backgroundColor: isOn ? meta.color : '#94A3B8' }}
                  />
                  <span className="truncate">{compact ? meta.shortLabel : meta.label}</span>
                </div>
                <div
                  className={`font-['Ubuntu',sans-serif] ${
                    compact ? 'text-[14px]' : 'text-[16px]'
                  } font-bold mt-0.5 truncate ${
                    key === 'profitAmount' && totalVal < 0
                      ? 'text-[#BA1A1A]'
                      : isOn
                      ? 'text-[#171D1C]'
                      : 'text-[#64748B]'
                  }`}
                >
                  {formatINR(totalVal, false)}
                </div>
              </button>
            );
          })}
        </div>
      ) : (
        singleMetricStats && (
          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-lg bg-[#F6FAF9] border border-[#BCC9C7]/70 px-3 py-2">
              <div className="text-[11px] font-semibold text-[#3D4948]">
                {rangeId === '6m' || rangeId === '1y' ? 'Total' : 'Range Total'}
              </div>
              <div
                className={`font-['Ubuntu',sans-serif] ${
                  compact ? 'text-[14px]' : 'text-[17px]'
                } font-bold mt-0.5 truncate ${
                  singleMetricStats.primaryKey === 'profitAmount' && singleMetricStats.total < 0
                    ? 'text-[#BA1A1A]'
                    : 'text-[#171D1C]'
                }`}
              >
                {formatINR(singleMetricStats.total, false)}
              </div>
            </div>
            <div className="rounded-lg bg-[#F6FAF9] border border-[#BCC9C7]/70 px-3 py-2">
              <div className="text-[11px] font-semibold text-[#3D4948]">
                {graphMode === 'profit'
                  ? 'Profit Margin'
                  : graphMode === 'purchase'
                  ? 'Paid Out'
                  : rangeId === '6m' || rangeId === '1y'
                  ? 'Monthly Avg'
                  : 'Daily Avg'}
              </div>
              <div className="font-['Ubuntu',sans-serif] text-[14px] sm:text-[17px] font-bold text-[#171D1C] mt-0.5 truncate">
                {graphMode === 'profit'
                  ? `${singleMetricStats.marginPct}%`
                  : graphMode === 'purchase'
                  ? formatINR(activeData.distributorPaidTotal, false)
                  : formatINR(singleMetricStats.avg, false)}
              </div>
            </div>
            <div className="rounded-lg bg-[#F6FAF9] border border-[#BCC9C7]/70 px-3 py-2">
              <div className="text-[11px] font-semibold text-[#3D4948] truncate">
                Best ({singleMetricStats.bestLabel})
              </div>
              <div className="font-['Ubuntu',sans-serif] text-[14px] sm:text-[17px] font-bold text-[#171D1C] mt-0.5 truncate">
                {formatINR(singleMetricStats.bestVal, false)}
              </div>
            </div>
          </div>
        )
      )}

      {/* Interactive Recharts Canvas */}
      <div className={`w-full ${compact ? 'h-[210px]' : 'h-[250px]'} pt-1`}>
        {!hasAnyValue ? (
          <div className="h-full w-full rounded-lg bg-[#F6FAF9] border border-dashed border-[#BCC9C7] flex flex-col items-center justify-center text-center px-4">
            <BarChart3 size={22} className="text-[#006763]/60 mb-1.5" />
            <p className="text-[12.5px] font-semibold text-[#171D1C]">
              No data for this view yet
            </p>
            <p className="text-[11px] text-[#3D4948] mt-0.5">
              Add sales bills, purchase bills, or distributor payments to populate this graph.
            </p>
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            {chartType === 'bar' ? (
              <BarChart
                data={activeData.points}
                margin={{ top: 6, right: 6, left: compact ? -14 : -4, bottom: 2 }}
                barGap={2}
                barCategoryGap={rangeId === '30d' ? '15%' : '22%'}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#E2EAE8" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 10.5, fill: '#3D4948' }}
                  axisLine={{ stroke: '#BCC9C7' }}
                  tickLine={false}
                  interval={xInterval}
                />
                <YAxis
                  tick={{ fontSize: 10.5, fill: '#3D4948' }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={formatCompactINR}
                  width={54}
                />
                {hasNegativeProfit && <ReferenceLine y={0} stroke="#94A3B8" />}
                <Tooltip content={<ChartTooltip />} cursor={{ fill: '#F0F5F3' }} />
                {activeKeys.map((key) => (
                  <Bar
                    key={key}
                    dataKey={key}
                    name={METRIC_META[key].label}
                    fill={METRIC_META[key].color}
                    radius={[3, 3, 0, 0]}
                    maxBarSize={activeKeys.length === 1 ? 34 : rangeId === '30d' ? 10 : 22}
                  >
                    {key === 'profitAmount' &&
                      activeData.points.map((pt) => (
                        <Cell
                          key={pt.key}
                          fill={pt.profitAmount < 0 ? '#BA1A1A' : '#15803D'}
                        />
                      ))}
                  </Bar>
                ))}
              </BarChart>
            ) : (
              <AreaChart
                data={activeData.points}
                margin={{ top: 6, right: 6, left: compact ? -14 : -4, bottom: 2 }}
              >
                <defs>
                  {activeKeys.map((key) => (
                    <linearGradient key={key} id={`grad-${key}-${graphMode}-${compact ? 'm' : 'd'}`} x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor={METRIC_META[key].color} stopOpacity={0.22} />
                      <stop offset="95%" stopColor={METRIC_META[key].color} stopOpacity={0.01} />
                    </linearGradient>
                  ))}
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2EAE8" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 10.5, fill: '#3D4948' }}
                  axisLine={{ stroke: '#BCC9C7' }}
                  tickLine={false}
                  interval={xInterval}
                />
                <YAxis
                  tick={{ fontSize: 10.5, fill: '#3D4948' }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={formatCompactINR}
                  width={54}
                />
                {hasNegativeProfit && <ReferenceLine y={0} stroke="#94A3B8" />}
                <Tooltip content={<ChartTooltip />} />
                {activeKeys.map((key) => (
                  <Area
                    key={key}
                    type="monotone"
                    dataKey={key}
                    name={METRIC_META[key].label}
                    stroke={METRIC_META[key].color}
                    strokeWidth={2}
                    fill={`url(#grad-${key}-${graphMode}-${compact ? 'm' : 'd'})`}
                    activeDot={{ r: 4 }}
                  />
                ))}
              </AreaChart>
            )}
          </ResponsiveContainer>
        )}
      </div>

      <p className="text-[11px] text-[#3D4948]">
        {graphMode === 'overall'
          ? 'Switch tabs for separate Sale, Profit, or Maal graphs · Tap any box to show/hide a series.'
          : 'Hover or tap any bar for exact ₹ figures.'}
      </p>
    </article>
  );
};
