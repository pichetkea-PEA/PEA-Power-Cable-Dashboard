import React, { useMemo, useState, useEffect } from 'react';
import { CableAsset } from '../../types';
import {
  buildDiagnosticTimeline,
  DiagnosticTimelinePoint
} from '../../utils/prpdGrowthAnalysis';
import { formatSubmissionFolderName } from '../../utils/dateUtils';
import { getAssetArea } from '../../utils/peaData';
import {
  AlertTriangle,
  Camera,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FolderOpen,
  Thermometer,
  Maximize2,
  X
} from 'lucide-react';

interface WizardTelemetryOverviewProps {
  asset: CableAsset;
  history?: CableAsset[];
}

function formatDelta(current: number, previous: number | undefined, unit: string): string | null {
  if (previous === undefined || current === previous) return null;
  const diff = Math.round((current - previous) * 100) / 100;
  const sign = diff > 0 ? '+' : '';
  return `${sign}${diff} ${unit} vs prev`;
}

export default function WizardTelemetryOverview({ asset, history = [] }: WizardTelemetryOverviewProps) {
  const timeline = useMemo(() => buildDiagnosticTimeline(asset, history), [asset, history]);
  const [selectedIndex, setSelectedIndex] = useState<number>(Math.max(0, timeline.length - 1));
  const [visualError, setVisualError] = useState<boolean>(false);
  const [thermalError, setThermalError] = useState<boolean>(false);
  const [lightboxImage, setLightboxImage] = useState<{ url: string; title: string; timestamp: string } | null>(null);

  useEffect(() => {
    setSelectedIndex(Math.max(0, timeline.length - 1));
    setVisualError(false);
    setThermalError(false);
  }, [asset.equipmentId, timeline.length]);

  const activePoint: DiagnosticTimelinePoint | null = timeline[selectedIndex] || timeline[timeline.length - 1] || null;
  const prevPoint: DiagnosticTimelinePoint | null = selectedIndex > 0 ? timeline[selectedIndex - 1] : null;

  useEffect(() => {
    setVisualError(false);
    setThermalError(false);
  }, [selectedIndex, activePoint?.visualPictureUrl, activePoint?.thermalImageUrl]);

  if (!activePoint) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
        <h4 className="text-sm font-bold text-slate-900">No Field Engineering or Visual Records Available</h4>
        <p className="text-xs text-slate-500 max-w-md mx-auto">
          Submit an inspection via Submit Log → Wizard Step 2 (Engineering Logs) & Step 3 (Visual & Thermal) to display recorded field data here.
        </p>
      </div>
    );
  }

  const area = getAssetArea(asset);
  const folderName = formatSubmissionFolderName(asset.equipmentId || 'ASSET', activePoint.timestamp);
  const folderPath = `${area} / ${asset.city || 'Unassigned'} / ${asset.equipmentId || 'ASSET'} / ${folderName}`;

  const highTemp = activePoint.surfaceTemperature > 70;
  const highDischarge = activePoint.externalDischarge > 100;
  const highSheathRatio = activePoint.sheathToLoadRatioPct > 30;
  const lowInsulation = activePoint.insulationResistance > 0 && activePoint.insulationResistance < 1.0;
  const hasAnyAlert = highTemp || highDischarge || highSheathRatio || lowInsulation;

  const engineeringCells = [
    {
      label: 'Load Current',
      value: `${activePoint.loadCurrent} A`,
      delta: prevPoint ? formatDelta(activePoint.loadCurrent, prevPoint.loadCurrent, 'A') : null,
      status: 'Nominal',
      tone: 'neutral' as const
    },
    {
      label: 'Sheath Current & Ratio',
      value: `${activePoint.sheathCurrent} A (${activePoint.sheathToLoadRatioPct}%)`,
      delta: prevPoint ? formatDelta(activePoint.sheathCurrent, prevPoint.sheathCurrent, 'A') : null,
      status: highSheathRatio ? 'Warning: Ratio > 30%' : 'Within Limit',
      tone: highSheathRatio ? ('warning' as const) : ('ok' as const)
    },
    {
      label: 'Surface Temperature',
      value: `${activePoint.surfaceTemperature} °C`,
      delta: prevPoint ? formatDelta(activePoint.surfaceTemperature, prevPoint.surfaceTemperature, '°C') : null,
      status: highTemp ? 'Alert: Hotspot > 70°C' : 'Thermal Normal',
      tone: highTemp ? ('critical' as const) : ('ok' as const)
    },
    {
      label: 'External PD Discharge',
      value: `${activePoint.externalDischarge} pC`,
      delta: prevPoint ? formatDelta(activePoint.externalDischarge, prevPoint.externalDischarge, 'pC') : null,
      status: highDischarge ? 'Alert: > 100 pC' : 'Nominal Floor',
      tone: highDischarge ? ('critical' as const) : ('ok' as const)
    },
    {
      label: 'Online PD Result Pattern',
      value: activePoint.pdResult || 'None',
      delta: prevPoint && prevPoint.pdResult !== activePoint.pdResult ? `Prev: ${prevPoint.pdResult}` : null,
      status: activePoint.pdResult && activePoint.pdResult !== 'None' ? 'Pattern Logged' : 'Normal / None',
      tone: activePoint.pdResult === 'Treeing' ? ('critical' as const) : (activePoint.pdResult && activePoint.pdResult !== 'None' ? ('warning' as const) : ('ok' as const))
    },
    {
      label: 'Online PD Amplitude (Step 2)',
      value: `${activePoint.onlinePdAmplitude} pC/mV`,
      delta: prevPoint ? formatDelta(activePoint.onlinePdAmplitude, prevPoint.onlinePdAmplitude, 'pC/mV') : null,
      status: activePoint.onlinePdAmplitude > 100 ? 'Elevated' : 'Recorded',
      tone: activePoint.onlinePdAmplitude > 100 ? ('warning' as const) : ('neutral' as const)
    },
    {
      label: 'Insulation Resistance',
      value: `${activePoint.insulationResistance} GΩ`,
      delta: prevPoint ? formatDelta(activePoint.insulationResistance, prevPoint.insulationResistance, 'GΩ') : null,
      status: lowInsulation ? 'Alert: < 1.0 GΩ' : 'Dielectric Intact',
      tone: lowInsulation ? ('critical' as const) : ('ok' as const)
    },
    {
      label: 'Tan Delta Result',
      value: activePoint.tanDelta || 'No record',
      delta: prevPoint && prevPoint.tanDelta !== activePoint.tanDelta ? `Prev: ${prevPoint.tanDelta}` : null,
      status: activePoint.tanDelta === 'Action Required' ? 'Action Required' : activePoint.tanDelta === 'Further Study Advised' ? 'Study Advised' : 'Evaluated',
      tone: activePoint.tanDelta === 'Action Required' ? ('critical' as const) : activePoint.tanDelta === 'Further Study Advised' ? ('warning' as const) : ('ok' as const)
    }
  ];

  return (
    <div className="space-y-6" id="wizard-telemetry-overview-root">
      {/* Inspection Record Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-4 border-b border-slate-200">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <span className="font-semibold text-slate-900">Submit Log Wizard Steps 2 & 3</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums text-slate-700">{activePoint.timestamp}</span>
            <span aria-hidden="true">·</span>
            <span>Operator: {activePoint.operatorName || 'Recorded'}</span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">
              Record {selectedIndex + 1} of {timeline.length}
              {selectedIndex === timeline.length - 1 ? ' (Latest)' : selectedIndex === 0 ? ' (Baseline)' : ''}
            </span>
          </div>
          <div className="flex items-center gap-1.5 text-[11px] text-slate-500 font-mono">
            <FolderOpen className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <span className="truncate">Submission Folder: {folderPath}</span>
          </div>
        </div>

        {timeline.length > 1 && (
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setSelectedIndex(i => Math.max(0, i - 1))}
              disabled={selectedIndex === 0}
              className="p-2 border border-slate-200 rounded-lg text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
              title="Older inspection record"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <select
              value={selectedIndex}
              onChange={(e) => setSelectedIndex(Number(e.target.value))}
              className="border border-slate-200 rounded-lg px-3 py-1.5 text-xs font-mono text-slate-800 bg-white focus:outline-hidden focus:border-purple-600"
            >
              {timeline.map((pt, idx) => (
                <option key={pt.id} value={idx}>
                  #{idx + 1} · {pt.timestamp} ({pt.operatorName}){idx === timeline.length - 1 ? ' [Latest]' : idx === 0 ? ' [Baseline]' : ''}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => setSelectedIndex(i => Math.min(timeline.length - 1, i + 1))}
              disabled={selectedIndex === timeline.length - 1}
              className="p-2 border border-slate-200 rounded-lg text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
              title="Newer inspection record"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>

      {/* Step 2 Engineering Threshold Alert Banner (Data-Driven) */}
      {hasAnyAlert && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-4 space-y-1.5 text-xs text-red-900">
          <div className="font-bold flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
            <span>Step 2 Engineering Threshold Exceeded in This Record</span>
          </div>
          <ul className="list-disc pl-5 space-y-0.5 text-[11px]">
            {highTemp && <li className="tabular-nums">Surface temperature measured at {activePoint.surfaceTemperature}°C (exceeds 70°C hotspot limit).</li>}
            {highDischarge && <li className="tabular-nums">External PD discharge measured at {activePoint.externalDischarge} pC (exceeds 100 pC baseline).</li>}
            {highSheathRatio && <li className="tabular-nums">Sheath-to-load current ratio is {activePoint.sheathToLoadRatioPct}% (exceeds 30% limit).</li>}
            {lowInsulation && <li className="tabular-nums">Insulation resistance dropped to {activePoint.insulationResistance} GΩ (below 1.0 GΩ threshold).</li>}
          </ul>
        </div>
      )}

      {/* Section 1: Wizard Step 2 Engineering Parameters Grid */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h4 className="text-sm font-bold text-slate-900">
            Wizard Step 2: Engineering Logs & Field Measurements
          </h4>
          <span className="text-xs text-slate-500">9 recorded telemetry parameters</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {engineeringCells.map((cell) => {
            const statusColor =
              cell.tone === 'critical'
                ? 'text-red-700'
                : cell.tone === 'warning'
                ? 'text-amber-700'
                : cell.tone === 'ok'
                ? 'text-emerald-700'
                : 'text-slate-500';

            return (
              <div
                key={cell.label}
                className="border border-slate-200 rounded-xl p-4 bg-white flex flex-col justify-between gap-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-500">{cell.label}</span>
                  <span className={`text-[11px] font-semibold ${statusColor} whitespace-nowrap`}>
                    {cell.status}
                  </span>
                </div>
                <div className="text-lg font-bold text-slate-900 font-mono tabular-nums truncate">
                  {cell.value}
                </div>
                <div className="text-[11px] font-mono tabular-nums text-slate-500 min-h-[16px]">
                  {cell.delta || (prevPoint ? 'Unchanged vs prev' : 'Baseline entry')}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Section 2: Wizard Step 3 Visual & Thermal Imaging */}
      <div className="space-y-3 pt-4 border-t border-slate-200">
        <div className="flex items-center justify-between">
          <h4 className="text-sm font-bold text-slate-900">
            Wizard Step 3: Visual Light & Thermal Thermogram Captures
          </h4>
          <span className="text-xs text-slate-500 font-mono tabular-nums">{activePoint.shortDate}</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Visual Light Picture */}
          <div className="border border-slate-200 rounded-xl overflow-hidden bg-white flex flex-col">
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                <Camera className="w-4 h-4 text-slate-500" />
                <span>Visual Asset Picture</span>
              </div>
              <div className="flex items-center gap-2">
                {activePoint.visualPictureUrl && !visualError && (
                  <button
                    type="button"
                    onClick={() =>
                      setLightboxImage({
                        url: activePoint.visualPictureUrl,
                        title: `Visual Asset Picture — ${asset.equipmentId}`,
                        timestamp: activePoint.timestamp
                      })
                    }
                    className="text-xs font-medium text-purple-700 hover:text-purple-900 flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Maximize2 className="w-3.5 h-3.5" />
                    <span>Enlarge</span>
                  </button>
                )}
                {activePoint.visualPictureUrl && (
                  <a
                    href={activePoint.visualPictureUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-xs font-medium text-slate-600 hover:text-slate-900 flex items-center gap-1 whitespace-nowrap shrink-0"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Source</span>
                  </a>
                )}
              </div>
            </div>

            <div className="bg-slate-950 h-60 flex items-center justify-center relative">
              {activePoint.visualPictureUrl && !visualError ? (
                <img
                  src={activePoint.visualPictureUrl}
                  alt={`Visual asset photo for ${asset.equipmentId}`}
                  referrerPolicy="no-referrer"
                  onError={() => setVisualError(true)}
                  className="w-full h-full object-contain"
                />
              ) : (
                <div className="text-center px-6 space-y-1.5">
                  <Camera className="w-7 h-7 text-slate-500 mx-auto" />
                  <p className="text-xs font-medium text-slate-300">
                    {activePoint.visualPictureUrl ? 'Preview unavailable in browser' : 'No Visual Image Recorded'}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {activePoint.visualPictureUrl
                      ? 'Use the Source link above to open the archived Google Drive asset.'
                      : 'Upload in Submit Log → Step 3 (Visual & Thermal).'}
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Thermal Thermogram */}
          <div className="border border-slate-200 rounded-xl overflow-hidden bg-white flex flex-col">
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                <Thermometer className="w-4 h-4 text-slate-500" />
                <span>Thermal Thermogram Scan</span>
              </div>
              <div className="flex items-center gap-2">
                {activePoint.thermalImageUrl && !thermalError && (
                  <button
                    type="button"
                    onClick={() =>
                      setLightboxImage({
                        url: activePoint.thermalImageUrl,
                        title: `Thermal Thermogram — ${asset.equipmentId}`,
                        timestamp: activePoint.timestamp
                      })
                    }
                    className="text-xs font-medium text-purple-700 hover:text-purple-900 flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Maximize2 className="w-3.5 h-3.5" />
                    <span>Enlarge</span>
                  </button>
                )}
                {activePoint.thermalImageUrl && (
                  <a
                    href={activePoint.thermalImageUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-xs font-medium text-slate-600 hover:text-slate-900 flex items-center gap-1 whitespace-nowrap shrink-0"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Source</span>
                  </a>
                )}
              </div>
            </div>

            <div className="bg-slate-950 h-60 flex items-center justify-center relative">
              {activePoint.thermalImageUrl && !thermalError ? (
                <img
                  src={activePoint.thermalImageUrl}
                  alt={`Thermal scan for ${asset.equipmentId}`}
                  referrerPolicy="no-referrer"
                  onError={() => setThermalError(true)}
                  className="w-full h-full object-contain"
                />
              ) : (
                <div className="text-center px-6 space-y-1.5">
                  <Thermometer className="w-7 h-7 text-slate-500 mx-auto" />
                  <p className="text-xs font-medium text-slate-300">
                    {activePoint.thermalImageUrl ? 'Preview unavailable in browser' : 'No Thermal Scan Recorded'}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {activePoint.thermalImageUrl
                      ? 'Use the Source link above to open the archived Google Drive thermogram.'
                      : 'Upload in Submit Log → Step 3 (Visual & Thermal).'}
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Fullscreen Lightbox */}
      {lightboxImage && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl p-5 max-w-4xl w-full max-h-[90vh] overflow-y-auto space-y-4 border border-slate-200">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">{lightboxImage.title}</h3>
                <p className="text-xs text-slate-500 font-mono tabular-nums">{lightboxImage.timestamp}</p>
              </div>
              <button
                type="button"
                onClick={() => setLightboxImage(null)}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="bg-slate-950 rounded-xl p-4 flex items-center justify-center">
              <img
                src={lightboxImage.url}
                alt={lightboxImage.title}
                referrerPolicy="no-referrer"
                className="max-h-[65vh] w-auto object-contain rounded"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
