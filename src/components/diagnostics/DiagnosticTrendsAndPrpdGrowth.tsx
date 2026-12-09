import React, { useMemo, useState, useEffect } from 'react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  LineChart,
  Line,
  ComposedChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ReferenceLine
} from 'recharts';
import {
  TrendingUp,
  TrendingDown,
  Minus,
  Activity,
  Zap,
  Thermometer,
  ShieldCheck,
  AlertTriangle,
  ArrowRight,
  ZoomIn,
  X,
  ImageOff,
  ExternalLink,
  Layers
} from 'lucide-react';
import { CableAsset } from '../../types';
import {
  buildDiagnosticTimeline,
  analyzePrpdGrowth,
  DiagnosticTimelinePoint,
  PrpdGrowthStatus,
  PrpdStepRecord
} from '../../utils/prpdGrowthAnalysis';

interface DiagnosticTrendsAndPrpdGrowthProps {
  asset: CableAsset;
  history?: CableAsset[];
}

type TrendSubTab =
  | 'overview'
  | 'load_thermal'
  | 'pd_amplitude'
  | 'pd_pulse_rate'
  | 'insulation_td';

function getGrowthStatusStyles(status: PrpdGrowthStatus) {
  switch (status) {
    case 'critical_escalation':
      return {
        container: 'bg-red-50/70 border-red-200 text-red-900',
        badge: 'bg-red-100 text-red-900 border-red-300',
        dot: 'bg-red-600'
      };
    case 'accelerating_growth':
      return {
        container: 'bg-orange-50/70 border-orange-200 text-orange-900',
        badge: 'bg-orange-100 text-orange-900 border-orange-300',
        dot: 'bg-orange-600'
      };
    case 'gradual_increase':
      return {
        container: 'bg-amber-50/70 border-amber-200 text-amber-900',
        badge: 'bg-amber-100 text-amber-900 border-amber-300',
        dot: 'bg-amber-500'
      };
    case 'improving':
      return {
        container: 'bg-emerald-50/70 border-emerald-200 text-emerald-900',
        badge: 'bg-emerald-100 text-emerald-900 border-emerald-300',
        dot: 'bg-emerald-600'
      };
    case 'stable':
      return {
        container: 'bg-sky-50/70 border-sky-200 text-sky-900',
        badge: 'bg-sky-100 text-sky-900 border-sky-300',
        dot: 'bg-sky-600'
      };
    default:
      return {
        container: 'bg-slate-50 border-slate-200 text-slate-800',
        badge: 'bg-slate-100 text-slate-800 border-slate-300',
        dot: 'bg-slate-500'
      };
  }
}

function getSeverityTextStyle(severity: string): string {
  const s = severity.toLowerCase();
  if (s === 'critical' || s === 'severe') return 'text-red-700 bg-red-50 border-red-200';
  if (s === 'high' || s === 'warning') return 'text-orange-700 bg-orange-50 border-orange-200';
  if (s === 'moderate' || s === 'advisory' || s === 'medium') return 'text-amber-800 bg-amber-50 border-amber-200';
  if (s === 'normal' || s === 'safe' || s === 'low') return 'text-emerald-700 bg-emerald-50 border-emerald-200';
  return 'text-slate-600 bg-slate-50 border-slate-200';
}

function formatSignedDelta(val: number | null, unit: string, pct: number | null = null): string {
  if (val === null) return '—';
  const sign = val > 0 ? '+' : '';
  const pctStr = pct !== null ? ` (${pct > 0 ? '+' : ''}${pct}%)` : '';
  return `${sign}${val}${unit ? ` ${unit}` : ''}${pctStr}`;
}

function formatPctOnly(fromVal: number | null, toVal: number | null): string | null {
  if (fromVal === null || toVal === null || fromVal === 0) return null;
  const pct = Math.round(((toVal - fromVal) / Math.abs(fromVal)) * 1000) / 10;
  return `${pct > 0 ? '+' : ''}${pct}%`;
}

