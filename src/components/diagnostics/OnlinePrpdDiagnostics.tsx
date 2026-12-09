import React, { useState, useMemo, useEffect } from 'react';
import { CableAsset } from '../../types';
import { buildDiagnosticTimeline, DiagnosticTimelinePoint } from '../../utils/prpdGrowthAnalysis';
import {
  Layers,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Activity,
  Radio,
  AlertTriangle,
  CheckCircle2,
  Info,
  Maximize2,
  ExternalLink,
  ChevronLeft,
  ChevronRight
} from 'lucide-react';

interface OnlinePrpdDiagnosticsProps {
  asset: CableAsset;
  history?: CableAsset[];
  onEditDiagnostics?: () => void;
  googleToken?: string;
  spreadsheetId?: string;
  driveFolderId?: string;
  onSaveSuccess?: (updatedAsset: CableAsset) => void;
}

export type PrpdPresetId = 'asset_telemetry' | 'benchmark_hfct' | 'benchmark_direct';

export default function OnlinePrpdDiagnostics({
  asset,
  history = []
}: OnlinePrpdDiagnosticsProps) {
  // Determine if asset is 3-phase (RMU, Unit Substation, Switchgear) or single phase
  const isThreePhaseAsset = useMemo(() => {
    const type = (asset.equipmentType || '').toLowerCase();
    return (
      type.includes('ring main unit') ||
      type.includes('unit substation') ||
      type.includes('switchgear') ||
      type.includes('rmu') ||
      type.includes('substation')
    );
  }, [asset.equipmentType]);

  // Build full chronological timeline from history + asset + pdDiagnosticsHistory
  const timeline = useMemo(() => buildDiagnosticTimeline(asset, history), [asset, history]);
  const onlineTimeline = useMemo(() => {
    const withPrpd = timeline.filter((pt) => pt.hasOnlinePrpd);
    return withPrpd.length > 0 ? withPrpd : timeline;
  }, [timeline]);

  const [selectedLogIdx, setSelectedLogIdx] = useState<number>(Math.max(0, onlineTimeline.length - 1));

  useEffect(() => {
    setSelectedLogIdx(Math.max(0, onlineTimeline.length - 1));
  }, [asset.equipmentId, onlineTimeline.length]);

  const activePoint: DiagnosticTimelinePoint | null =
    onlineTimeline[selectedLogIdx] || onlineTimeline[onlineTimeline.length - 1] || null;

  const diag = activePoint?.rawPd || asset.pdDiagnostics || {};
  const resolvedPrpdImage = activePoint?.onlinePrpdImageUrl || diag.onlinePrpdImageUrl || asset.onlinePrpdImageUrl || null;
  const resolvedChannel = activePoint?.onlinePrpdChannel || diag.onlinePrpdChannel || '';
  const resolvedPhase = activePoint?.onlinePrpdPhase || diag.onlinePrpdPhase || asset.onlinePrpdPhase || '';
  const resolvedChannelPhase = [resolvedChannel, resolvedPhase].filter(Boolean).join(' · ');
  const resolvedAmplitude =
    activePoint?.onlinePrpdPeakAmplitude ??
    diag.onlinePrpdAmplitude ??
    diag.onlinePrpdPeakCharge ??
    asset.onlinePrpdAmplitude ??
    asset.onlinePrpdPeakCharge ??
    asset.onlinePdAmplitude;
  const resolvedAvgAmplitude = activePoint?.onlinePrpdAvgAmplitude ?? diag.onlinePrpdAvgAmplitude ?? null;
  const resolvedPulseRate =
    activePoint?.onlinePrpdPulseRate ??
    diag.onlinePrpdRepetitionRate ??
    diag.onlinePrpdPulseRate ??
    asset.onlinePrpdRepetitionRate ??
    asset.onlinePrpdPulseRate;
  const resolvedPhaseRange = activePoint?.onlinePrpdPhaseRange || diag.onlinePrpdPhaseRange || asset.onlinePrpdPhaseRange || '';
  const resolvedDefectType = activePoint?.onlinePrpdDefectType || diag.onlinePrpdDefectType || asset.onlinePrpdDefectType || '';
  const resolvedSeverity = activePoint?.onlinePrpdSeverity || diag.onlinePrpdSeverity || asset.onlinePrpdSeverity || '';
  const resolvedSummary =
    activePoint?.diagnosticSummary || diag.diagnosticSummary || diag.summaryAnalysis || asset.diagnosticSummary || asset.pdDiagnosticSummary || '';
  const resolvedTimestamp = activePoint?.timestamp || diag.timestamp || asset.timestamp || 'N/A';

  const hasRealPrpdData = Boolean(
    resolvedPrpdImage ||
      resolvedPhase ||
      resolvedChannel ||
      (resolvedAmplitude !== undefined && resolvedAmplitude !== null) ||
      (resolvedPulseRate !== undefined && resolvedPulseRate !== null) ||
      resolvedPhaseRange ||
      resolvedDefectType ||
      resolvedSeverity
  );

  const [activePhaseTab, setActivePhaseTab] = useState<'all' | 'A' | 'B' | 'C'>('all');
  const [selectedPreset, setSelectedPreset] = useState<PrpdPresetId>('asset_telemetry');
  const [zoomLevel, setZoomLevel] = useState<number>(1);
  const [showGridOverlay, setShowGridOverlay] = useState<boolean>(true);
  const [showSineWave, setShowSineWave] = useState<boolean>(true);
  const [showThresholdLines, setShowThresholdLines] = useState<boolean>(true);
  const [cursorPos, setCursorPos] = useState<{ xPct: number; yPct: number; phaseDeg: number; ampVal: number } | null>(null);
  const [lightboxOpen, setLightboxOpen] = useState<boolean>(false);
  const [prpdImgError, setPrpdImgError] = useState<boolean>(false);

  // Reset preset back to database telemetry whenever selected asset or record changes
  useEffect(() => {
    setSelectedPreset('asset_telemetry');
    setZoomLevel(1);
    setPrpdImgError(false);
  }, [asset.equipmentId, resolvedPrpdImage]);

  // Direct read-only metrics from Google Sheet Tab 4 Columns K-Q (or optional reference benchmarks)
  const currentMetrics = useMemo(() => {
    if (selectedPreset === 'benchmark_hfct') {
      return {
        hasData: true,
        isReference: true,
        instrument: 'Reference Pattern: HFCT High-Frequency CT Sensor (CIGRE / IEC)',
        channel: 'Reference Channel (Phase A)',
        peakAmplitude: '812.8 mV',
        avgAmplitude: '35.8 mV',
        pulseRate: '263.73 pps',
        defectType: 'Internal Void / Cavity & Bad Contact Discharge',
        severity: 'Critical' as const,
        phaseInception: '85° - 145° (Positive) & 265° - 325° (Negative)',
        ieeeSeverityCode: 'IEEE 400.2 - Reference Alert Example',
        action: 'Reference pattern only. Switch back to "Asset DB Record (Cols K–Q)" to inspect the live database result for this asset.'
      };
    }

    if (selectedPreset === 'benchmark_direct') {
      return {
        hasData: true,
        isReference: true,
        instrument: 'Reference Pattern: Direct MV Acquisition Circuit (CIGRE / IEC)',
        channel: 'Reference Direct Sensor CH1',
        peakAmplitude: '14.5 mV',
        avgAmplitude: '4.8 mV',
        pulseRate: '185.20 pps',
        defectType: 'Internal Void Discharges (Dielectric Cavity)',
        severity: 'Advisory' as const,
        phaseInception: '90° - 135° (Dominant Positive Peak)',
        ieeeSeverityCode: 'IEEE 400.3 - Reference Advisory Example',
        action: 'Reference pattern only. Switch back to "Asset DB Record (Cols K–Q)" to inspect the live database result for this asset.'
      };
    }

    if (!hasRealPrpdData) {
      return {
        hasData: false,
        isReference: false,
        instrument: 'Google Sheet Tab 4 — PD & Diagnostic Data (Columns K–Q)',
        channel: 'Not Recorded',
        peakAmplitude: 'N/A',
        avgAmplitude: 'N/A',
        pulseRate: 'N/A',
        defectType: 'No Online PRPD Record in DB',
        severity: 'None' as const,
        phaseInception: 'Not Recorded',
        ieeeSeverityCode: 'Not Evaluated',
        action:
          'Google Sheet Tab 4 (Columns K–Q) currently contains no recorded online PRPD measurement for this asset. Submit a new log in Submit Log → Step 4 (Online Measurement).'
      };
    }

    const sev = resolvedSeverity || 'Not Evaluated';
    const ieeeCode =
      sev === 'Critical'
        ? 'IEEE 400.2 - Critical Alert'
        : sev === 'High'
        ? 'IEEE 400.2 - High Risk Alert'
        : sev === 'Moderate'
        ? 'IEEE 400.2 - Moderate Warning'
        : sev === 'Advisory'
        ? 'IEEE 400.2 - Level 1 Advisory'
        : sev === 'Normal'
        ? 'IEEE 400.2 - Normal'
        : sev;

    return {
      hasData: true,
      isReference: false,
      instrument: 'Google Sheet Tab 4 — Online HFCT PRPD Record (Columns K–Q)',
      channel: resolvedChannelPhase || 'Not Recorded',
      peakAmplitude: resolvedAmplitude !== undefined && resolvedAmplitude !== null ? `${resolvedAmplitude} mV / pC` : 'Not Recorded',
      avgAmplitude: resolvedAvgAmplitude !== undefined && resolvedAvgAmplitude !== null ? `${resolvedAvgAmplitude} mV / pC` : 'Not Recorded',
      pulseRate: resolvedPulseRate !== undefined && resolvedPulseRate !== null ? `${resolvedPulseRate} pps` : 'Not Recorded',
      defectType: resolvedDefectType || 'Not Recorded',
      severity: sev,
      phaseInception: resolvedPhaseRange || 'Not Recorded',
      ieeeSeverityCode: ieeeCode,
      action: resolvedSummary || 'Online HFCT PRPD parameters loaded directly from Google Sheet Tab 4 (Columns K–Q).'
    };
  }, [
    selectedPreset,
    hasRealPrpdData,
    resolvedChannelPhase,
    resolvedAmplitude,
    resolvedAvgAmplitude,
    resolvedPulseRate,
    resolvedPhaseRange,
    resolvedDefectType,
    resolvedSeverity,
    resolvedSummary
  ]);

  // Historical online PRPD entries across timeline
  const historicalOnlineLogs = useMemo(() => {
    return onlineTimeline.filter((pt) => pt.hasOnlinePrpd);
  }, [onlineTimeline]);

  // Cursor position readout over stage
  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const xPct = Math.max(0, Math.min(100, (x / rect.width) * 100));
    const yPct = Math.max(0, Math.min(100, (y / rect.height) * 100));

    const phaseDeg = Math.round((xPct / 100) * 360);
    const ampVal = Math.round(((50 - yPct) / 50) * 800);
    setCursorPos({ xPct, yPct, phaseDeg, ampVal });
  };

  const handleMouseLeave = () => {
    setCursorPos(null);
  };

  return (
    <div className="space-y-6" id="online-prpd-diagnostics-root">
      {/* Header & Controls */}
      <div className="bg-slate-900 text-white rounded-xl p-5 border border-slate-800 space-y-4">
        <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4 border-b border-slate-800 pb-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
              <span className="font-semibold text-purple-300">Wizard Step 4 · Online HFCT PRPD (Tab 4 Cols K–Q)</span>
              <span aria-hidden="true">·</span>
              <span>{isThreePhaseAsset ? '3-Phase Equipment' : '1-Phase Cable Asset'}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums text-slate-400">{resolvedTimestamp}</span>
            </div>
            <h3 className="text-lg font-bold tracking-tight text-white">
              Phase Resolved Partial Discharge (PRPD) Diagnostic Result
            </h3>
            <p className="text-xs text-slate-400 max-w-2xl">
              Online High-Frequency Current Transformer (HFCT) PRPD capture (Column K) and sensor parameters (Columns L–Q) from Submit Log & Google Sheet Tab 4.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {onlineTimeline.length > 1 && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setSelectedLogIdx(i => Math.max(0, i - 1))}
                  disabled={selectedLogIdx === 0}
                  className="p-1.5 rounded-lg bg-slate-800 border border-slate-700 text-slate-200 hover:bg-slate-700 disabled:opacity-40 cursor-pointer"
                  title="Previous Page 4 inspection"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <select
                  value={selectedLogIdx}
                  onChange={(e) => setSelectedLogIdx(Number(e.target.value))}
                  className="bg-slate-800 border border-slate-700 text-slate-100 rounded-lg px-2.5 py-1.5 text-xs font-mono"
                >
                  {onlineTimeline.map((pt, idx) => (
                    <option key={pt.id} value={idx}>
                      #{idx + 1} · {pt.timestamp}{idx === onlineTimeline.length - 1 ? ' [Latest]' : idx === 0 ? ' [Baseline]' : ''}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setSelectedLogIdx(i => Math.min(onlineTimeline.length - 1, i + 1))}
                  disabled={selectedLogIdx === onlineTimeline.length - 1}
                  className="p-1.5 rounded-lg bg-slate-800 border border-slate-700 text-slate-200 hover:bg-slate-700 disabled:opacity-40 cursor-pointer"
                  title="Next Page 4 inspection"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}
            <div className="text-xs font-medium text-emerald-300 flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 border border-slate-700 whitespace-nowrap shrink-0">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
              <span>Read-Only Telemetry</span>
            </div>
          </div>
        </div>

        {/* Source Selector (DB Record vs Reference Benchmarks) */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setSelectedPreset('asset_telemetry')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors border cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                selectedPreset === 'asset_telemetry'
                  ? 'bg-white text-slate-900 border-white'
                  : 'bg-slate-800 text-slate-200 border-slate-700 hover:bg-slate-700'
              }`}
            >
              <Activity className="w-3.5 h-3.5 text-purple-600" />
              <span>Asset DB Record (Cols K–Q) {hasRealPrpdData ? '· Recorded' : '· Empty'}</span>
            </button>

            <div className="flex items-center gap-1 bg-slate-950 p-1 rounded-lg border border-slate-800">
              <span className="text-[11px] font-medium text-slate-400 px-2">Reference:</span>
              <button
                type="button"
                onClick={() => setSelectedPreset('benchmark_hfct')}
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  selectedPreset === 'benchmark_hfct'
                    ? 'bg-purple-600 text-white'
                    : 'text-slate-300 hover:text-white'
                }`}
                title="CIGRE / IEC Standard Void Discharge Reference"
              >
                Ref 1 (HFCT)
              </button>
              <button
                type="button"
                onClick={() => setSelectedPreset('benchmark_direct')}
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  selectedPreset === 'benchmark_direct'
                    ? 'bg-purple-600 text-white'
                    : 'text-slate-300 hover:text-white'
                }`}
                title="Direct MV Coupling Reference"
              >
                Ref 2 (Direct MV)
              </button>
            </div>
          </div>

          {isThreePhaseAsset && (
            <div className="flex items-center gap-1 bg-purple-950/70 p-1 rounded-xl border border-purple-800">
              <span className="text-[10px] font-bold text-purple-300 px-2 uppercase">Channel Filter:</span>
              {(['all', 'A', 'B', 'C'] as const).map((phase) => (
                <button
                  key={phase}
                  type="button"
                  onClick={() => setActivePhaseTab(phase)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-black transition-all cursor-pointer ${
                    activePhaseTab === phase
                      ? 'bg-purple-500 text-white shadow-xs'
                      : 'text-purple-200 hover:text-white'
                  }`}
                >
                  {phase === 'all' ? 'All Phases' : `Phase ${phase}`}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Main Diagnostic Workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Left / Center: Recorded PRPD Visualizer (8 Cols) */}
        <div className="xl:col-span-8 space-y-4">
          <div className="bg-white rounded-2xl border border-gray-150 p-5 shadow-xs flex flex-col gap-4">
            {/* Visualizer Top Bar */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-gray-100 pb-3">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-purple-50 flex items-center justify-center text-purple-700">
                  <Activity className="w-4 h-4" />
                </div>
                <div>
                  <h4 className="text-xs font-black text-gray-900 uppercase tracking-wider">
                    {selectedPreset === 'asset_telemetry'
                      ? resolvedPrpdImage
                        ? `Recorded PRPD Pattern (Column K) — ${asset.equipmentId}`
                        : `PRPD Telemetry Record — ${asset.equipmentId}`
                      : selectedPreset === 'benchmark_hfct'
                      ? 'Reference Standard 1 — HFCT 22 kV Feeder PRPD'
                      : 'Reference Standard 2 — Direct MV Acquisition Pattern'}
                  </h4>
                  <p className="text-[11px] text-gray-500">
                    {currentMetrics.instrument}
                  </p>
                </div>
              </div>

              {/* Visual Controls */}
              <div className="flex items-center gap-1.5 self-end sm:self-auto">
                {selectedPreset !== 'asset_telemetry' && (
                  <>
                    <button
                      type="button"
                      onClick={() => setShowGridOverlay(!showGridOverlay)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-all cursor-pointer ${
                        showGridOverlay ? 'bg-purple-50 text-purple-700 border-purple-200' : 'bg-gray-50 text-gray-500 border-gray-200'
                      }`}
                    >
                      Grid Lines
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowSineWave(!showSineWave)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-all cursor-pointer ${
                        showSineWave ? 'bg-indigo-50 text-indigo-700 border-indigo-200' : 'bg-gray-50 text-gray-500 border-gray-200'
                      }`}
                    >
                      50 Hz Wave
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowThresholdLines(!showThresholdLines)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-all cursor-pointer ${
                        showThresholdLines ? 'bg-amber-50 text-amber-800 border-amber-200' : 'bg-gray-50 text-gray-500 border-gray-200'
                      }`}
                    >
                      Thresholds
                    </button>
                    <div className="h-4 w-px bg-gray-200 mx-1" />
                  </>
                )}

                <button
                  type="button"
                  onClick={() => setZoomLevel((prev) => Math.min(2.5, prev + 0.25))}
                  className="p-1.5 rounded-lg bg-gray-50 hover:bg-gray-100 border border-gray-200 text-gray-700 cursor-pointer"
                  title="Zoom In"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setZoomLevel((prev) => Math.max(1, prev - 0.25))}
                  className="p-1.5 rounded-lg bg-gray-50 hover:bg-gray-100 border border-gray-200 text-gray-700 cursor-pointer"
                  title="Zoom Out"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setZoomLevel(1)}
                  className="p-1.5 rounded-lg bg-gray-50 hover:bg-gray-100 border border-gray-200 text-gray-700 cursor-pointer"
                  title="Reset Zoom"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setLightboxOpen(true)}
                  className="p-1.5 rounded-lg bg-purple-50 hover:bg-purple-100 border border-purple-200 text-purple-700 cursor-pointer"
                  title="Fullscreen Lightbox"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Interactive Canvas / Image Stage */}
            <div
              className="relative w-full bg-slate-900 rounded-xl overflow-hidden border border-gray-200 select-none min-h-[380px] flex items-center justify-center cursor-crosshair group"
              onMouseMove={handleMouseMove}
              onMouseLeave={handleMouseLeave}
            >
              <div
                className="relative transition-transform duration-150 ease-out flex items-center justify-center w-full"
                style={{ transform: `scale(${zoomLevel})` }}
              >
                {selectedPreset === 'asset_telemetry' ? (
                  resolvedPrpdImage && !prpdImgError ? (
                    <div className="flex flex-col items-center justify-center p-4 w-full">
                      <img
                        src={resolvedPrpdImage}
                        alt={`Online PRPD Pattern for ${asset.equipmentId}`}
                        referrerPolicy="no-referrer"
                        onError={() => setPrpdImgError(true)}
                        className="max-h-[380px] w-auto object-contain rounded-md shadow-md"
                      />
                    </div>
                  ) : (
                    <div className="text-center py-16 px-6 max-w-md mx-auto space-y-4">
                      <div className="w-14 h-14 rounded-xl bg-slate-800 border border-slate-700 flex items-center justify-center mx-auto text-purple-300">
                        <Radio className="w-7 h-7" />
                      </div>
                      <div className="space-y-1.5">
                        <h4 className="text-sm font-bold text-white tracking-wide">
                          {prpdImgError
                            ? 'PRPD Image Preview Unavailable'
                            : hasRealPrpdData
                            ? 'Telemetry Recorded (No PRPD Image Uploaded in Col K)'
                            : 'No Online PRPD Record Found in DB (Cols K–Q)'}
                        </h4>
                        <p className="text-xs text-slate-400 leading-relaxed">
                          {prpdImgError ? (
                            <>
                              Image could not be loaded directly in the browser preview. Use <strong>Open Original Image</strong> below to inspect the archived capture.
                            </>
                          ) : hasRealPrpdData ? (
                            <>
                              Scalar parameters for <span className="font-mono text-purple-300 font-bold">{asset.equipmentId}</span> are recorded in Columns L–Q (displayed on the right), while Column K image URL is empty.
                            </>
                          ) : (
                            <>
                              Google Sheet Tab 4 currently has no online PRPD capture for <span className="font-mono text-purple-300 font-bold">{asset.equipmentId}</span>. Use <strong>Submit Log → Step 4 (Online Measurement)</strong> to submit a record.
                            </>
                          )}
                        </p>
                      </div>
                    </div>
                  )
                ) : selectedPreset === 'benchmark_hfct' ? (
                  <svg viewBox="0 0 600 500" className="w-full max-w-[650px] h-auto bg-[#fafafa] rounded-md shadow-inner">
                    {showGridOverlay && (
                      <g stroke="#e2e8f0" strokeWidth="1">
                        {[0, 75, 150, 225, 300, 375, 450, 525, 600].map((x) => (
                          <line key={`x-${x}`} x1={x} y1="0" x2={x} y2="470" />
                        ))}
                        {[30, 85, 140, 195, 250, 305, 360, 415, 470].map((y) => (
                          <line key={`y-${y}`} x1="0" y1={y} x2="600" y2={y} />
                        ))}
                      </g>
                    )}
                    <line x1="0" y1="250" x2="600" y2="250" stroke="#64748b" strokeWidth="1.5" />
                    {showSineWave && (
                      <path
                        d="M 30,250 C 105,40 180,40 255,250 C 330,460 405,460 480,250 C 517.5,145 555,145 570,250"
                        fill="none"
                        stroke="#3b82f6"
                        strokeWidth="2"
                        opacity="0.85"
                      />
                    )}
                    {showThresholdLines && (
                      <g stroke="#f59e0b" strokeWidth="1.2" strokeDasharray="4 4">
                        <line x1="0" y1="180" x2="600" y2="180" />
                        <text x="530" y="174" fontSize="10" fill="#b45309" fontWeight="bold">291.8 mV</text>
                        <line x1="0" y1="365" x2="600" y2="365" />
                        <text x="530" y="380" fontSize="10" fill="#b45309" fontWeight="bold">-505.4 mV</text>
                      </g>
                    )}
                    <g>
                      <rect x="210" y="240" width="9" height="9" rx="1" fill="#15803d" transform="rotate(45 214 244)" />
                      <rect x="224" y="210" width="10" height="10" rx="1" fill="#22c55e" transform="rotate(45 229 215)" />
                      <rect x="232" y="175" width="11" height="11" rx="1" fill="#f97316" transform="rotate(45 237 180)" />
                      <rect x="234" y="150" width="12" height="12" rx="1" fill="#dc2626" transform="rotate(45 240 156)" />
                      <rect x="515" y="305" width="10" height="10" rx="1" fill="#84cc16" transform="rotate(45 520 310)" />
                      <rect x="535" y="360" width="11" height="11" rx="1" fill="#eab308" transform="rotate(45 540 365)" />
                    </g>
                    <g fontSize="10" fill="#64748b" fontWeight="600">
                      <text x="5" y="35">800</text>
                      <text x="5" y="254">0</text>
                      <text x="5" y="465">-800</text>
                      <text x="30" y="490">0°</text>
                      <text x="180" y="490">90°</text>
                      <text x="330" y="490">180°</text>
                      <text x="480" y="490">270°</text>
                      <text x="575" y="490">360°</text>
                    </g>
                  </svg>
                ) : (
                  <svg viewBox="0 0 600 450" className="w-full max-w-[650px] h-auto bg-[#faf8f2] rounded-md shadow-inner">
                    {showGridOverlay && (
                      <g stroke="#e2d8ce" strokeWidth="1">
                        {[0, 150, 300, 450, 600].map((x) => (
                          <line key={`x2-${x}`} x1={x} y1="0" x2={x} y2="400" />
                        ))}
                        {[40, 130, 220, 310, 400].map((y) => (
                          <line key={`y2-${y}`} x1="0" y1={y} x2="600" y2={y} />
                        ))}
                      </g>
                    )}
                    <line x1="0" y1="220" x2="600" y2="220" stroke="#475569" strokeWidth="1.5" />
                    {showSineWave && (
                      <path
                        d="M 30,220 C 105,40 180,40 255,220 C 330,400 405,400 480,220 C 517.5,130 555,130 570,220"
                        fill="none"
                        stroke="#475569"
                        strokeWidth="1.8"
                        strokeDasharray="4 2"
                      />
                    )}
                    <g fill="#1e293b" opacity="0.85">
                      {[148, 155, 162, 170, 178, 184, 192, 198, 205, 210].map((x, idx) => (
                        <circle key={idx} cx={x} cy={140 + (idx % 4) * 14} r={idx % 3 === 0 ? 2 : 1.4} fill={idx % 3 === 0 ? '#e11d48' : '#1e293b'} />
                      ))}
                      {[455, 462, 470, 478, 485].map((x, idx) => (
                        <circle key={`n-${idx}`} cx={x} cy={245 + (idx % 3) * 10} r="1.4" fill="#475569" />
                      ))}
                    </g>
                    <g fontSize="10" fill="#64748b" fontWeight="600">
                      <text x="15" y="45">2.00E-2</text>
                      <text x="15" y="224">0.00</text>
                      <text x="15" y="405">-2.00E-2</text>
                      <text x="40" y="425">0°</text>
                      <text x="160" y="425">90°</text>
                      <text x="280" y="425">180°</text>
                      <text x="400" y="425">270°</text>
                      <text x="520" y="425">360°</text>
                    </g>
                  </svg>
                )}
              </div>

              {cursorPos && (
                <div
                  className="absolute pointer-events-none z-20 flex flex-col items-start"
                  style={{ left: `${cursorPos.xPct}%`, top: `${cursorPos.yPct}%` }}
                >
                  <div className="w-4 h-4 -ml-2 -mt-2 border-2 border-amber-400 rounded-full opacity-75" />
                  <div className="bg-slate-950/90 text-white border border-amber-400/80 rounded-md px-2.5 py-1 text-[10px] font-mono tabular-nums shadow-xl -mt-8 ml-3 whitespace-nowrap">
                    <span className="text-amber-400 font-bold">Φ: {cursorPos.phaseDeg}°</span> | <span>Scale Pos: {cursorPos.ampVal} mV</span>
                  </div>
                </div>
              )}
            </div>

            {/* Bottom Status Bar of Visualizer */}
            <div className="flex flex-wrap items-center justify-between gap-3 text-[11px] bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5">
              <div className="flex flex-wrap items-center gap-4 text-slate-700 font-medium tabular-nums">
                <span><strong>Channel/Phase (Col L):</strong> {currentMetrics.channel}</span>
                <span><strong>Amplitude (Col M):</strong> <span className="font-mono">{currentMetrics.peakAmplitude}</span></span>
                <span><strong>Pulse Rate (Col N):</strong> <span className="font-mono">{currentMetrics.pulseRate}</span></span>
                <span className="hidden sm:inline"><strong>Phase Range (Col O):</strong> <span className="font-mono">{currentMetrics.phaseInception}</span></span>
              </div>

              {resolvedPrpdImage && selectedPreset === 'asset_telemetry' && (
                <a
                  href={resolvedPrpdImage}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[11px] font-bold text-purple-700 hover:text-purple-900 flex items-center gap-1 underline whitespace-nowrap shrink-0"
                >
                  <ExternalLink className="w-3 h-3" />
                  <span>Open Original Image</span>
                </a>
              )}
            </div>
          </div>

          {/* Historical Online PRPD Entries if multiple logs exist in DB */}
          {historicalOnlineLogs.length > 1 && selectedPreset === 'asset_telemetry' && (
            <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
              <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
                <h4 className="text-xs font-bold text-slate-900 flex items-center gap-2">
                  <Layers className="w-4 h-4 text-purple-700" />
                  <span>Recorded Online PRPD Inspection History ({historicalOnlineLogs.length} Records)</span>
                </h4>
                <span className="text-[11px] text-slate-500">Click any row to inspect that capture</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-600 font-semibold text-[11px] border-b border-slate-200">
                    <tr>
                      <th className="py-2 px-2.5">Timestamp</th>
                      <th className="py-2 px-2.5">Channel / Phase</th>
                      <th className="py-2 px-2.5 text-right">Amplitude (Col M)</th>
                      <th className="py-2 px-2.5 text-right">Pulse Rate (Col N)</th>
                      <th className="py-2 px-2.5">Defect (Col P)</th>
                      <th className="py-2 px-2.5">Severity (Col Q)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {historicalOnlineLogs.map((entry, i) => {
                      const isRowActive = activePoint?.id === entry.id;
                      const entryIdx = onlineTimeline.findIndex((p) => p.id === entry.id);
                      const sevTextColor =
                        entry.onlinePrpdSeverity === 'Critical'
                          ? 'text-red-700'
                          : entry.onlinePrpdSeverity === 'High' || entry.onlinePrpdSeverity === 'Warning'
                          ? 'text-orange-700'
                          : entry.onlinePrpdSeverity === 'Moderate' || entry.onlinePrpdSeverity === 'Advisory'
                          ? 'text-amber-700'
                          : 'text-emerald-700';

                      return (
                        <tr
                          key={entry.id}
                          onClick={() => {
                            if (entryIdx !== -1) setSelectedLogIdx(entryIdx);
                          }}
                          className={`cursor-pointer transition-colors ${
                            isRowActive ? 'bg-purple-50/70 font-semibold' : 'hover:bg-slate-50'
                          }`}
                        >
                          <td className="py-2 px-2.5 font-mono tabular-nums text-slate-800 whitespace-nowrap">
                            {entry.timestamp || `Entry #${i + 1}`}
                          </td>
                          <td className="py-2 px-2.5 text-slate-700">
                            {[entry.onlinePrpdChannel, entry.onlinePrpdPhase].filter(Boolean).join(' · ') || 'N/A'}
                          </td>
                          <td className="py-2 px-2.5 text-right font-mono tabular-nums text-slate-900">
                            {entry.onlinePrpdPeakAmplitude !== null ? `${entry.onlinePrpdPeakAmplitude} mV/pC` : 'N/A'}
                          </td>
                          <td className="py-2 px-2.5 text-right font-mono tabular-nums text-slate-700">
                            {entry.onlinePrpdPulseRate !== null ? `${entry.onlinePrpdPulseRate} pps` : 'N/A'}
                          </td>
                          <td className="py-2 px-2.5 text-slate-800">{entry.onlinePrpdDefectType || 'N/A'}</td>
                          <td className={`py-2 px-2.5 font-semibold ${sevTextColor}`}>
                            {entry.onlinePrpdSeverity || 'N/A'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* Right: Database Columns K-Q Readout Panel (4 Cols) */}
        <div className="xl:col-span-4 space-y-4">
          <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                PRPD Parameters (Cols K–Q)
              </h4>
              <span
                className={`text-xs font-bold ${
                  currentMetrics.severity === 'Critical'
                    ? 'text-red-700'
                    : currentMetrics.severity === 'High'
                    ? 'text-orange-700'
                    : currentMetrics.severity === 'Moderate' || currentMetrics.severity === 'Advisory'
                    ? 'text-amber-700'
                    : currentMetrics.severity === 'Normal'
                    ? 'text-emerald-700'
                    : 'text-slate-500'
                }`}
              >
                {currentMetrics.severity === 'None' || currentMetrics.severity === 'Not Evaluated'
                  ? 'Not Evaluated'
                  : currentMetrics.severity}
              </span>
            </div>

            {/* Col P: Primary Classified Defect */}
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-1">
              <span className="text-[11px] font-medium text-slate-500 block">
                Col P · Online PD Defect Classification
              </span>
              <h5 className="text-sm font-bold text-slate-900">
                {currentMetrics.defectType}
              </h5>
              <div className="flex items-center justify-between text-[11px] text-slate-600 pt-1">
                <span>Recorded Timestamp:</span>
                <span className="font-mono tabular-nums font-semibold text-slate-800">{resolvedTimestamp}</span>
              </div>
            </div>

            {/* Columns K-Q Telemetry Breakdown */}
            <div className="divide-y divide-slate-100 text-xs">
              <div className="flex justify-between py-2 gap-2">
                <span className="text-slate-500">Col L · Channel / Phase</span>
                <span className="font-semibold text-slate-900 text-right">{currentMetrics.channel}</span>
              </div>
              <div className="flex justify-between py-2 gap-2">
                <span className="text-slate-500">Col M · Peak Amplitude</span>
                <span className={`font-mono tabular-nums font-semibold ${currentMetrics.peakAmplitude !== 'N/A' && currentMetrics.peakAmplitude !== 'Not Recorded' ? 'text-purple-700' : 'text-slate-400'}`}>
                  {currentMetrics.peakAmplitude}
                </span>
              </div>
              {currentMetrics.avgAmplitude !== 'Not Recorded' && currentMetrics.avgAmplitude !== 'N/A' && (
                <div className="flex justify-between py-2 gap-2">
                  <span className="text-slate-500">Step 4 · Average Amplitude</span>
                  <span className="font-mono tabular-nums font-semibold text-slate-900">{currentMetrics.avgAmplitude}</span>
                </div>
              )}
              <div className="flex justify-between py-2 gap-2">
                <span className="text-slate-500">Col N · Pulse Repetition Rate</span>
                <span className="font-mono tabular-nums font-semibold text-slate-900">{currentMetrics.pulseRate}</span>
              </div>
              <div className="flex justify-between py-2 gap-2">
                <span className="text-slate-500 shrink-0">Col O · Phase Range</span>
                <span className="font-mono tabular-nums font-semibold text-slate-900 text-right">{currentMetrics.phaseInception}</span>
              </div>
              <div className="flex justify-between py-2 gap-2">
                <span className="text-slate-500">Col Q · PD Severity</span>
                <span className="font-semibold text-slate-900 text-right">{currentMetrics.ieeeSeverityCode}</span>
              </div>
              <div className="flex justify-between py-2 gap-2">
                <span className="text-slate-500">Col K · Pattern Image</span>
                <span className={`font-semibold ${resolvedPrpdImage ? 'text-emerald-700' : 'text-slate-400'}`}>
                  {resolvedPrpdImage ? 'Archived & Linked' : 'Not Uploaded'}
                </span>
              </div>
            </div>

            {/* Recorded Engineering Note */}
            <div className="bg-amber-50/70 border border-amber-200 rounded-lg p-3.5 space-y-1 text-xs">
              <div className="flex items-center gap-1.5 text-amber-900 font-semibold">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                <span>Executive Diagnostic Summary</span>
              </div>
              <p className="text-amber-950 leading-relaxed text-[11px]">
                {currentMetrics.action}
              </p>
            </div>
          </div>

          {/* Standard Reference Guide */}
          <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
            <h4 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
              <Info className="w-4 h-4 text-purple-700" />
              <span>Pattern Recognition Guide (CIGRE / IEC 60270)</span>
            </h4>

            <div className="divide-y divide-slate-100 text-[11px]">
              <div className="py-2 space-y-0.5">
                <span className="font-semibold text-slate-900 block">1. Internal Void (Cavity)</span>
                <p className="text-slate-600">
                  Symmetric discharge clouds located near voltage zero-crossings (45°–90° and 225°–270°).
                </p>
              </div>
              <div className="py-2 space-y-0.5">
                <span className="font-semibold text-slate-900 block">2. Surface Tracking / Discharge</span>
                <p className="text-slate-600">
                  Asymmetric clusters with high charge peaks near voltage crests (90° or 270°).
                </p>
              </div>
              <div className="pt-2 space-y-0.5">
                <span className="font-semibold text-slate-900 block">3. Bad Contact / Floating Potential</span>
                <p className="text-slate-600">
                  Tight horizontal band of identical amplitude pulses spanning both cycles.
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Lightbox Modal for Recorded DB Pattern */}
      {lightboxOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl p-6 max-w-4xl w-full max-h-[90vh] overflow-y-auto space-y-4 border border-slate-200">
            <div className="flex justify-between items-center border-b border-slate-100 pb-3">
              <h3 className="text-sm font-bold text-slate-900">
                High-Resolution PRPD Inspection — {asset.equipmentId} ({resolvedTimestamp})
              </h3>
              <button
                type="button"
                onClick={() => setLightboxOpen(false)}
                className="text-slate-400 hover:text-slate-700 p-1 cursor-pointer font-bold"
              >
                ✕
              </button>
            </div>

            <div className="bg-slate-900 rounded-xl p-4 flex flex-col items-center justify-center gap-4">
              {selectedPreset === 'asset_telemetry' ? (
                resolvedPrpdImage && !prpdImgError ? (
                  <img
                    src={resolvedPrpdImage}
                    alt={`Full Resolution PRPD Pattern - ${asset.equipmentId}`}
                    referrerPolicy="no-referrer"
                    className="max-h-[60vh] w-auto object-contain rounded-lg"
                  />
                ) : (
                  <p className="text-xs text-slate-300 py-8 font-mono">
                    No PRPD pattern image available in browser preview for {asset.equipmentId}.
                  </p>
                )
              ) : (
                <p className="text-xs text-purple-300 py-4 font-mono">
                  {currentMetrics.instrument}
                </p>
              )}

              <div className="w-full bg-white p-4 rounded-xl text-xs text-slate-700 grid grid-cols-1 sm:grid-cols-2 gap-2 tabular-nums">
                <div><strong>Channel/Phase (Col L):</strong> {currentMetrics.channel}</div>
                <div><strong>Peak Amplitude (Col M):</strong> {currentMetrics.peakAmplitude}</div>
                <div><strong>Pulse Repetition Rate (Col N):</strong> {currentMetrics.pulseRate}</div>
                <div><strong>Phase Inception Window (Col O):</strong> {currentMetrics.phaseInception}</div>
                <div><strong>Defect Classification (Col P):</strong> {currentMetrics.defectType}</div>
                <div><strong>Severity (Col Q):</strong> {currentMetrics.ieeeSeverityCode}</div>
              </div>
            </div>

            <div className="flex justify-end gap-2">
              {resolvedPrpdImage && selectedPreset === 'asset_telemetry' && (
                <a
                  href={resolvedPrpdImage}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="bg-indigo-600 text-white px-4 py-2 rounded-xl text-xs font-bold hover:bg-indigo-700 flex items-center gap-1.5"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Open in New Tab</span>
                </a>
              )}
              <button
                type="button"
                onClick={() => setLightboxOpen(false)}
                className="bg-purple-900 text-white px-5 py-2 rounded-xl text-xs font-bold hover:bg-purple-950 cursor-pointer"
              >
                Close Inspector
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
