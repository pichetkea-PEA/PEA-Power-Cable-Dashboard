import { CableAsset, PDDiagnosticInformation } from '../types';
import { getBangkokTimestamp, getTimestampMinuteKey, parseTimestampMs } from './dateUtils';

export interface DiagnosticTimelinePoint {
  index: number;
  id: string;
  timestamp: string;
  shortDate: string;
  displayLabel: string;
  operatorName: string;
  // Wizard Page 2 (Engineering Logs)
  loadCurrent: number;
  sheathCurrent: number;
  sheathToLoadRatioPct: number;
  surfaceTemperature: number;
  externalDischarge: number;
  pdResult: string;
  onlinePdAmplitude: number;
  insulationResistance: number;
  tanDelta: string;
  tanDeltaSeverityLevel: number; // 0 = No Record, 1 = No Action, 2 = Further Study, 3 = Action Required
  tanDeltaAmplitude: number;
  // Wizard Page 3 (Visual & Thermal)
  visualPictureUrl: string;
  thermalImageUrl: string;
  // Wizard Page 4 (Online HFCT PRPD)
  hasOnlinePrpd: boolean;
  onlinePrpdImageUrl: string;
  onlinePrpdChannel: string;
  onlinePrpdPhase: string;
  onlinePrpdPeakAmplitude: number | null;
  onlinePrpdAvgAmplitude: number | null;
  onlinePrpdPulseRate: number | null;
  onlinePrpdPhaseRange: string;
  onlinePrpdDefectType: string;
  onlinePrpdSeverity: string;
  onlinePrpdSeverityScore: number; // 0..4
  diagnosticSummary: string;
  // Wizard Page 5 (Offline PD & Tan Delta)
  hasOfflinePd: boolean;
  offlineTestDate: string;
  offlineTestVoltage: string;
  offlineCableLengthM: number | null;
  offlineNumberOfDefects: number | null;
  offlineMaxDischargeNc: number | null;
  offlineDefectLocation: string;
  offlineInceptionVoltageKv: number | null;
  offlineDefectClassification: string;
  offlineIeeeVerdict: string;
  offlineRiskLevel: string;
  tdStage1Mean: number | null;
  tdStage2Mean: number | null;
  tdStage3Mean: number | null;
  tdDeltaTipUp: number | null;
  tdIeee4002Criteria: string;
  offlinePdfReportUrl: string;
  offlinePdfReportName: string;
  // Chart-friendly resolved numeric metrics (never null on chart axes when plotted)
  chartPdAmplitude: number;
  chartPdPulseRate: number;
  chartTanDeltaLoss: number;
  // Underlying raw source references
  rawAsset: CableAsset;
  rawPd?: PDDiagnosticInformation;
}

export interface PrpdStepRecord {
  point: DiagnosticTimelinePoint;
  stepIndex: number;
  source: 'Wizard Page 4 (HFCT PRPD)' | 'Wizard Page 2 (Online PD Fallback)';
  peakAmplitude: number | null;
  avgAmplitude: number | null;
  pulseRate: number | null;
  phaseRange: string;
  phaseSpanDeg: number | null;
  defectType: string;
  severity: string;
  severityScore: number;
  imageUrl: string;
  channelPhase: string;
  ampDeltaFromPrev: number | null;
  ampDeltaPctFromPrev: number | null;
  pulseDeltaFromPrev: number | null;
  pulseDeltaPctFromPrev: number | null;
  phaseSpanDeltaFromPrev: number | null;
  severityDeltaFromPrev: number;
  defectChangedFromPrev: boolean;
  stepVerdict: string;
}

export type PrpdGrowthStatus =
  | 'no_data'
  | 'insufficient_data'
  | 'critical_escalation'
  | 'accelerating_growth'
  | 'gradual_increase'
  | 'stable'
  | 'improving';

export interface PrpdGrowthAnalysis {
  status: PrpdGrowthStatus;
  statusLabel: string;
  records: PrpdStepRecord[];
  baseline: PrpdStepRecord | null;
  previous: PrpdStepRecord | null;
  latest: PrpdStepRecord | null;
  ampChangeAbs: number | null;
  ampChangePct: number | null;
  pulseChangeAbs: number | null;
  pulseChangePct: number | null;
  phaseSpanChangeDeg: number | null;
  severityTrajectory: string[];
  defectTrajectory: string[];
  defectTransitioned: boolean;
  severityEscalated: boolean;
  engineeringNotes: string[];
}