export default function DiagnosticTrendsAndPrpdGrowth({
  asset,
  history = []
}: DiagnosticTrendsAndPrpdGrowthProps) {
  const [trendTab, setTrendTab] = useState<TrendSubTab>('overview');
  const [zoomImage, setZoomImage] = useState<{ url: string; title: string } | null>(null);
  const [imgErrors, setImgErrors] = useState<Record<string, boolean>>({});

  const timeline = useMemo(
    () => buildDiagnosticTimeline(asset, history),
    [asset, history]
  );

  const growth = useMemo(() => analyzePrpdGrowth(timeline), [timeline]);

  const [compareIdxA, setCompareIdxA] = useState<number>(0);
  const [compareIdxB, setCompareIdxB] = useState<number>(0);

  useEffect(() => {
    if (growth.records.length >= 2) {
      setCompareIdxA(0);
      setCompareIdxB(growth.records.length - 1);
    } else {
      setCompareIdxA(0);
      setCompareIdxB(0);
    }
    setImgErrors({});
  }, [asset.equipmentId, growth.records.length]);

  const chartData = useMemo(() => {
    return timeline.map((pt: DiagnosticTimelinePoint) => ({
      ...pt,
      stepTag: `#${pt.index}`,
      resolvedPdAmp:
        pt.onlinePrpdPeakAmplitude ??
        (pt.onlinePdAmplitude > 0 ? pt.onlinePdAmplitude : pt.externalDischarge),
      resolvedPdUnit: pt.onlinePrpdPeakAmplitude !== null ? 'mV/pC' : 'pC',
      tdLossDisplay: pt.tdStage2Mean ?? 0
    }));
  }, [timeline]);

  const prpdChartData = useMemo(() => {
    return growth.records.map((rec: PrpdStepRecord) => ({
      stepLabel: `#${rec.stepIndex} · ${rec.point.displayLabel}`,
      displayLabel: rec.point.displayLabel,
      timestamp: rec.point.timestamp,
      peakAmplitude: rec.peakAmplitude ?? 0,
      avgAmplitude: rec.avgAmplitude ?? null,
      pulseRate: rec.pulseRate ?? 0,
      phaseSpanDeg: rec.phaseSpanDeg ?? 0,
      severity: rec.severity,
      defectType: rec.defectType
    }));
  }, [growth.records]);

  const firstPoint = timeline[0] || null;
  const latestPoint = timeline[timeline.length - 1] || null;

  const loadDeltaAbs =
    firstPoint && latestPoint && timeline.length > 1
      ? Math.round((latestPoint.loadCurrent - firstPoint.loadCurrent) * 100) / 100
      : null;
  const loadDeltaPct =
    firstPoint && latestPoint && timeline.length > 1
      ? formatPctOnly(firstPoint.loadCurrent, latestPoint.loadCurrent)
      : null;

  const latestPdAmp =
    latestPoint?.onlinePrpdPeakAmplitude ??
    (latestPoint && latestPoint.onlinePdAmplitude > 0
      ? latestPoint.onlinePdAmplitude
      : latestPoint?.externalDischarge ?? null);
  const latestPdAmpUnit =
    latestPoint?.onlinePrpdPeakAmplitude !== null && latestPoint?.onlinePrpdPeakAmplitude !== undefined
      ? 'mV/pC'
      : 'pC';

  const compareRecA = growth.records[compareIdxA] || growth.baseline;
  const compareRecB = growth.records[compareIdxB] || growth.latest;

  const pairAmpDelta =
    compareRecA &&
    compareRecB &&
    compareRecA.peakAmplitude !== null &&
    compareRecB.peakAmplitude !== null
      ? Math.round((compareRecB.peakAmplitude - compareRecA.peakAmplitude) * 100) / 100
      : null;
  const pairAmpPct =
    compareRecA &&
    compareRecB &&
    compareRecA.peakAmplitude !== null &&
    compareRecB.peakAmplitude !== null &&
    compareRecA.peakAmplitude !== 0
      ? Math.round(
          ((compareRecB.peakAmplitude - compareRecA.peakAmplitude) /
            Math.abs(compareRecA.peakAmplitude)) *
            1000
        ) / 10
      : null;

  const pairPulseDelta =
    compareRecA &&
    compareRecB &&
    compareRecA.pulseRate !== null &&
    compareRecB.pulseRate !== null
      ? Math.round((compareRecB.pulseRate - compareRecA.pulseRate) * 100) / 100
      : null;
  const pairPulsePct =
    compareRecA &&
    compareRecB &&
    compareRecA.pulseRate !== null &&
    compareRecB.pulseRate !== null &&
    compareRecA.pulseRate !== 0
      ? Math.round(
          ((compareRecB.pulseRate - compareRecA.pulseRate) / Math.abs(compareRecA.pulseRate)) *
            1000
        ) / 10
      : null;

  const pairPhaseDelta =
    compareRecA &&
    compareRecB &&
    compareRecA.phaseSpanDeg !== null &&
    compareRecB.phaseSpanDeg !== null
      ? Math.round((compareRecB.phaseSpanDeg - compareRecA.phaseSpanDeg) * 10) / 10
      : null;

  const growthStyles = getGrowthStatusStyles(growth.status);

  if (timeline.length === 0) {
    return (
      <div className="border border-slate-200 rounded-xl p-10 text-center bg-slate-50/50 space-y-2">
        <Activity className="w-8 h-8 text-slate-300 mx-auto" />
        <p className="text-xs font-bold text-slate-700 uppercase tracking-wider">
          No Diagnostic Timeline Available
        </p>
        <p className="text-xs text-slate-500 max-w-md mx-auto">
          Submit an engineering inspection via <span className="font-semibold text-slate-700">Submit Log</span> (Wizard Steps 2–5) to populate parameter trend charts and PRPD pattern growth analysis.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Baseline-only informational banner when exactly 1 record exists */}
      {timeline.length === 1 && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-lg px-4 py-2.5 text-xs">
          <div className="flex items-center gap-2 text-slate-800 font-semibold">
            <Layers className="w-4 h-4 text-purple-700 shrink-0" />
            <span>
              1 Baseline Record Logged (<span className="font-mono">{timeline[0].timestamp}</span>)
            </span>
          </div>
          <span className="text-[11px] text-slate-500">
            Submit additional inspections in Submit Log to plot multi-point parameter slopes and PRPD growth deltas.
          </span>
        </div>
      )}

      {/* TOP 4-COLUMN EXECUTIVE KPI STRIP */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        {/* KPI 1: Load Current */}
        <div className="bg-white border border-slate-200 rounded-lg p-3.5 flex flex-col justify-between gap-1.5">
          <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
            <span>Load Current</span>
            <Zap className="w-3.5 h-3.5 text-purple-600 shrink-0" />
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-xl font-bold font-mono tabular-nums text-slate-900">
              {latestPoint ? `${latestPoint.loadCurrent}` : '—'}
              <span className="text-xs font-normal text-slate-500 ml-1">A</span>
            </span>
            <span className="text-[11px] font-mono tabular-nums text-slate-600">
              {timeline.length > 1 && loadDeltaAbs !== null
                ? `${loadDeltaAbs > 0 ? '+' : ''}${loadDeltaAbs} A${loadDeltaPct ? ` (${loadDeltaPct})` : ''}`
                : 'Baseline'}
            </span>
          </div>
          <div className="text-[11px] text-slate-500 font-mono truncate">
            Sheath {latestPoint?.sheathCurrent ?? 0} A · Temp {latestPoint?.surfaceTemperature ?? 0} °C
          </div>
        </div>

        {/* KPI 2: Online PD Amplitude */}
        <div className="bg-white border border-slate-200 rounded-lg p-3.5 flex flex-col justify-between gap-1.5">
          <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
            <span>Online PD Amplitude</span>
            <Activity className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-xl font-bold font-mono tabular-nums text-slate-900">
              {latestPdAmp !== null ? latestPdAmp : '—'}
              <span className="text-xs font-normal text-slate-500 ml-1">{latestPdAmpUnit}</span>
            </span>
            <span
              className={`text-[11px] font-mono tabular-nums font-semibold ${
                growth.ampChangeAbs !== null && growth.ampChangeAbs > 0
                  ? 'text-red-700'
                  : growth.ampChangeAbs !== null && growth.ampChangeAbs < 0
                  ? 'text-emerald-700'
                  : 'text-slate-600'
              }`}
            >
              {growth.records.length > 1
                ? formatSignedDelta(growth.ampChangeAbs, '', growth.ampChangePct)
                : 'Baseline'}
            </span>
          </div>
          <div className="text-[11px] text-slate-500 font-mono truncate">
            Avg {latestPoint?.onlinePrpdAvgAmplitude ?? '—'} · Ext {latestPoint?.externalDischarge ?? 0} pC
          </div>
        </div>

        {/* KPI 3: Online PD Pulse Rate */}
        <div className="bg-white border border-slate-200 rounded-lg p-3.5 flex flex-col justify-between gap-1.5">
          <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
            <span>PD Pulse Rate</span>
            <TrendingUp className="w-3.5 h-3.5 text-fuchsia-600 shrink-0" />
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-xl font-bold font-mono tabular-nums text-slate-900">
              {latestPoint?.onlinePrpdPulseRate !== null &&
              latestPoint?.onlinePrpdPulseRate !== undefined
                ? latestPoint.onlinePrpdPulseRate
                : '—'}
              <span className="text-xs font-normal text-slate-500 ml-1">pps</span>
            </span>
            <span
              className={`text-[11px] font-mono tabular-nums font-semibold ${
                growth.pulseChangeAbs !== null && growth.pulseChangeAbs > 0
                  ? 'text-red-700'
                  : growth.pulseChangeAbs !== null && growth.pulseChangeAbs < 0
                  ? 'text-emerald-700'
                  : 'text-slate-600'
              }`}
            >
              {growth.records.length > 1
                ? formatSignedDelta(growth.pulseChangeAbs, 'pps', growth.pulseChangePct)
                : 'Baseline'}
            </span>
          </div>
          <div className="text-[11px] text-slate-500 font-mono truncate">
            Phase {latestPoint?.onlinePrpdPhaseRange || 'Not Recorded'}
          </div>
        </div>

        {/* KPI 4: PRPD Growth Verdict */}
        <div className={`border rounded-lg p-3.5 flex flex-col justify-between gap-1.5 ${growthStyles.container}`}>
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider">
            <span>PRPD Growth Verdict</span>
            <span className={`w-2 h-2 rounded-full shrink-0 ${growthStyles.dot}`} />
          </div>
          <div className="text-sm font-bold leading-snug">
            {growth.statusLabel}
          </div>
          <div className="text-[11px] font-mono truncate opacity-90">
            {growth.severityTrajectory.length > 1
              ? growth.severityTrajectory.join(' → ')
              : growth.latest?.severity || 'Awaiting Follow-Up'}
          </div>
        </div>
      </div>

      {/* PART 1: MULTI-PARAMETER CHRONOLOGICAL TREND EXPLORER */}
      <section className="border border-slate-200 rounded-xl bg-white overflow-hidden">
        <div className="px-4 py-3.5 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-slate-50/60">
          <div>
            <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
              Part 1 · Chronological Parameter Trends ({timeline.length} {timeline.length === 1 ? 'Record' : 'Records'})
            </h4>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Time-series trajectory from Submit Log Steps 2, 4 & 5 across every saved inspection timestamp
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'overview', label: 'Core Overview (Load · Amp · Pulse)' },
                { id: 'load_thermal', label: 'Load, Sheath & Temp' },
                { id: 'pd_amplitude', label: 'PD Amplitude' },
                { id: 'pd_pulse_rate', label: 'PD Pulse Rate' },
                { id: 'insulation_td', label: 'Insulation & Tan Delta' }
              ] as { id: TrendSubTab; label: string }[]
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setTrendTab(tab.id)}
                className={`px-3 py-1.5 rounded-md text-[11px] font-semibold border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  trendTab === tab.id
                    ? 'bg-purple-900 text-white border-purple-900'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="p-4">
          {trendTab === 'overview' && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              {/* Chart A: Load Current */}
              <div className="border border-slate-200 rounded-lg p-3.5 bg-slate-50/30">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-bold text-slate-800">Load Current (A)</span>
                  <span className="text-[11px] font-mono tabular-nums text-slate-500">
                    Latest: {latestPoint?.loadCurrent ?? 0} A
                  </span>
                </div>
                <div className="h-[210px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={chartData} margin={{ top: 8, right: 10, left: -12, bottom: 0 }}>
                      <defs>
                        <linearGradient id="gradLoadOverview" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#6d28d9" stopOpacity={0.22} />
                          <stop offset="95%" stopColor="#6d28d9" stopOpacity={0.02} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                      <XAxis dataKey="displayLabel" fontSize={10} stroke="#64748b" />
                      <YAxis fontSize={10} stroke="#64748b" />
                      <Tooltip
                        contentStyle={{ fontSize: 11, borderRadius: 8, borderColor: '#cbd5e1' }}
                        formatter={(value: unknown) => [`${value} A`, 'Load Current']}
                      />
                      <Area
                        type="monotone"
                        dataKey="loadCurrent"
                        stroke="#6d28d9"
                        strokeWidth={2}
                        fill="url(#gradLoadOverview)"
                        dot={{ r: 4, fill: '#6d28d9', strokeWidth: 1.5, stroke: '#fff' }}
                        activeDot={{ r: 6 }}
                        name="Load Current (A)"
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>

              {/* Chart B: Online PD Amplitude */}
              <div className="border border-slate-200 rounded-lg p-3.5 bg-slate-50/30">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-bold text-slate-800">PD Amplitude ({latestPdAmpUnit})</span>
                  <span className="text-[11px] font-mono tabular-nums text-slate-500">
                    Latest: {latestPdAmp ?? 0} {latestPdAmpUnit}
                  </span>
                </div>
                <div className="h-[210px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={chartData} margin={{ top: 8, right: 10, left: -12, bottom: 0 }}>
                      <defs>
                        <linearGradient id="gradPdAmpOverview" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#be185d" stopOpacity={0.22} />
                          <stop offset="95%" stopColor="#be185d" stopOpacity={0.02} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                      <XAxis dataKey="displayLabel" fontSize={10} stroke="#64748b" />
                      <YAxis fontSize={10} stroke="#64748b" />
                      <Tooltip
                        contentStyle={{ fontSize: 11, borderRadius: 8, borderColor: '#cbd5e1' }}
                        formatter={(value: unknown) => [`${value} ${latestPdAmpUnit}`, 'PD Peak Amplitude']}
                      />
                      <Area
                        type="monotone"
                        dataKey="resolvedPdAmp"
                        stroke="#be185d"
                        strokeWidth={2}
                        fill="url(#gradPdAmpOverview)"
                        dot={{ r: 4, fill: '#be185d', strokeWidth: 1.5, stroke: '#fff' }}
                        activeDot={{ r: 6 }}
                        name="PD Amplitude"
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>

              {/* Chart C: PD Pulse Rate */}
              <div className="border border-slate-200 rounded-lg p-3.5 bg-slate-50/30">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-bold text-slate-800">PD Pulse Rate (pps)</span>
                  <span className="text-[11px] font-mono tabular-nums text-slate-500">
                    Latest: {latestPoint?.onlinePrpdPulseRate ?? 0} pps
                  </span>
                </div>
                <div className="h-[210px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={chartData} margin={{ top: 8, right: 10, left: -12, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                      <XAxis dataKey="displayLabel" fontSize={10} stroke="#64748b" />
                      <YAxis fontSize={10} stroke="#64748b" />
                      <Tooltip
                        contentStyle={{ fontSize: 11, borderRadius: 8, borderColor: '#cbd5e1' }}
                        formatter={(value: unknown) => [`${value} pps`, 'Pulse Repetition Rate']}
                      />
                      <Bar
                        dataKey="chartPdPulseRate"
                        fill="#4f46e5"
                        fillOpacity={0.28}
                        radius={[3, 3, 0, 0]}
                        maxBarSize={32}
                        name="Pulse Rate (pps)"
                      />
                      <Line
                        type="monotone"
                        dataKey="chartPdPulseRate"
                        stroke="#4338ca"
                        strokeWidth={2}
                        dot={{ r: 4, fill: '#4338ca', strokeWidth: 1.5, stroke: '#fff' }}
                        activeDot={{ r: 6 }}
                        name="Pulse Rate Trend"
                      />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          )}

          {trendTab === 'load_thermal' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="border border-slate-200 rounded-lg p-3.5 bg-slate-50/30">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-bold text-slate-800">Load & Sheath Current (A) + Ratio (%)</span>
                  <span className="text-[11px] font-mono text-slate-500">Target Sheath/Load &lt; 20%</span>
                </div>
                <div className="h-[240px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={chartData} margin={{ top: 8, right: 8, left: -10, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                      <XAxis dataKey="displayLabel" fontSize={10} stroke="#64748b" />
                      <YAxis yAxisId="left" fontSize={10} stroke="#64748b" />
                      <YAxis yAxisId="right" orientation="right" fontSize={10} stroke="#0f766e" unit="%" />
                      <Tooltip contentStyle={{ fontSize: 11, borderRadius: 8, borderColor: '#cbd5e1' }} />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <Line
                        yAxisId="left"
                        type="monotone"
                        dataKey="loadCurrent"
                        stroke="#6d28d9"
                        strokeWidth={2}
                        dot={{ r: 4 }}
                        name="Load Current (A)"
                      />
                      <Line
                        yAxisId="left"
                        type="monotone"
                        dataKey="sheathCurrent"
                        stroke="#db2777"
                        strokeWidth={2}
                        dot={{ r: 4 }}
                        name="Sheath Current (A)"
                      />
                      <Bar
                        yAxisId="right"
                        dataKey="sheathToLoadRatioPct"
                        fill="#0d9488"
                        fillOpacity={0.25}
                        maxBarSize={28}
                        radius={[3, 3, 0, 0]}
                        name="Sheath/Load Ratio (%)"
                      />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="border border-slate-200 rounded-lg p-3.5 bg-slate-50/30">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                    <Thermometer className="w-3.5 h-3.5 text-orange-600" />
                    Surface Temperature (°C)
                  </span>
                  <span className="text-[11px] font-mono text-orange-700">Threshold: 70 °C</span>
                </div>
                <div className="h-[240px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={chartData} margin={{ top: 8, right: 12, left: -10, bottom: 0 }}>
                      <defs>
                        <linearGradient id="gradTemp" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#ea580c" stopOpacity={0.22} />
                          <stop offset="95%" stopColor="#ea580c" stopOpacity={0.02} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                      <XAxis dataKey="displayLabel" fontSize={10} stroke="#64748b" />
                      <YAxis fontSize={10} stroke="#64748b" domain={[0, 'auto']} />
                      <Tooltip
                        contentStyle={{ fontSize: 11, borderRadius: 8, borderColor: '#cbd5e1' }}
                        formatter={(value: unknown) => [`${value} °C`, 'Surface Temp']}
                      />
                      <ReferenceLine
                        y={70}
                        stroke="#dc2626"
                        strokeDasharray="4 4"
                        label={{ value: '70°C Limit', position: 'insideTopRight', fontSize: 10, fill: '#dc2626' }}
                      />
                      <Area
                        type="monotone"
                        dataKey="surfaceTemperature"
                        stroke="#ea580c"
                        strokeWidth={2}
                        fill="url(#gradTemp)"
                        dot={{ r: 4, fill: '#ea580c', stroke: '#fff', strokeWidth: 1.5 }}
                        name="Surface Temp (°C)"
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          )}

          {trendTab === 'pd_amplitude' && (
            <div className="border border-slate-200 rounded-lg p-3.5 bg-slate-50/30">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <span className="text-xs font-bold text-slate-800">
                  PD Amplitude Multi-Source Breakdown (Wizard Step 2 Online/External pC · Step 4 HFCT Peak mV/pC · Step 5 Offline Qmax nC)
                </span>
              </div>
              <div className="h-[260px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={chartData} margin={{ top: 8, right: 12, left: -10, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                    <XAxis dataKey="displayLabel" fontSize={10} stroke="#64748b" />
                    <YAxis yAxisId="left" fontSize={10} stroke="#64748b" />
                    <YAxis yAxisId="right" orientation="right" fontSize={10} stroke="#0284c7" />
                    <Tooltip contentStyle={{ fontSize: 11, borderRadius: 8, borderColor: '#cbd5e1' }} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Line
                      yAxisId="left"
                      type="monotone"
                      dataKey="onlinePrpdPeakAmplitude"
                      stroke="#be185d"
                      strokeWidth={2.5}
                      dot={{ r: 4 }}
                      connectNulls
                      name="Step 4 HFCT Peak (mV/pC)"
                    />
                    <Line
                      yAxisId="left"
                      type="monotone"
                      dataKey="onlinePdAmplitude"
                      stroke="#7c3aed"
                      strokeWidth={1.8}
                      strokeDasharray="4 4"
                      dot={{ r: 3.5 }}
                      name="Step 2 Online PD (pC)"
                    />
                    <Line
                      yAxisId="left"
                      type="monotone"
                      dataKey="externalDischarge"
                      stroke="#f59e0b"
                      strokeWidth={1.8}
                      dot={{ r: 3.5 }}
                      name="Step 2 External PD (pC)"
                    />
                    <Bar
                      yAxisId="right"
                      dataKey="offlineMaxDischargeNc"
                      fill="#0284c7"
                      fillOpacity={0.28}
                      maxBarSize={26}
                      radius={[3, 3, 0, 0]}
                      name="Step 5 Offline Qmax (nC)"
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          {trendTab === 'pd_pulse_rate' && (
            <div className="border border-slate-200 rounded-lg p-3.5 bg-slate-50/30">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <span className="text-xs font-bold text-slate-800">
                  Online PD Pulse Repetition Rate (pps) vs. Peak Discharge Amplitude (mV/pC)
                </span>
                <span className="text-[11px] font-mono text-slate-500">
                  Simultaneous rise indicates active cavity/treeing propagation
                </span>
              </div>
              <div className="h-[260px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={chartData} margin={{ top: 8, right: 12, left: -10, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                    <XAxis dataKey="displayLabel" fontSize={10} stroke="#64748b" />
                    <YAxis yAxisId="pulse" fontSize={10} stroke="#4338ca" />
                    <YAxis yAxisId="amp" orientation="right" fontSize={10} stroke="#be185d" />
                    <Tooltip contentStyle={{ fontSize: 11, borderRadius: 8, borderColor: '#cbd5e1' }} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar
                      yAxisId="pulse"
                      dataKey="chartPdPulseRate"
                      fill="#4f46e5"
                      fillOpacity={0.35}
                      maxBarSize={36}
                      radius={[3, 3, 0, 0]}
                      name="Pulse Rate (pps)"
                    />
                    <Line
                      yAxisId="amp"
                      type="monotone"
                      dataKey="resolvedPdAmp"
                      stroke="#be185d"
                      strokeWidth={2.5}
                      dot={{ r: 4, fill: '#be185d', stroke: '#fff', strokeWidth: 1.5 }}
                      name="Peak Amplitude (mV/pC)"
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          {trendTab === 'insulation_td' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="border border-slate-200 rounded-lg p-3.5 bg-slate-50/30">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                    Insulation Resistance (GΩ)
                  </span>
                  <span className="text-[11px] font-mono text-emerald-700">Min Safe: 1.0 GΩ</span>
                </div>
                <div className="h-[240px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={chartData} margin={{ top: 8, right: 12, left: -10, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                      <XAxis dataKey="displayLabel" fontSize={10} stroke="#64748b" />
                      <YAxis fontSize={10} stroke="#64748b" />
                      <Tooltip
                        contentStyle={{ fontSize: 11, borderRadius: 8, borderColor: '#cbd5e1' }}
                        formatter={(value: unknown) => [`${value} GΩ`, 'Insulation Resistance']}
                      />
                      <ReferenceLine
                        y={1}
                        stroke="#dc2626"
                        strokeDasharray="4 4"
                        label={{ value: '1.0 GΩ Min', position: 'insideTopRight', fontSize: 10, fill: '#dc2626' }}
                      />
                      <Line
                        type="monotone"
                        dataKey="insulationResistance"
                        stroke="#059669"
                        strokeWidth={2.5}
                        dot={{ r: 4, fill: '#059669', stroke: '#fff', strokeWidth: 1.5 }}
                        name="Insulation Resistance (GΩ)"
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>

              <div className="border border-slate-200 rounded-lg p-3.5 bg-slate-50/30">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-bold text-slate-800">
                    Tan Delta Loss (1.0 U₀ Mean / Amp) & ΔTD Tip-Up [10⁻³]
                  </span>
                  <span className="text-[11px] font-mono text-slate-500">
                    {latestPoint?.tdIeee4002Criteria || latestPoint?.tanDelta || 'No record'}
                  </span>
                </div>
                <div className="h-[240px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <ComposedChart data={chartData} margin={{ top: 8, right: 12, left: -10, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                      <XAxis dataKey="displayLabel" fontSize={10} stroke="#64748b" />
                      <YAxis fontSize={10} stroke="#64748b" />
                      <Tooltip contentStyle={{ fontSize: 11, borderRadius: 8, borderColor: '#cbd5e1' }} />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <Line
                        type="monotone"
                        dataKey="tdLossDisplay"
                        stroke="#9333ea"
                        strokeWidth={2.5}
                        dot={{ r: 4 }}
                        name="TD Mean / Loss (10⁻³)"
                      />
                      <Bar
                        dataKey="tdDeltaTipUp"
                        fill="#d946ef"
                        fillOpacity={0.3}
                        maxBarSize={28}
                        radius={[3, 3, 0, 0]}
                        name="ΔTD Tip-Up (10⁻³)"
                      />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* PART 2: PRPD PATTERN CHANGING ANALYSIS */}
      <section className="border border-slate-200 rounded-xl bg-white overflow-hidden">
        <div className="px-4 py-3.5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-slate-50/60">
          <div>
            <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
              Part 2 · PRPD Pattern Changing Analysis (Record-over-Record Growth)
            </h4>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Quantifies Peak Amplitude growth, Pulse Rate acceleration, Phase Window expansion (°), and Defect Class transitions
            </p>
          </div>

          <span
            className={`px-2.5 py-1 rounded-md border text-[11px] font-bold whitespace-nowrap shrink-0 flex items-center gap-1.5 ${growthStyles.badge}`}
          >
            <span className={`w-1.5 h-1.5 rounded-full ${growthStyles.dot}`} />
            <span>{growth.statusLabel}</span>
          </span>
        </div>

        <div className="p-4 space-y-5">
          {growth.records.length === 0 ? (
            <div className="border border-dashed border-slate-200 rounded-lg p-8 text-center bg-slate-50/40">
              <p className="text-xs font-semibold text-slate-700">
                No Online PRPD captures or PD amplitude records logged yet.
              </p>
              <p className="text-[11px] text-slate-500 mt-1">
                Submit Wizard Step 4 (Online Measurement) in Submit Log to capture PRPD image, amplitude (mV/pC), pulse rate (pps), phase range, and defect class.
              </p>
            </div>
          ) : (
            <>
              {/* Dual-Series PRPD Growth Trajectory Chart + Summary Notes */}
              <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
                <div className="xl:col-span-2 border border-slate-200 rounded-lg p-3.5 bg-slate-50/30">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-xs font-bold text-slate-800">
                      PRPD Growth Trajectory Across Inspection Records
                    </span>
                    <span className="text-[11px] font-mono text-slate-500">
                      {growth.records.length} PRPD Step{growth.records.length > 1 ? 's' : ''}
                    </span>
                  </div>
                  <div className="h-[220px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <ComposedChart data={prpdChartData} margin={{ top: 8, right: 12, left: -10, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                        <XAxis dataKey="displayLabel" fontSize={10} stroke="#64748b" />
                        <YAxis yAxisId="amp" fontSize={10} stroke="#be185d" />
                        <YAxis yAxisId="pulse" orientation="right" fontSize={10} stroke="#4338ca" />
                        <Tooltip contentStyle={{ fontSize: 11, borderRadius: 8, borderColor: '#cbd5e1' }} />
                        <Legend wrapperStyle={{ fontSize: 11 }} />
                        <Line
                          yAxisId="amp"
                          type="monotone"
                          dataKey="peakAmplitude"
                          stroke="#be185d"
                          strokeWidth={2.5}
                          dot={{ r: 4.5, fill: '#be185d', stroke: '#fff', strokeWidth: 1.5 }}
                          name="Peak Amp (mV/pC)"
                        />
                        <Bar
                          yAxisId="pulse"
                          dataKey="pulseRate"
                          fill="#4f46e5"
                          fillOpacity={0.3}
                          maxBarSize={30}
                          radius={[3, 3, 0, 0]}
                          name="Pulse Rate (pps)"
                        />
                      </ComposedChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                {/* Data-driven PRPD Engineering Growth Notes */}
                <div className="border border-slate-200 rounded-lg p-3.5 bg-slate-50/40 flex flex-col justify-between gap-3">
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                        Diagnostic Progression Notes
                      </span>
                      {growth.severityEscalated && (
                        <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
                      )}
                    </div>
                    <ul className="space-y-2 text-[11px] text-slate-700 leading-relaxed">
                      {growth.engineeringNotes.map((note, idx) => (
                        <li key={idx} className="flex items-start gap-2">
                          <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-purple-700 shrink-0" />
                          <span>{note}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  {growth.records.length > 1 && (
                    <div className="pt-2.5 border-t border-slate-200 grid grid-cols-3 gap-2 text-[11px]">
                      <div>
                        <span className="text-slate-500 block">Amp Growth</span>
                        <span className="font-mono font-bold text-slate-900">
                          {formatSignedDelta(growth.ampChangeAbs, '', growth.ampChangePct)}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500 block">Pulse Growth</span>
                        <span className="font-mono font-bold text-slate-900">
                          {formatSignedDelta(growth.pulseChangeAbs, '', growth.pulseChangePct)}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500 block">Phase Span</span>
                        <span className="font-mono font-bold text-slate-900">
                          {growth.phaseSpanChangeDeg !== null
                            ? `${growth.phaseSpanChangeDeg > 0 ? '+' : ''}${growth.phaseSpanChangeDeg}°`
                            : '—'}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Side-by-Side PRPD Visual & Pattern Comparison */}
              {growth.records.length >= 2 && compareRecA && compareRecB ? (
                <div className="border border-slate-200 rounded-lg p-4 bg-slate-50/30 space-y-4">
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <div>
                      <h5 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                        Side-by-Side PRPD Pattern Comparison
                      </h5>
                      <p className="text-[11px] text-slate-500">
                        Compare any two inspection captures to inspect visual discharge clustering and parameter drift
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <select
                        aria-label="Select Baseline PRPD Record"
                        value={compareIdxA}
                        onChange={(e) => setCompareIdxA(Number(e.target.value))}
                        className="border border-slate-200 bg-white rounded-md px-2.5 py-1.5 text-[11px] font-mono text-slate-800"
                      >
                        {growth.records.map((r, i) => (
                          <option key={r.point.id} value={i}>
                            A: #{r.stepIndex} ({r.point.displayLabel})
                          </option>
                        ))}
                      </select>
                      <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <select
                        aria-label="Select Comparison PRPD Record"
                        value={compareIdxB}
                        onChange={(e) => setCompareIdxB(Number(e.target.value))}
                        className="border border-slate-200 bg-white rounded-md px-2.5 py-1.5 text-[11px] font-mono text-slate-800"
                      >
                        {growth.records.map((r, i) => (
                          <option key={r.point.id} value={i}>
                            B: #{r.stepIndex} ({r.point.displayLabel})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Delta strip between A and B */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 bg-white border border-slate-200 rounded-lg p-3 text-xs">
                    <div>
                      <span className="text-[10px] font-semibold text-slate-500 uppercase block">Amplitude Δ (A → B)</span>
                      <span className="font-mono font-bold text-slate-900">
                        {formatSignedDelta(pairAmpDelta, 'mV/pC', pairAmpPct)}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] font-semibold text-slate-500 uppercase block">Pulse Rate Δ (A → B)</span>
                      <span className="font-mono font-bold text-slate-900">
                        {formatSignedDelta(pairPulseDelta, 'pps', pairPulsePct)}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] font-semibold text-slate-500 uppercase block">Phase Span Δ</span>
                      <span className="font-mono font-bold text-slate-900">
                        {pairPhaseDelta !== null ? `${pairPhaseDelta > 0 ? '+' : ''}${pairPhaseDelta}°` : '—'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] font-semibold text-slate-500 uppercase block">Defect / Severity Shift</span>
                      <span className="font-mono font-semibold text-slate-900 truncate block">
                        {compareRecA.severity} → {compareRecB.severity}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {[
                      { label: 'Record A', rec: compareRecA, keyPrefix: 'A' },
                      { label: 'Record B', rec: compareRecB, keyPrefix: 'B' }
                    ].map(({ label, rec, keyPrefix }) => {
                      const errKey = `${keyPrefix}-${rec.point.id}`;
                      const hasImg = Boolean(rec.imageUrl) && !imgErrors[errKey];
                      return (
                        <div key={errKey} className="border border-slate-200 rounded-lg bg-white overflow-hidden">
                          <div className="px-3 py-2 border-b border-slate-200 flex items-center justify-between text-[11px] bg-slate-50">
                            <span className="font-bold text-slate-800">
                              {label} · #{rec.stepIndex} (<span className="font-mono">{rec.point.timestamp}</span>)
                            </span>
                            <span className={`px-2 py-0.5 rounded border text-[10px] font-semibold ${getSeverityTextStyle(rec.severity)}`}>
                              {rec.severity}
                            </span>
                          </div>
                          <div className="p-3 space-y-2.5">
                            {hasImg ? (
                              <div className="relative group bg-slate-900 rounded-md overflow-hidden border border-slate-200 h-[190px] flex items-center justify-center">
                                <img
                                  src={rec.imageUrl}
                                  alt={`PRPD Record ${rec.stepIndex}`}
                                  referrerPolicy="no-referrer"
                                  onError={() => setImgErrors(prev => ({ ...prev, [errKey]: true }))}
                                  className="w-full h-full object-contain"
                                />
                                <div className="absolute top-2 right-2 flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setZoomImage({
                                        url: rec.imageUrl,
                                        title: `PRPD #${rec.stepIndex} (${rec.point.timestamp})`
                                      })
                                    }
                                    className="bg-slate-900/80 hover:bg-slate-900 text-white p-1.5 rounded cursor-pointer"
                                    title="Zoom PRPD Image"
                                  >
                                    <ZoomIn className="w-3.5 h-3.5" />
                                  </button>
                                  <a
                                    href={rec.imageUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="bg-slate-900/80 hover:bg-slate-900 text-white p-1.5 rounded"
                                    title="Open in Drive"
                                  >
                                    <ExternalLink className="w-3.5 h-3.5" />
                                  </a>
                                </div>
                              </div>
                            ) : (
                              <div className="h-[190px] rounded-md border border-dashed border-slate-200 bg-slate-50 flex flex-col items-center justify-center text-slate-400 text-[11px] gap-1.5">
                                <ImageOff className="w-5 h-5" />
                                <span>{rec.imageUrl ? 'PRPD image unavailable' : 'No PRPD image uploaded'}</span>
                              </div>
                            )}

                            <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
                              <div className="text-slate-500">
                                Peak Amp: <strong className="font-mono text-slate-900">{rec.peakAmplitude ?? '—'} mV/pC</strong>
                              </div>
                              <div className="text-slate-500">
                                Pulse Rate: <strong className="font-mono text-slate-900">{rec.pulseRate ?? '—'} pps</strong>
                              </div>
                              <div className="text-slate-500 truncate">
                                Phase: <strong className="font-mono text-slate-900">{rec.phaseRange || '—'}</strong>
                              </div>
                              <div className="text-slate-500 truncate">
                                Defect: <strong className="text-slate-900">{rec.defectType}</strong>
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : growth.baseline ? (
                <div className="border border-slate-200 rounded-lg p-4 bg-slate-50/40 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <span className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                      Baseline PRPD Fingerprint (#1 · {growth.baseline.point.timestamp})
                    </span>
                    <p className="text-[11px] text-slate-600">
                      Channel/Phase: <span className="font-mono font-semibold">{growth.baseline.channelPhase}</span> · Peak Amp:{' '}
                      <span className="font-mono font-semibold">{growth.baseline.peakAmplitude ?? '—'} mV/pC</span> · Pulse Rate:{' '}
                      <span className="font-mono font-semibold">{growth.baseline.pulseRate ?? '—'} pps</span> · Defect:{' '}
                      <span className="font-semibold">{growth.baseline.defectType}</span>
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Submit a follow-up inspection in Submit Log → Step 4 to unlock side-by-side PRPD comparison and growth deltas.
                    </p>
                  </div>
                  {growth.baseline.imageUrl && (
                    <button
                      type="button"
                      onClick={() =>
                        setZoomImage({
                          url: growth.baseline!.imageUrl,
                          title: `Baseline PRPD (${growth.baseline!.point.timestamp})`
                        })
                      }
                      className="px-3 py-1.5 rounded-md border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-semibold text-slate-700 flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <ZoomIn className="w-3.5 h-3.5" />
                      Inspect Baseline PRPD
                    </button>
                  )}
                </div>
              ) : null}

              {/* Record-by-Record PRPD Progression Table */}
              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                    Record-by-Record PRPD Progression Log
                  </span>
                  <span className="text-[11px] font-mono text-slate-500">
                    Chronological Oldest → Latest
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-[11px]">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-600 font-semibold">
                        <th className="py-2 px-3 whitespace-nowrap">#</th>
                        <th className="py-2 px-3 whitespace-nowrap">Date / Time</th>
                        <th className="py-2 px-3 whitespace-nowrap">PRPD</th>
                        <th className="py-2 px-3 whitespace-nowrap">Channel / Phase</th>
                        <th className="py-2 px-3 text-right whitespace-nowrap">Peak Amp</th>
                        <th className="py-2 px-3 text-right whitespace-nowrap">Step Δ Amp</th>
                        <th className="py-2 px-3 text-right whitespace-nowrap">Pulse Rate</th>
                        <th className="py-2 px-3 text-right whitespace-nowrap">Step Δ Rate</th>
                        <th className="py-2 px-3 whitespace-nowrap">Phase (° Span)</th>
                        <th className="py-2 px-3 whitespace-nowrap">Defect Class</th>
                        <th className="py-2 px-3 whitespace-nowrap">Severity</th>
                        <th className="py-2 px-3 whitespace-nowrap">Change Verdict</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {growth.records.map((rec) => {
                        const rowErrKey = `tbl-${rec.point.id}`;
                        return (
                          <tr key={rec.point.id} className="hover:bg-slate-50/70">
                            <td className="py-2 px-3 font-mono font-bold text-slate-700">#{rec.stepIndex}</td>
                            <td className="py-2 px-3 font-mono text-slate-700 whitespace-nowrap">
                              {rec.point.timestamp}
                            </td>
                            <td className="py-2 px-3">
                              {rec.imageUrl && !imgErrors[rowErrKey] ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setZoomImage({
                                      url: rec.imageUrl,
                                      title: `PRPD #${rec.stepIndex} (${rec.point.timestamp})`
                                    })
                                  }
                                  className="w-10 h-7 rounded border border-slate-200 overflow-hidden bg-slate-900 block cursor-pointer hover:ring-2 hover:ring-purple-500"
                                  title="Click to inspect PRPD capture"
                                >
                                  <img
                                    src={rec.imageUrl}
                                    alt={`PRPD #${rec.stepIndex}`}
                                    referrerPolicy="no-referrer"
                                    onError={() => setImgErrors(prev => ({ ...prev, [rowErrKey]: true }))}
                                    className="w-full h-full object-cover"
                                  />
                                </button>
                              ) : (
                                <span className="text-slate-400">—</span>
                              )}
                            </td>
                            <td className="py-2 px-3 font-mono text-slate-700 whitespace-nowrap">
                              {rec.channelPhase}
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                              {rec.peakAmplitude !== null ? `${rec.peakAmplitude}` : '—'}
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                              {rec.ampDeltaFromPrev === null ? (
                                <span className="text-slate-400">—</span>
                              ) : (
                                <span
                                  className={`inline-flex items-center gap-0.5 font-semibold ${
                                    rec.ampDeltaFromPrev > 0
                                      ? 'text-red-700'
                                      : rec.ampDeltaFromPrev < 0
                                      ? 'text-emerald-700'
                                      : 'text-slate-600'
                                  }`}
                                >
                                  {rec.ampDeltaFromPrev > 0 ? (
                                    <TrendingUp className="w-3 h-3" />
                                  ) : rec.ampDeltaFromPrev < 0 ? (
                                    <TrendingDown className="w-3 h-3" />
                                  ) : (
                                    <Minus className="w-3 h-3" />
                                  )}
                                  {formatSignedDelta(rec.ampDeltaFromPrev, '', rec.ampDeltaPctFromPrev)}
                                </span>
                              )}
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                              {rec.pulseRate !== null ? `${rec.pulseRate} pps` : '—'}
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                              {rec.pulseDeltaFromPrev === null ? (
                                <span className="text-slate-400">—</span>
                              ) : (
                                <span
                                  className={`font-semibold ${
                                    rec.pulseDeltaFromPrev > 0
                                      ? 'text-red-700'
                                      : rec.pulseDeltaFromPrev < 0
                                      ? 'text-emerald-700'
                                      : 'text-slate-600'
                                  }`}
                                >
                                  {formatSignedDelta(rec.pulseDeltaFromPrev, '', rec.pulseDeltaPctFromPrev)}
                                </span>
                              )}
                            </td>
                            <td className="py-2 px-3 font-mono text-slate-700 whitespace-nowrap">
                              {rec.phaseRange || '—'}
                              {rec.phaseSpanDeg !== null ? ` (${rec.phaseSpanDeg}°)` : ''}
                            </td>
                            <td className="py-2 px-3 text-slate-800 whitespace-nowrap">
                              {rec.defectType}
                              {rec.defectChangedFromPrev && (
                                <span className="ml-1.5 text-[10px] font-semibold text-amber-700">
                                  (Shifted)
                                </span>
                              )}
                            </td>
                            <td className="py-2 px-3 whitespace-nowrap">
                              <span
                                className={`px-2 py-0.5 rounded border text-[10px] font-semibold ${getSeverityTextStyle(
                                  rec.severity
                                )}`}
                              >
                                {rec.severity}
                              </span>
                            </td>
                            <td className="py-2 px-3 font-semibold text-slate-800 whitespace-nowrap">
                              {rec.stepVerdict}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>
      </section>

      {/* Lightbox Modal for PRPD Inspection */}
      {zoomImage && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/85 flex items-center justify-center p-4"
          onClick={() => setZoomImage(null)}
        >
          <div
            className="bg-slate-900 border border-slate-700 rounded-xl max-w-4xl w-full overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between text-white">
              <span className="text-xs font-bold font-mono">{zoomImage.title}</span>
              <button
                type="button"
                onClick={() => setZoomImage(null)}
                className="text-slate-400 hover:text-white p-1 rounded cursor-pointer"
                aria-label="Close image preview"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 flex items-center justify-center bg-black max-h-[80vh]">
              <img
                src={zoomImage.url}
                alt={zoomImage.title}
                referrerPolicy="no-referrer"
                className="max-h-[74vh] w-auto object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