export function mapSeverityToScore(sev?: string): number {
  const s = String(sev || '').trim().toLowerCase();
  if (!s || s === 'none' || s === 'not evaluated' || s === 'n/a') return 0;
  if (s === 'normal' || s === 'safe' || s === 'low') return 1;
  if (s === 'advisory' || s === 'moderate' || s === 'medium') return 2;
  if (s === 'high' || s === 'warning') return 3;
  if (s === 'critical' || s === 'severe') return 4;
  return 0;
}

export function mapTanDeltaToLevel(td?: string): number {
  const s = String(td || '').trim().toLowerCase();
  if (s.includes('action required')) return 3;
  if (s.includes('further study')) return 2;
  if (s.includes('no action')) return 1;
  return 0;
}

/**
 * Parses phase window strings like "85°-145° & 265°-325°" or "15-105, 195-285"
 * into total active discharge angular span in degrees.
 */
export function parsePhaseSpanDegrees(phaseRange?: string): number | null {
  if (!phaseRange || typeof phaseRange !== 'string') return null;
  const cleaned = phaseRange.trim();
  if (!cleaned || /not recorded|n\/a|none|baseline noise/i.test(cleaned)) return null;

  const regex = /(\d+(?:\.\d+)?)\s*°?\s*[-–to]+\s*(\d+(?:\.\d+)?)\s*°?/gi;
  let totalSpan = 0;
  let matches = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(cleaned)) !== null) {
    const start = parseFloat(match[1]);
    const end = parseFloat(match[2]);
    if (!isNaN(start) && !isNaN(end)) {
      const span = end >= start ? end - start : (360 - start) + end;
      if (span >= 0 && span <= 360) {
        totalSpan += span;
        matches++;
      }
    }
  }

  return matches > 0 ? Math.round(totalSpan * 10) / 10 : null;
}

function toFiniteNumber(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const num = typeof val === 'number' ? val : parseFloat(String(val));
  return Number.isFinite(num) ? num : null;
}

function normalizeTsKey(ts?: string, idxFallback?: number): string {
  const s = (ts || '').trim();
  if (s) return s.replace(/\s+/g, ' ');
  return `idx-${idxFallback ?? 0}`;
}

/**
 * Builds a unified, chronologically sorted diagnostic timeline combining:
 * - assetHistory (all CableAsset revisions from Submit Log / Google Sheets / Firestore)
 * - selectedAsset (latest CableAsset)
 * - asset.pdDiagnosticsHistory (all Tab 4 rows even if Tab 1 lacked duplicate rows)
 */
export function buildDiagnosticTimeline(
  selectedAsset: CableAsset | null | undefined,
  assetHistory: CableAsset[] = []
): DiagnosticTimelinePoint[] {
  if (!selectedAsset && assetHistory.length === 0) return [];

  const baseAsset = selectedAsset || assetHistory[assetHistory.length - 1];
  const rawRecords: CableAsset[] = assetHistory.length > 0 ? [...assetHistory] : (baseAsset ? [baseAsset] : []);

  if (selectedAsset && !rawRecords.some(r => r.timestamp === selectedAsset.timestamp && r.number === selectedAsset.number)) {
    rawRecords.push(selectedAsset);
  }

  // Merge extra pdDiagnosticsHistory rows that aren't already represented by timestamp or minute-key + number
  const knownTsKeys = new Set<string>();
  const knownMinKeys = new Set<string>();
  const knownNumbers = new Set<number>();
  rawRecords.forEach((r, i) => {
    knownTsKeys.add(normalizeTsKey(r.timestamp ? getBangkokTimestamp(r.timestamp) : '', i));
    const mk = r.timestamp ? getTimestampMinuteKey(r.timestamp) : '';
    if (mk) knownMinKeys.add(mk);
    if (r.number !== undefined && !isNaN(Number(r.number))) knownNumbers.add(Number(r.number));
  });
  const extraPdList = baseAsset?.pdDiagnosticsHistory || [];
  extraPdList.forEach((pd, idx) => {
    const normTs = pd.timestamp ? getBangkokTimestamp(pd.timestamp) : '';
    const tsKey = normalizeTsKey(normTs, idx);
    const minKey = pd.timestamp ? getTimestampMinuteKey(pd.timestamp) : '';
    const hasNumMatch = pd.number !== undefined && knownNumbers.has(Number(pd.number));
    if (pd.timestamp && !knownTsKeys.has(tsKey) && !(minKey && knownMinKeys.has(minKey)) && !hasNumMatch) {
      knownTsKeys.add(tsKey);
      if (minKey) knownMinKeys.add(minKey);
      rawRecords.push({
        ...baseAsset,
        ...(pd as Partial<CableAsset>),
        equipmentType: baseAsset.equipmentType,
        locationType: baseAsset.locationType,
        pdResult: baseAsset.pdResult,
        tanDelta: baseAsset.tanDelta,
        number: pd.number ?? baseAsset.number,
        timestamp: normTs || pd.timestamp,
        operatorName: pd.operatorName || baseAsset.operatorName,
        pdDiagnostics: pd
      });
    }
  });

  // Sort strictly ascending chronologically
  const sorted = [...rawRecords].sort((a, b) => {
    const msDiff = parseTimestampMs(a.timestamp) - parseTimestampMs(b.timestamp);
    if (msDiff !== 0) return msDiff;
    return (Number(a.number) || 0) - (Number(b.number) || 0);
  });

  // Deduplicate identical submission entries while preserving distinct same-day submissions
  const deduped: CableAsset[] = [];
  const seenKeys = new Set<string>();
  sorted.forEach((rec, i) => {
    const minKey = rec.timestamp ? getTimestampMinuteKey(rec.timestamp) : '';
    const key = `${minKey || normalizeTsKey(rec.timestamp, i)}::${rec.number ?? ''}::${rec.onlinePrpdAmplitude ?? rec.pdDiagnostics?.onlinePrpdAmplitude ?? ''}::${rec.loadCurrent ?? ''}`;
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      deduped.push(rec);
    }
  });

  // Detect duplicate calendar dates to decide whether to show HH:mm on X-axis labels
  const dateCounts: Record<string, number> = {};
  deduped.forEach((rec, idx) => {
    const d = (rec.timestamp || '').split(' ')[0] || rec.offlineTestDate || `Log #${idx + 1}`;
    dateCounts[d] = (dateCounts[d] || 0) + 1;
  });

  return deduped.map((h, index) => {
    const pd = h.pdDiagnostics || {};
    const fullTs = (h.timestamp || '').trim();
    const shortDate = fullTs
      ? fullTs.split(' ')[0]
      : (h.offlineTestDate || pd.offlineTestDate || `Log #${index + 1}`);
    const timePart = fullTs.includes(' ') ? fullTs.split(' ')[1] : '';
    const hasSameDaySiblings = (dateCounts[shortDate] || 0) > 1;
    const displayLabel =
      hasSameDaySiblings && timePart
        ? `${shortDate.slice(5)} ${timePart.slice(0, 5)}`
        : shortDate;

    const loadCurrent = Number(h.loadCurrent ?? 0);
    const sheathCurrent = Number(h.sheathCurrent ?? 0);
    const sheathToLoadRatioPct =
      loadCurrent > 0 ? Math.round((sheathCurrent / loadCurrent) * 1000) / 10 : 0;
    const surfaceTemperature = Number(h.surfaceTemperature ?? 0);
    const externalDischarge = Number(h.externalDischarge ?? 0);
    const onlinePdAmplitude = Number(h.onlinePdAmplitude ?? 0);
    const insulationResistance = Number(h.insulationResistance ?? 0);
    const tanDelta = String(h.tanDelta || 'No record');
    const tanDeltaAmplitude = Number(h.tanDeltaAmplitude ?? 0);

    const onlinePrpdImageUrl = pd.onlinePrpdImageUrl || h.onlinePrpdImageUrl || '';
    const onlinePrpdChannel = pd.onlinePrpdChannel || '';
    const onlinePrpdPhase = pd.onlinePrpdPhase || h.onlinePrpdPhase || '';
    const onlinePrpdPeakAmplitude = toFiniteNumber(
      pd.onlinePrpdAmplitude ??
        pd.onlinePrpdPeakCharge ??
        h.onlinePrpdAmplitude ??
        h.onlinePrpdPeakCharge
    );
    const onlinePrpdAvgAmplitude = toFiniteNumber(pd.onlinePrpdAvgAmplitude);
    const onlinePrpdPulseRate = toFiniteNumber(
      pd.onlinePrpdRepetitionRate ??
        pd.onlinePrpdPulseRate ??
        h.onlinePrpdRepetitionRate ??
        h.onlinePrpdPulseRate
    );
    const onlinePrpdPhaseRange = pd.onlinePrpdPhaseRange || h.onlinePrpdPhaseRange || '';
    const onlinePrpdDefectType = pd.onlinePrpdDefectType || h.onlinePrpdDefectType || '';
    const onlinePrpdSeverity = String(pd.onlinePrpdSeverity || h.onlinePrpdSeverity || '');
    const onlinePrpdSeverityScore = mapSeverityToScore(onlinePrpdSeverity);

    const hasOnlinePrpd = Boolean(
      onlinePrpdImageUrl ||
        onlinePrpdPeakAmplitude !== null ||
        onlinePrpdPulseRate !== null ||
        onlinePrpdPhaseRange ||
        onlinePrpdDefectType ||
        onlinePrpdSeverity
    );

    const tdStage1Mean = toFiniteNumber(pd.tdStage1Mean ?? h.tdStage1Mean);
    const tdStage2Mean = toFiniteNumber(pd.tdStage2Mean ?? h.tdStage2Mean);
    const tdStage3Mean = toFiniteNumber(pd.tdStage3Mean ?? h.tdStage3Mean);
    const tdDeltaTipUp = toFiniteNumber(pd.tdDeltaTipUp ?? h.tdDeltaTipUp);
    const tdIeee4002Criteria = pd.tdIeee4002Criteria || h.tdIeee4002Criteria || '';
    const offlineMaxDischargeNc = toFiniteNumber(
      pd.offlineMaxDischarge ?? pd.offlineMaxApparentCharge ?? h.offlineMaxDischarge ?? h.offlineMaxApparentCharge
    );
    const offlineInceptionVoltageKv = toFiniteNumber(pd.offlineInceptionVoltage ?? h.offlineInceptionVoltage);
    const offlineCableLengthM = toFiniteNumber(pd.offlineCableLengthM ?? h.offlineCableLengthM);
    const offlineNumberOfDefects = toFiniteNumber(pd.offlineNumberOfDefects ?? h.offlineNumberOfDefects);
    const offlinePdfReportUrl = pd.offlinePdfReportUrl || pd.offlinePdfUrl || h.offlinePdfReportUrl || h.offlinePdfUrl || '';
    const offlinePdfReportName = pd.offlinePdfReportName || pd.offlinePdfName || h.offlinePdfReportName || '';
    const offlineTestDate = pd.offlineTestDate || h.offlineTestDate || '';
    const offlineTestVoltage = pd.offlineTestVoltage || h.offlineTestVoltage || '';
    const offlineDefectLocation = pd.offlineDefectLocation || h.offlineDefectLocation || '';
    const offlineDefectClassification = pd.offlineDefectClassification || pd.offlineDefectType || h.offlineDefectClassification || '';
    const offlineIeeeVerdict = pd.offlineIeeeVerdict || pd.offlineIeeeStatus || h.offlineIeeeVerdict || '';
    const offlineRiskLevel = String(pd.offlineRiskLevel || pd.offlineRiskMatrixLevel || h.offlineRiskLevel || '');

    const hasOfflinePd = Boolean(
      offlinePdfReportUrl ||
        offlineTestDate ||
        offlineTestVoltage ||
        offlineMaxDischargeNc !== null ||
        tdStage1Mean !== null ||
        tdStage2Mean !== null ||
        tdStage3Mean !== null ||
        offlineRiskLevel ||
        (pd.offlineIndividualDefects && pd.offlineIndividualDefects.length > 0)
    );

    const chartPdAmplitude =
      onlinePrpdPeakAmplitude ??
      (onlinePdAmplitude > 0 ? onlinePdAmplitude : externalDischarge);

    return {
      index: index + 1,
      id: `${h.equipmentId || 'ASSET'}-${index + 1}-${fullTs || shortDate}`,
      timestamp: fullTs || shortDate,
      shortDate,
      displayLabel,
      operatorName: h.operatorName || pd.operatorName || 'Recorded',
      loadCurrent,
      sheathCurrent,
      sheathToLoadRatioPct,
      surfaceTemperature,
      externalDischarge,
      pdResult: String(h.pdResult || 'None'),
      onlinePdAmplitude,
      insulationResistance,
      tanDelta,
      tanDeltaSeverityLevel: mapTanDeltaToLevel(tanDelta || tdIeee4002Criteria),
      tanDeltaAmplitude,
      visualPictureUrl: h.visualPictureUrl || '',
      thermalImageUrl: h.thermalImageUrl || '',
      hasOnlinePrpd,
      onlinePrpdImageUrl,
      onlinePrpdChannel,
      onlinePrpdPhase,
      onlinePrpdPeakAmplitude,
      onlinePrpdAvgAmplitude,
      onlinePrpdPulseRate,
      onlinePrpdPhaseRange,
      onlinePrpdDefectType,
      onlinePrpdSeverity,
      onlinePrpdSeverityScore,
      diagnosticSummary: pd.diagnosticSummary || pd.summaryAnalysis || h.diagnosticSummary || h.pdDiagnosticSummary || '',
      hasOfflinePd,
      offlineTestDate,
      offlineTestVoltage,
      offlineCableLengthM,
      offlineNumberOfDefects,
      offlineMaxDischargeNc,
      offlineDefectLocation,
      offlineInceptionVoltageKv,
      offlineDefectClassification,
      offlineIeeeVerdict,
      offlineRiskLevel,
      tdStage1Mean,
      tdStage2Mean,
      tdStage3Mean,
      tdDeltaTipUp,
      tdIeee4002Criteria,
      offlinePdfReportUrl,
      offlinePdfReportName,
      chartPdAmplitude,
      chartPdPulseRate: onlinePrpdPulseRate ?? 0,
      chartTanDeltaLoss: tdStage2Mean ?? tanDeltaAmplitude,
      rawAsset: h,
      rawPd: Object.keys(pd).length > 0 ? pd : undefined
    };
  });
}

function pctChange(fromVal: number | null, toVal: number | null): number | null {
  if (fromVal === null || toVal === null) return null;
  if (fromVal === 0) {
    if (toVal === 0) return 0;
    return null; // percentage growth from 0 baseline is undefined; callers show absolute delta
  }
  return Math.round(((toVal - fromVal) / Math.abs(fromVal)) * 1000) / 10;
}

/**
 * Analyzes chronological PRPD pattern changes and growth rate across every recorded inspection.
 */
export function analyzePrpdGrowth(timeline: DiagnosticTimelinePoint[]): PrpdGrowthAnalysis {
  const prpdPoints = timeline.filter(p => p.hasOnlinePrpd);
  const usePage2Fallback = prpdPoints.length === 0;
  const activePoints = usePage2Fallback
    ? timeline.filter(p => p.onlinePdAmplitude > 0 || p.externalDischarge > 0 || (p.pdResult && p.pdResult !== 'None'))
    : prpdPoints;

  if (activePoints.length === 0) {
    return {
      status: 'no_data',
      statusLabel: 'No PRPD Records Logged',
      records: [],
      baseline: null,
      previous: null,
      latest: null,
      ampChangeAbs: null,
      ampChangePct: null,
      pulseChangeAbs: null,
      pulseChangePct: null,
      phaseSpanChangeDeg: null,
      severityTrajectory: [],
      defectTrajectory: [],
      defectTransitioned: false,
      severityEscalated: false,
      engineeringNotes: [
        'No Online HFCT PRPD captures or PD amplitude measurements are recorded yet for this asset.',
        'Submit an inspection in Submit Log → Wizard Step 2 & Step 4 (Online Measurement) to establish a baseline PRPD fingerprint.'
      ]
    };
  }

  const records: PrpdStepRecord[] = activePoints.map((pt, idx) => {
    const peakAmp = usePage2Fallback
      ? (pt.onlinePdAmplitude > 0 ? pt.onlinePdAmplitude : pt.externalDischarge)
      : (pt.onlinePrpdPeakAmplitude ?? (pt.onlinePdAmplitude > 0 ? pt.onlinePdAmplitude : null));
    const pulseRate = usePage2Fallback ? null : pt.onlinePrpdPulseRate;
    const phaseRange = pt.onlinePrpdPhaseRange || '';
    const phaseSpanDeg = parsePhaseSpanDegrees(phaseRange);
    const defectType = pt.onlinePrpdDefectType || (pt.pdResult && pt.pdResult !== 'None' ? pt.pdResult : 'Not Recorded');
    const severity = pt.onlinePrpdSeverity || 'Not Evaluated';
    const severityScore = pt.onlinePrpdSeverityScore;
    const channelPhase = [pt.onlinePrpdChannel, pt.onlinePrpdPhase].filter(Boolean).join(' · ') || 'Not Recorded';

    if (idx === 0) {
      return {
        point: pt,
        stepIndex: 1,
        source: usePage2Fallback ? 'Wizard Page 2 (Online PD Fallback)' : 'Wizard Page 4 (HFCT PRPD)',
        peakAmplitude: peakAmp,
        avgAmplitude: pt.onlinePrpdAvgAmplitude,
        pulseRate,
        phaseRange,
        phaseSpanDeg,
        defectType,
        severity,
        severityScore,
        imageUrl: pt.onlinePrpdImageUrl,
        channelPhase,
        ampDeltaFromPrev: null,
        ampDeltaPctFromPrev: null,
        pulseDeltaFromPrev: null,
        pulseDeltaPctFromPrev: null,
        phaseSpanDeltaFromPrev: null,
        severityDeltaFromPrev: 0,
        defectChangedFromPrev: false,
        stepVerdict: 'Baseline Reference'
      };
    }

    const prev = activePoints[idx - 1];
    const prevAmp = usePage2Fallback
      ? (prev.onlinePdAmplitude > 0 ? prev.onlinePdAmplitude : prev.externalDischarge)
      : (prev.onlinePrpdPeakAmplitude ?? (prev.onlinePdAmplitude > 0 ? prev.onlinePdAmplitude : null));
    const prevPulse = usePage2Fallback ? null : prev.onlinePrpdPulseRate;
    const prevSpan = parsePhaseSpanDegrees(prev.onlinePrpdPhaseRange);
    const prevDefect = prev.onlinePrpdDefectType || (prev.pdResult && prev.pdResult !== 'None' ? prev.pdResult : 'Not Recorded');

    const ampDelta = peakAmp !== null && prevAmp !== null ? Math.round((peakAmp - prevAmp) * 100) / 100 : null;
    const ampPct = pctChange(prevAmp, peakAmp);
    const pulseDelta = pulseRate !== null && prevPulse !== null ? Math.round((pulseRate - prevPulse) * 100) / 100 : null;
    const pulsePct = pctChange(prevPulse, pulseRate);
    const spanDelta = phaseSpanDeg !== null && prevSpan !== null ? Math.round((phaseSpanDeg - prevSpan) * 10) / 10 : null;
    const sevDelta = (severityScore > 0 && prev.onlinePrpdSeverityScore > 0) ? (severityScore - prev.onlinePrpdSeverityScore) : 0;
    const defectChanged = defectType !== 'Not Recorded' && prevDefect !== 'Not Recorded' && defectType.toLowerCase() !== prevDefect.toLowerCase();

    let stepVerdict = 'Stable';
    if (sevDelta > 0 || (ampPct !== null && ampPct >= 25) || (pulsePct !== null && pulsePct >= 25)) {
      stepVerdict = severityScore >= 4 ? 'Critical Growth' : 'Escalating';
    } else if ((ampPct !== null && ampPct > 5) || (pulsePct !== null && pulsePct > 5) || (spanDelta !== null && spanDelta > 15)) {
      stepVerdict = 'Increasing';
    } else if (sevDelta < 0 || ((ampPct !== null && ampPct <= -10) && (pulsePct === null || pulsePct <= -5))) {
      stepVerdict = 'Decreasing';
    } else if (ampDelta !== null && ampDelta > 0 && prevAmp === 0) {
      stepVerdict = 'New Activity';
    }

    return {
      point: pt,
      stepIndex: idx + 1,
      source: usePage2Fallback ? 'Wizard Page 2 (Online PD Fallback)' : 'Wizard Page 4 (HFCT PRPD)',
      peakAmplitude: peakAmp,
      avgAmplitude: pt.onlinePrpdAvgAmplitude,
      pulseRate,
      phaseRange,
      phaseSpanDeg,
      defectType,
      severity,
      severityScore,
      imageUrl: pt.onlinePrpdImageUrl,
      channelPhase,
      ampDeltaFromPrev: ampDelta,
      ampDeltaPctFromPrev: ampPct,
      pulseDeltaFromPrev: pulseDelta,
      pulseDeltaPctFromPrev: pulsePct,
      phaseSpanDeltaFromPrev: spanDelta,
      severityDeltaFromPrev: sevDelta,
      defectChangedFromPrev: defectChanged,
      stepVerdict
    };
  });

  const baseline = records[0];
  const latest = records[records.length - 1];
  const previous = records.length > 1 ? records[records.length - 2] : null;

  const severityTrajectory = records.map(r => r.severity).filter(s => s && s !== 'Not Evaluated');
  const defectTrajectory = records.map(r => r.defectType).filter(d => d && d !== 'Not Recorded');

  if (records.length === 1) {
    const notes: string[] = [
      `Single baseline record captured on ${baseline.point.timestamp} (${baseline.source}).`
    ];
    if (baseline.peakAmplitude !== null) {
      notes.push(`Baseline peak amplitude is ${baseline.peakAmplitude} mV/pC${baseline.pulseRate !== null ? ` at ${baseline.pulseRate} pps` : ''}.`);
    }
    notes.push('Log at least one follow-up inspection via Submit Log → Step 4 to quantify PRPD amplitude growth, pulse-rate drift, and phase window expansion.');
    return {
      status: 'insufficient_data',
      statusLabel: 'Baseline Only (1 Record)',
      records,
      baseline,
      previous: null,
      latest,
      ampChangeAbs: null,
      ampChangePct: null,
      pulseChangeAbs: null,
      pulseChangePct: null,
      phaseSpanChangeDeg: null,
      severityTrajectory,
      defectTrajectory,
      defectTransitioned: false,
      severityEscalated: false,
      engineeringNotes: notes
    };
  }

  const ampChangeAbs =
    latest.peakAmplitude !== null && baseline.peakAmplitude !== null
      ? Math.round((latest.peakAmplitude - baseline.peakAmplitude) * 100) / 100
      : null;
  const ampChangePct = pctChange(baseline.peakAmplitude, latest.peakAmplitude);

  const pulseChangeAbs =
    latest.pulseRate !== null && baseline.pulseRate !== null
      ? Math.round((latest.pulseRate - baseline.pulseRate) * 100) / 100
      : null;
  const pulseChangePct = pctChange(baseline.pulseRate, latest.pulseRate);

  const phaseSpanChangeDeg =
    latest.phaseSpanDeg !== null && baseline.phaseSpanDeg !== null
      ? Math.round((latest.phaseSpanDeg - baseline.phaseSpanDeg) * 10) / 10
      : null;

  const severityEscalated =
    latest.severityScore > 0 &&
    baseline.severityScore > 0 &&
    latest.severityScore > baseline.severityScore;

  const uniqueDefects = Array.from(new Set(defectTrajectory.map(d => d.toLowerCase())));
  const defectTransitioned = uniqueDefects.length > 1;

  // Determine overall PRPD Pattern Growth Status strictly from quantitative changes
  let status: PrpdGrowthStatus = 'stable';
  let statusLabel = 'Stable / Controlled';

  const bigAmpSpike = (ampChangePct !== null && ampChangePct >= 50) || (baseline.peakAmplitude === 0 && (latest.peakAmplitude ?? 0) > 100);
  const bigPulseSpike = (pulseChangePct !== null && pulseChangePct >= 50) || (baseline.pulseRate === 0 && (latest.pulseRate ?? 0) > 100);
  const modAmpRise = (ampChangePct !== null && ampChangePct >= 20) || (baseline.peakAmplitude === 0 && (latest.peakAmplitude ?? 0) > 20);
  const modPulseRise = (pulseChangePct !== null && pulseChangePct >= 20) || (baseline.pulseRate === 0 && (latest.pulseRate ?? 0) > 20);
  const slightRise =
    (ampChangePct !== null && ampChangePct > 5) ||
    (pulseChangePct !== null && pulseChangePct > 5) ||
    (phaseSpanChangeDeg !== null && phaseSpanChangeDeg >= 20);
  const clearDrop =
    (latest.severityScore > 0 && baseline.severityScore > 0 && latest.severityScore < baseline.severityScore) ||
    ((ampChangePct !== null && ampChangePct <= -10) && (pulseChangePct === null || pulseChangePct <= -5));

  if ((severityEscalated && latest.severityScore >= 4) || (bigAmpSpike && bigPulseSpike) || (latest.severityScore >= 4 && (modAmpRise || modPulseRise))) {
    status = 'critical_escalation';
    statusLabel = 'Critical Escalation';
  } else if (severityEscalated || modAmpRise || modPulseRise) {
    status = 'accelerating_growth';
    statusLabel = 'Accelerating Growth';
  } else if (clearDrop) {
    status = 'improving';
    statusLabel = 'Improving / Mitigated';
  } else if (slightRise || defectTransitioned) {
    status = 'gradual_increase';
    statusLabel = 'Gradual Pattern Shift';
  }

  const notes: string[] = [];
  if (ampChangeAbs !== null) {
    const sign = ampChangeAbs > 0 ? '+' : '';
    const pctStr = ampChangePct !== null ? ` (${ampChangePct > 0 ? '+' : ''}${ampChangePct}%)` : '';
    notes.push(
      `Peak PD amplitude shifted from ${baseline.peakAmplitude} to ${latest.peakAmplitude} mV/pC (${sign}${ampChangeAbs} mV/pC${pctStr}) across ${records.length} inspections.`
    );
  }
  if (pulseChangeAbs !== null) {
    const sign = pulseChangeAbs > 0 ? '+' : '';
    const pctStr = pulseChangePct !== null ? ` (${pulseChangePct > 0 ? '+' : ''}${pulseChangePct}%)` : '';
    notes.push(
      `Pulse repetition rate moved from ${baseline.pulseRate} to ${latest.pulseRate} pps (${sign}${pulseChangeAbs} pps${pctStr}).`
    );
  }
  if (phaseSpanChangeDeg !== null) {
    const sign = phaseSpanChangeDeg > 0 ? '+' : '';
    notes.push(
      `Active AC phase discharge window changed from ${baseline.phaseSpanDeg}° to ${latest.phaseSpanDeg}° (${sign}${phaseSpanChangeDeg}° angular span).`
    );
  }
  if (defectTransitioned) {
    notes.push(`Defect pattern classification transitioned: ${defectTrajectory.join(' → ')}.`);
  }
  if (severityEscalated) {
    notes.push(`Severity escalated from ${baseline.severity} to ${latest.severity} — schedule targeted HFCT/acoustic localization or offline VLF verification.`);
  } else if (notes.length === 0) {
    notes.push(`PRPD records remained consistent across ${records.length} logged inspections (${baseline.point.shortDate} to ${latest.point.shortDate}).`);
  }

  return {
    status,
    statusLabel,
    records,
    baseline,
    previous,
    latest,
    ampChangeAbs,
    ampChangePct,
    pulseChangeAbs,
    pulseChangePct,
    phaseSpanChangeDeg,
    severityTrajectory,
    defectTrajectory,
    defectTransitioned,
    severityEscalated,
    engineeringNotes: notes
  };
}
