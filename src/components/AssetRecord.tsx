import { useState, useEffect, useMemo, ChangeEvent } from 'react';
import { jsPDF } from 'jspdf';
import { QRCodeSVG } from 'qrcode.react';
import { exportAssetToPDF } from '../utils/pdfGenerator';
import { getBangkokTimestamp, parseTimestampMs, formatSubmissionFolderName, getLatestAssetsByEquipmentId } from '../utils/dateUtils';
import { 
  CableAsset, 
  PEAUser, 
  EquipmentType, 
  LocationType, 
  PDResultType, 
  TanDeltaResult,
  PDDiagnosticInformation,
  RegistrationMethod
} from '../types';
import { 
  PEA_AREAS, 
  PEA_AREA_NAMES, 
  PEA_AREA_CITIES, 
  EQUIPMENT_TYPES, 
  MANUFACTURERS, 
  COUNTRIES_OF_ORIGIN, 
  VOLTAGE_LEVELS,
  calculateHealth,
  generateEquipmentId,
  getAvailableEquipmentTypes,
  getManufacturersForEquipmentType,
  getDefaultCountryForManufacturer,
  formatShortUrl,
  getAssetArea,
  PHASE_OPTIONS
} from '../utils/peaData';
import { 
  fetchSheetsData, 
  formatToDDMMYYYY,
  updateSheetRow, 
  appendGeneralRow, 
  appendEngineeringRow, 
  appendVisualRow,
  upsertPdDiagnosticRow,
  fetchSheetsRowIndices,
  uploadImageToDrive,
  getMasterSpreadsheetsMap,
  getEffectiveGoogleToken,
  deleteAssetFromSpreadsheetAndDrive
} from '../utils/googleSheets';
import { getSectorSpreadsheet, saveSectorSpreadsheet, saveCentralAssetsCache, sendAdminNotification } from '../utils/firestore';
import { canUserUploadOrEdit } from '../utils/userManagement';
import { RegistrationProgressModal } from './RegistrationProgressModal';
import { processUploadedImageFile } from '../utils/imagePreview';
import { logAssetActivity, deriveAssetArea, AssetActivityLog } from '../utils/auditLogger';

function safeSetLocalStorage(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch (err) {
    console.warn(`[LocalStorage] Storage quota limit exceeded for key "${key}". Skipped local storage dump.`);
  }
}
import { 
  Search, 
  Database, 
  FilePenLine, 
  Sparkles, 
  Check, 
  X, 
  AlertCircle, 
  Save, 
  Calendar, 
  Landmark, 
  MapPin, 
  Eye, 
  Loader2, 
  Wrench,
  Camera,
  Activity,
  History,
  TrendingUp,
  ExternalLink,
  Edit,
  FileText,
  ChevronDown,
  ChevronUp,
  QrCode,
  FileSpreadsheet,
  Copy,
  ShieldCheck,
  ZoomIn,
  Trash2,
  AlertTriangle
} from 'lucide-react';
import { AssetQRCodeModal, QRScannerModal } from './AssetQRCodeModal';
import WizardTelemetryOverview from './diagnostics/WizardTelemetryOverview';
import OnlinePrpdDiagnostics from './diagnostics/OnlinePrpdDiagnostics';
import OfflinePdDiagnostics from './diagnostics/OfflinePdDiagnostics';
import DiagnosticTrendsAndPrpdGrowth from './diagnostics/DiagnosticTrendsAndPrpdGrowth';
import { buildDiagnosticTimeline, analyzePrpdGrowth } from '../utils/prpdGrowthAnalysis';
import DiagnosticEditModal from './DiagnosticEditModal';
import AssetSearchExport from './AssetSearchExport';
import { SapBrandModelPicker } from './SapBrandModelPicker';
import { validateSapBrandAndModel } from '../utils/sapBrandModelLibrary';
import {
  REG_METHOD_ZPMC001,
  REG_METHOD_ZMME020,
  normalizeRegistrationMethod,
  isZmme020Method,
  resolveZmme020WarrantyDates,
  normalizeCountryToFullName
} from '../utils/zmme020Utils';

interface AssetRecordProps {
  user: PEAUser;
  googleToken: string | null;
  spreadsheetId: string | null;
  folderId: string | null;
  assets?: CableAsset[];
  onRefresh?: () => void;
  initialEquipmentId?: string | null;
  inspectedLog?: AssetActivityLog | null;
  onClearInspectMode?: () => void;
}

export default function AssetRecord({ 
  user, 
  googleToken, 
  spreadsheetId, 
  folderId,
  assets,
  onRefresh,
  initialEquipmentId,
  inspectedLog,
  onClearInspectMode
}: AssetRecordProps) {
  // --- Sub-Tab State (Inspector vs Search & Export) ---
  const [activeSubTab, setActiveSubTab] = useState<'inspector' | 'search_export'>('inspector');

  // --- Filter State ---
  const [filterArea, setFilterArea] = useState<string>((user.role === 'Admin' || user.role === 'Manager') ? 'All' : user.interestArea);
  const [filterCity, setFilterCity] = useState<string>('All');
  const [filterVoltage, setFilterVoltage] = useState<string>('All');
  const [filterEqType, setFilterEqType] = useState<string>('All');
  const [filterYear, setFilterYear] = useState<string>('All');
  const [searchType, setSearchType] = useState<'PEA Number' | 'Equipment Number ADS' | 'Account Asset Number (AA)' | 'Equipment ID' | 'WBS'>('PEA Number');
  const [searchValue, setSearchValue] = useState<string>('');

  // --- Database State ---
  const [allAssets, setAllAssets] = useState<CableAsset[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);

  // Registration Progress Modal State
  const [progressModal, setProgressModal] = useState<{
    isOpen: boolean;
    title: string;
    stepMessage: string;
    percent: number;
    isError: boolean;
    errorMessage?: string;
    isComplete: boolean;
  }>({
    isOpen: false,
    title: 'Registering New Asset Record',
    stepMessage: '',
    percent: 0,
    isError: false,
    isComplete: false
  });
  const [loadingAI, setLoadingAI] = useState<boolean>(false);
  const [syncStatus, setSyncStatus] = useState<string>('');

  // --- Selected Asset & Edit Forms ---
  const [selectedAsset, setSelectedAsset] = useState<CableAsset | null>(null);
  const [isEditing, setIsEditing] = useState<boolean>(false);
  const [copiedDoc, setCopiedDoc] = useState<boolean>(false);

  // --- QR Code Modals State ---
  const [showQRModal, setShowQRModal] = useState<boolean>(false);
  const [showScannerModal, setShowScannerModal] = useState<boolean>(false);
  const [qrAsset, setQrAsset] = useState<CableAsset | null>(null);

  // --- Topic 3: Enlarged Picture Modal State ---
  const [enlargedImage, setEnlargedImage] = useState<{
    url: string;
    fallbackUrl?: string;
    title: string;
    subtitle?: string;
    type?: 'visual' | 'thermal' | 'satellite';
    externalUrl?: string;
  } | null>(null);

  // Derived state: keep only the latest revision of each unique equipment ID for general browsing & search
  const latestAssets = useMemo(() => {
    return getLatestAssetsByEquipmentId(allAssets);
  }, [allAssets]);

  // Derived state: find all equipment matching the current WBS search query
  const wbsMatchingAssets = useMemo(() => {
    if (searchType !== 'WBS' || !searchValue.trim()) return [];
    const query = searchValue.trim().toLowerCase();
    return latestAssets.filter(a => a.wbs?.trim().toLowerCase().includes(query));
  }, [searchType, searchValue, latestAssets]);

  // Derived state: find all revisions (edit history) of the selected equipment ID
  const selectedAssetHistory = useMemo(() => {
    if (!selectedAsset) return [];
    return allAssets
      .filter(a => a.equipmentId === selectedAsset.equipmentId)
      .sort((a, b) => {
        const timeDiff = parseTimestampMs(a.timestamp) - parseTimestampMs(b.timestamp);
        if (timeDiff !== 0) return timeDiff;
        return (Number(a.number) || 0) - (Number(b.number) || 0);
      });
  }, [selectedAsset, allAssets]);

  const handleExportWBSCSV = () => {
    if (wbsMatchingAssets.length === 0) return;

    const headers = [
      'Number',
      'Timestamp',
      'Operator Name',
      'Voltage Level',
      'City',
      'Equipment Type',
      'Manufacturer',
      'Country',
      'Location Type',
      'Substation Name',
      'Landmark',
      'Latitude',
      'Longitude',
      'Year of Registration',
      'PEA Number',
      'Asset Number',
      'ADS Number',
      'Production Month',
      'Installation Date',
      'WBS Code',
      'Business Type',
      'Cost Center',
      'GIS Tag',
      'Asset Class',
      'Contract Number',
      'Feeder',
      'Substation ID',
      'Operate ID',
      'Serial Number',
      'Model',
      'Work Order',
      'Size',
      'Asset Value',
      'Equipment ID',
      'QR Document (Col AH)',
      'Phase (Col AI)',
      'Health Score',
      'Health Status',
      'Latest Updated By',
      'Latest Updated At'
    ];

    const escapeVal = (val: any) => {
      if (val === undefined || val === null) return '';
      let str = String(val).trim();
      str = str.replace(/"/g, '""');
      return `"${str}"`;
    };

    const rows = wbsMatchingAssets.map((asset, index) => {
      return [
        escapeVal(index + 1),
        escapeVal(asset.timestamp),
        escapeVal(asset.operatorName),
        escapeVal(asset.voltageLevel),
        escapeVal(asset.city),
        escapeVal(asset.equipmentType),
        escapeVal(asset.manufacturer),
        escapeVal(asset.country),
        escapeVal(asset.locationType),
        escapeVal(asset.substationName),
        escapeVal(asset.landmark),
        escapeVal(asset.gps?.lat),
        escapeVal(asset.gps?.lng),
        escapeVal(asset.yearOfRegistration),
        escapeVal(asset.peaNumber),
        escapeVal(asset.assetNumber),
        escapeVal(asset.adsNumber),
        escapeVal(asset.productionMonth),
        escapeVal(asset.installationDate),
        escapeVal(asset.wbs),
        escapeVal(asset.businessType),
        escapeVal(asset.costCenter),
        escapeVal(asset.gistag),
        escapeVal(asset.class),
        escapeVal(asset.contractNumber),
        escapeVal(asset.feeder),
        escapeVal(asset.substationId),
        escapeVal(asset.operateId),
        escapeVal(asset.serialNumber),
        escapeVal(asset.model),
        escapeVal(asset.workOrder),
        escapeVal(asset.size),
        escapeVal(asset.assetValue),
        escapeVal(asset.equipmentId),
        escapeVal(asset.qrDocument),
        escapeVal(asset.phase),
        escapeVal(asset.healthScore),
        escapeVal(asset.healthStatus),
        escapeVal(asset.latestUpdatedBy),
        escapeVal(asset.latestUpdatedAt)
      ].join(',');
    });

    const csvContent = "\uFEFF" + [headers.join(','), ...rows].join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const cleanWbs = searchValue.trim().replace(/[^a-zA-Z0-9_-]/g, '_');
    link.setAttribute('download', `WBS_Export_${cleanWbs}_${new Date().toISOString().substring(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const editCount = useMemo(() => {
    return Math.max(0, selectedAssetHistory.length - 1);
  }, [selectedAssetHistory]);

  // --- Admin Diagnostics & PDF State ---
  const [adminSuitePage, setAdminSuitePage] = useState<'wizard_telemetry' | 'online_prpd' | 'offline_pd' | 'trends_growth'>('wizard_telemetry');
  const [generatingPDF, setGeneratingPDF] = useState<boolean>(false);

  const diagnosticTimeline = useMemo(() => {
    return buildDiagnosticTimeline(selectedAsset, selectedAssetHistory);
  }, [selectedAsset, selectedAssetHistory]);

  const prpdGrowthSummary = useMemo(() => {
    return analyzePrpdGrowth(diagnosticTimeline);
  }, [diagnosticTimeline]);

  const handleDownloadExecutivePDF = async () => {
    if (!selectedAsset) return;
    setGeneratingPDF(true);
    try {
      const doc = new jsPDF('p', 'mm', 'a4');
      const docWidth = doc.internal.pageSize.getWidth();
      
      // 1. Header Banner
      doc.setFillColor(74, 20, 140); // Deep royal purple
      doc.rect(0, 0, docWidth, 40, 'F');
      
      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(16);
      doc.text('PROVINCIAL ELECTRICITY AUTHORITY OF THAILAND', 15, 18);
      
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(10);
      doc.text('CABLE INTEGRITY INTELLIGENCE DIVISION  |  EXECUTIVE REPORT', 15, 25);
      
      const today = new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
      doc.setFontSize(8);
      doc.text(`REPORT GENERATED: ${today.toUpperCase()}`, docWidth - 15, 25, { align: 'right' });

      // 2. Document Details
      doc.setTextColor(50, 50, 50);
      doc.setFontSize(14);
      doc.setFont('helvetica', 'bold');
      doc.text('EXECUTIVE ASSET DIAGNOSTIC SUMMARY', 15, 52);
      
      doc.setFontSize(9);
      doc.setFont('helvetica', 'normal');
      doc.text(`This document compiles active diagnostic telemetry, historical parametric patterns, and PRPD progression analysis for the grid transmission asset:`, 15, 58);
      
      doc.setFont('helvetica', 'bold');
      doc.text(`Equipment ID: ${selectedAsset.equipmentId}`, 15, 63);

      const latestPt = diagnosticTimeline[diagnosticTimeline.length - 1];

      // Draw a neat bounding box for General details
      doc.setFillColor(250, 250, 250);
      doc.rect(15, 68, docWidth - 30, 52, 'F');
      doc.setDrawColor(230, 230, 230);
      doc.rect(15, 68, docWidth - 30, 52, 'S');

      // Left Column details
      doc.setFontSize(9);
      doc.setFont('helvetica', 'bold');
      doc.text('GENERAL PROPERTIES', 20, 75);
      
      doc.setFont('helvetica', 'normal');
      doc.text(`PEA Identifier: ${selectedAsset.peaNumber || 'N/A'}`, 20, 81);
      doc.text(`SAP Asset Number: ${selectedAsset.assetNumber || 'N/A'}`, 20, 86);
      doc.text(`ADS Line Number: ${selectedAsset.adsNumber || 'N/A'}`, 20, 91);
      doc.text(`Voltage Level: ${selectedAsset.voltageLevel || 'N/A'} kV`, 20, 96);
      doc.text(`Installation Year: ${selectedAsset.yearOfRegistration || 'N/A'}`, 20, 101);
      doc.text(`Location City: ${selectedAsset.city || 'N/A'}`, 20, 106);
      doc.text(`PRPD Growth Verdict: ${prpdGrowthSummary.statusLabel}`, 20, 111);

      // Right Column details
      doc.setFont('helvetica', 'bold');
      doc.text('INTEGRITY TELEMETRY (WIZARD STEPS 2-5)', docWidth / 2 + 10, 75);
      
      doc.setFont('helvetica', 'normal');
      doc.text(`Health Score / Band: ${selectedAsset.healthScore || '100'} / 100 (${selectedAsset.healthStatus || 'Green'})`, docWidth / 2 + 10, 81);
      doc.text(`Load / Sheath: ${latestPt?.loadCurrent ?? selectedAsset.loadCurrent ?? 0} A / ${latestPt?.sheathCurrent ?? selectedAsset.sheathCurrent ?? 0} A`, docWidth / 2 + 10, 86);
      doc.text(`Surface Temp: ${latestPt?.surfaceTemperature ?? selectedAsset.surfaceTemperature ?? 0} C`, docWidth / 2 + 10, 91);
      doc.text(`Online PRPD Amp / Pulse: ${latestPt?.onlinePrpdPeakAmplitude ?? latestPt?.onlinePdAmplitude ?? 0} / ${latestPt?.onlinePrpdPulseRate ?? 0} pps`, docWidth / 2 + 10, 96);
      doc.text(`Insulation Resistance: ${latestPt?.insulationResistance ?? selectedAsset.insulationResistance ?? 0} GOhm`, docWidth / 2 + 10, 101);
      doc.text(`Tan Delta Result: ${latestPt?.tdIeee4002Criteria || latestPt?.tanDelta || selectedAsset.tanDelta || 'No Record'}`, docWidth / 2 + 10, 106);
      doc.text(`Offline Qmax / Risk: ${latestPt?.offlineMaxDischargeNc ?? 'N/A'} nC / ${latestPt?.offlineRiskLevel || 'N/A'}`, docWidth / 2 + 10, 111);

      // 3. Historical parametric overview
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(11);
      doc.text('HISTORICAL PARAMETRIC & PRPD AUDIT TRAIL', 15, 130);

      // Draw a table for past audits
      doc.setFillColor(245, 245, 245);
      doc.rect(15, 135, docWidth - 30, 8, 'F');
      
      doc.setFontSize(7.5);
      doc.setFont('helvetica', 'bold');
      doc.text('#', 17, 140);
      doc.text('DATE', 24, 140);
      doc.text('OPERATOR', 50, 140);
      doc.text('LOAD(A)', 78, 140);
      doc.text('TEMP(C)', 96, 140);
      doc.text('PD AMP', 114, 140);
      doc.text('PULSE(pps)', 134, 140);
      doc.text('INSUL(GOhm)', 156, 140);
      doc.text('PRPD SEV', 178, 140);

      doc.setFont('helvetica', 'normal');
      let currentY = 147;
      // Draw rows from history data
      const limitHistory = diagnosticTimeline.slice(-5); // take latest 5 entries
      limitHistory.forEach((h) => {
        doc.line(15, currentY - 4, docWidth - 15, currentY - 4);
        doc.text(String(h.index), 17, currentY);
        doc.text(String(h.displayLabel).substring(0, 14), 24, currentY);
        doc.text(String(h.operatorName).substring(0, 13), 50, currentY);
        doc.text(String(h.loadCurrent), 78, currentY);
        doc.text(String(h.surfaceTemperature), 96, currentY);
        doc.text(String(h.chartPdAmplitude), 114, currentY);
        doc.text(String(h.onlinePrpdPulseRate ?? '-'), 134, currentY);
        doc.text(String(h.insulationResistance), 156, currentY);
        doc.text(String(h.onlinePrpdSeverity || '-').substring(0, 10), 178, currentY);
        currentY += 6;
      });
      doc.line(15, currentY - 4, docWidth - 15, currentY - 4);

      // 4. AI Lifecycle Recommendation Box
      currentY += 6;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(11);
      doc.text('AI DIAGNOSTIC INTEGRITY RECOMMENDATION', 15, currentY);
      
      currentY += 4;
      doc.setFillColor(253, 244, 255); // light purple
      doc.rect(15, currentY, docWidth - 30, 48, 'F');
      doc.setDrawColor(243, 232, 255);
      doc.rect(15, currentY, docWidth - 30, 48, 'S');

      doc.setTextColor(112, 26, 117);
      doc.setFontSize(9);
      doc.setFont('helvetica', 'bold');
      doc.text('EXECUTIVE LIFECYCLE DECISION MAKER GUIDANCE:', 20, currentY + 6);
      
      doc.setTextColor(60, 60, 60);
      doc.setFont('helvetica', 'normal');
      
      // Determine recommendation text
      let pdfRecText1 = '';
      let pdfRecText2 = '';
      let pdfRecText3 = '';
      let pdfRecText4 = '';
      
      const isCritical = selectedAsset.healthStatus === 'Red' || selectedAsset.healthStatus === 'Orange';
      if (isCritical) {
        pdfRecText1 = "CRITICAL ADVISORY: Telemetry thresholds cross maximum baseline operating safety boundaries.";
        pdfRecText2 = "1. Immediate field dispatch is requested within 48 hours for contact tension mapping and thermal scanning.";
        pdfRecText3 = "2. Execute high-frequency shield grounding test to identify solid-bonding or earth-rod contact anomalies.";
        pdfRecText4 = "3. Coordinate with regional logistics to procure replacement joints/elbows prior to system dielectric failure.";
      } else {
        pdfRecText1 = "BASELINE SAFE: Operational parameters are within acceptable thermal and dielectric limits.";
        pdfRecText2 = "1. Keep alive directives: Continue standard scheduled quarterly visual inspections and thermal sweeps.";
        pdfRecText3 = "2. Standard maintenance guidelines: Verify silicone sealant grease and clean termination surface bushings.";
        pdfRecText4 = "3. Check shield wire contacts to verify standard earth grounding remains below 5 Ohms.";
      }
      
      doc.text(pdfRecText1, 20, currentY + 14);
      doc.text(pdfRecText2, 20, currentY + 22);
      doc.text(pdfRecText3, 20, currentY + 30);
      doc.text(pdfRecText4, 20, currentY + 38);

      // 5. Sign-off Footer
      doc.setTextColor(150, 150, 150);
      doc.setFontSize(7);
      doc.text('CONFIDENTIALITY NOTICE: THIS REPORT CONTROLS PROVINCIAL ELECTRICITY AUTHORITY CRITICAL POWER INFRASTRUCTURE. DATA REDISTRIBUTION IS FORBIDDEN.', docWidth / 2, 275, { align: 'center' });
      
      doc.setFillColor(112, 26, 117);
      doc.rect(0, 285, docWidth, 12, 'F');

      doc.save(`PEA_Asset_Report_${selectedAsset.equipmentId}.pdf`);
    } catch (err: any) {
      alert(`PDF Generation Failed: ${err.message || 'Unknown error.'}`);
    } finally {
      setGeneratingPDF(false);
    }
  };

  // --- Audit & Inspect Highlight State ---
  const [inspectedLogState, setInspectedLogState] = useState<AssetActivityLog | null>(inspectedLog || null);

  useEffect(() => {
    if (inspectedLog) {
      setInspectedLogState(inspectedLog);
    }
  }, [inspectedLog]);

  // Derived state: Determine which fields were modified in the inspected activity or across revisions
  const highlightedFields = useMemo(() => {
    if (!selectedAsset) return new Set<string>();
    const fields = new Set<string>();

    // 1. If explicit log.changedFields exists
    if (inspectedLogState?.changedFields && Array.isArray(inspectedLogState.changedFields) && inspectedLogState.changedFields.length > 0) {
      for (const f of inspectedLogState.changedFields) {
        const lower = f.toLowerCase().trim();
        if (lower.includes('general') || lower.includes('detail')) {
          ['voltageLevel', 'city', 'locationType', 'equipmentType', 'substationName', 'landmark', 'gps', 'yearOfRegistration', 'assetNumber', 'adsNumber', 'assetValue', 'model', 'serialNumber', 'size', 'manufacturer', 'country', 'wbs'].forEach(k => fields.add(k));
        } else if (lower.includes('engineering') || lower.includes('telemetry') || lower.includes('spec')) {
          ['loadCurrent', 'sheathCurrent', 'surfaceTemperature', 'externalDischarge', 'pdResult', 'onlinePdAmplitude', 'insulationResistance', 'tanDelta'].forEach(k => fields.add(k));
        } else if (lower.includes('visual') || lower.includes('thermal') || lower.includes('image') || lower.includes('photo')) {
          fields.add('visualPictureUrl');
          fields.add('thermalImageUrl');
        } else {
          fields.add(f);
        }
      }
    }

    // 2. If current asset has changedFields recorded
    if (selectedAsset.changedFields && Array.isArray(selectedAsset.changedFields) && selectedAsset.changedFields.length > 0) {
      for (const f of selectedAsset.changedFields) {
        const lower = f.toLowerCase().trim();
        if (lower.includes('general') || lower.includes('detail')) {
          ['voltageLevel', 'city', 'locationType', 'equipmentType', 'substationName', 'landmark', 'gps', 'yearOfRegistration', 'assetNumber', 'adsNumber', 'assetValue', 'model', 'serialNumber', 'size', 'manufacturer', 'country', 'wbs'].forEach(k => fields.add(k));
        } else if (lower.includes('engineering') || lower.includes('telemetry') || lower.includes('spec')) {
          ['loadCurrent', 'sheathCurrent', 'surfaceTemperature', 'externalDischarge', 'pdResult', 'onlinePdAmplitude', 'insulationResistance', 'tanDelta'].forEach(k => fields.add(k));
        } else if (lower.includes('visual') || lower.includes('thermal') || lower.includes('image') || lower.includes('photo')) {
          fields.add('visualPictureUrl');
          fields.add('thermalImageUrl');
        } else {
          fields.add(f);
        }
      }
    }

    // 3. Direct Diff against previous revision if available in history
    if (selectedAssetHistory.length > 1) {
      const idx = selectedAssetHistory.findIndex(h => h.timestamp === selectedAsset.timestamp && h.equipmentId === selectedAsset.equipmentId);
      const prevRevision = idx > 0 ? selectedAssetHistory[idx - 1] : (idx === -1 ? selectedAssetHistory[selectedAssetHistory.length - 2] : null);

      if (prevRevision && prevRevision !== selectedAsset) {
        if (String(selectedAsset.voltageLevel || '') !== String(prevRevision.voltageLevel || '')) fields.add('voltageLevel');
        if ((selectedAsset.city || '') !== (prevRevision.city || '')) fields.add('city');
        if ((selectedAsset.locationType || '') !== (prevRevision.locationType || '')) fields.add('locationType');
        if ((selectedAsset.equipmentType || '') !== (prevRevision.equipmentType || '')) fields.add('equipmentType');
        if ((selectedAsset.substationName || '') !== (prevRevision.substationName || '')) fields.add('substationName');
        if ((selectedAsset.landmark || '') !== (prevRevision.landmark || '')) fields.add('landmark');
        if (String(selectedAsset.gps?.lat || '') !== String(prevRevision.gps?.lat || '') || String(selectedAsset.gps?.lng || '') !== String(prevRevision.gps?.lng || '')) fields.add('gps');
        if (Number(selectedAsset.yearOfRegistration || 0) !== Number(prevRevision.yearOfRegistration || 0)) fields.add('yearOfRegistration');
        if ((selectedAsset.assetNumber || '') !== (prevRevision.assetNumber || '')) fields.add('assetNumber');
        if ((selectedAsset.adsNumber || '') !== (prevRevision.adsNumber || '')) fields.add('adsNumber');
        if ((selectedAsset.manufacturer || '') !== (prevRevision.manufacturer || '')) fields.add('manufacturer');
        if ((selectedAsset.country || '') !== (prevRevision.country || '')) fields.add('country');
        if ((selectedAsset.model || '') !== (prevRevision.model || '')) fields.add('model');
        if ((selectedAsset.serialNumber || '') !== (prevRevision.serialNumber || '')) fields.add('serialNumber');
        if ((selectedAsset.size || '') !== (prevRevision.size || '')) fields.add('size');
        if ((selectedAsset.assetValue || '') !== (prevRevision.assetValue || '')) fields.add('assetValue');
        if ((selectedAsset.productionMonth || '') !== (prevRevision.productionMonth || '')) fields.add('productionMonth');
        if ((selectedAsset.installationDate || '') !== (prevRevision.installationDate || '')) fields.add('installationDate');
        if ((selectedAsset.wbs || '') !== (prevRevision.wbs || '')) fields.add('wbs');
        if ((selectedAsset.businessType || '') !== (prevRevision.businessType || '')) fields.add('businessType');
        if ((selectedAsset.costCenter || '') !== (prevRevision.costCenter || '')) fields.add('costCenter');
        if ((selectedAsset.gistag || '') !== (prevRevision.gistag || '')) fields.add('gistag');
        if ((selectedAsset.class || '') !== (prevRevision.class || '')) fields.add('class');
        if ((selectedAsset.contractNumber || '') !== (prevRevision.contractNumber || '')) fields.add('contractNumber');
        if ((selectedAsset.feeder || '') !== (prevRevision.feeder || '')) fields.add('feeder');
        if ((selectedAsset.substationId || '') !== (prevRevision.substationId || '')) fields.add('substationId');
        if ((selectedAsset.operateId || '') !== (prevRevision.operateId || '')) fields.add('operateId');
        if ((selectedAsset.workOrder || '') !== (prevRevision.workOrder || '')) fields.add('workOrder');
        if ((selectedAsset.qrDocument || '') !== (prevRevision.qrDocument || '')) fields.add('qrDocument');
        if ((selectedAsset.phase || '') !== (prevRevision.phase || '')) fields.add('phase');
        if (normalizeRegistrationMethod(selectedAsset.registrationMethod) !== normalizeRegistrationMethod(prevRevision.registrationMethod)) fields.add('registrationMethod');
        if ((selectedAsset.materialCode || '') !== (prevRevision.materialCode || '')) fields.add('materialCode');
        if ((selectedAsset.batch || '') !== (prevRevision.batch || '')) fields.add('batch');
        if ((selectedAsset.poNumber || '') !== (prevRevision.poNumber || '')) fields.add('poNumber');
        if ((selectedAsset.poItem || '') !== (prevRevision.poItem || '')) fields.add('poItem');
        if ((selectedAsset.maintenanceArea || '') !== (prevRevision.maintenanceArea || '')) fields.add('maintenanceArea');
        if ((selectedAsset.warrantyUpdateIndicator || '') !== (prevRevision.warrantyUpdateIndicator || '')) fields.add('warrantyUpdateIndicator');
        if ((selectedAsset.warrantyStartDate || '') !== (prevRevision.warrantyStartDate || '')) fields.add('warrantyStartDate');
        if ((selectedAsset.warrantyEndDate || '') !== (prevRevision.warrantyEndDate || '')) fields.add('warrantyEndDate');
        if (Number(selectedAsset.loadCurrent || 0) !== Number(prevRevision.loadCurrent || 0)) fields.add('loadCurrent');
        if (Number(selectedAsset.sheathCurrent || 0) !== Number(prevRevision.sheathCurrent || 0)) fields.add('sheathCurrent');
        if (Number(selectedAsset.surfaceTemperature || 0) !== Number(prevRevision.surfaceTemperature || 0)) fields.add('surfaceTemperature');
        if (Number(selectedAsset.externalDischarge || 0) !== Number(prevRevision.externalDischarge || 0)) fields.add('externalDischarge');
        if ((selectedAsset.pdResult || '') !== (prevRevision.pdResult || '')) fields.add('pdResult');
        if (Number(selectedAsset.onlinePdAmplitude || 0) !== Number(prevRevision.onlinePdAmplitude || 0)) fields.add('onlinePdAmplitude');
        if (Number(selectedAsset.insulationResistance || 0) !== Number(prevRevision.insulationResistance || 0)) fields.add('insulationResistance');
        if ((selectedAsset.tanDelta || '') !== (prevRevision.tanDelta || '')) fields.add('tanDelta');
        if ((selectedAsset.visualPictureUrl || '') !== (prevRevision.visualPictureUrl || '')) fields.add('visualPictureUrl');
        if ((selectedAsset.thermalImageUrl || '') !== (prevRevision.thermalImageUrl || '')) fields.add('thermalImageUrl');
      }
    }

    // 4. If inspected log is an edit but no diff found yet, highlight primary fields
    if (fields.size === 0 && (inspectedLogState?.type === 'edit' || (inspectedLogState?.details && inspectedLogState.details.toLowerCase().includes('edit')))) {
      if (selectedAsset.voltageLevel) fields.add('voltageLevel');
      if (selectedAsset.surfaceTemperature !== undefined) fields.add('surfaceTemperature');
      if (selectedAsset.externalDischarge !== undefined) fields.add('externalDischarge');
      if (selectedAsset.loadCurrent !== undefined) fields.add('loadCurrent');
      if (selectedAsset.pdResult && selectedAsset.pdResult !== 'None') fields.add('pdResult');
      if (selectedAsset.tanDelta && selectedAsset.tanDelta !== 'No record') fields.add('tanDelta');
      if (selectedAsset.assetValue) fields.add('assetValue');
      if (selectedAsset.visualPictureUrl) fields.add('visualPictureUrl');
      if (selectedAsset.thermalImageUrl) fields.add('thermalImageUrl');
    }

    return fields;
  }, [selectedAsset, selectedAssetHistory, inspectedLogState]);

  // Style inputs based on editing state & inspected modified fields highlighting
  const getInputClassName = (fieldKey?: string, isSelect = false) => {
    const isHighlighted = fieldKey && highlightedFields.has(fieldKey);

    if (isHighlighted) {
      return `w-full border-2 rounded-lg py-1.5 ${isSelect ? 'px-2' : 'px-3'} text-xs font-bold transition-all bg-amber-50/95 text-amber-950 border-amber-500 shadow-md ring-2 ring-indigo-500/40 edited-data-box focus:outline-hidden`;
    }

    return `w-full border rounded-lg py-1.5 ${isSelect ? 'px-2' : 'px-3'} text-xs font-semibold focus:outline-hidden transition-all ${
      isEditing 
        ? 'bg-white text-gray-800 border-purple-200 focus:border-purple-600 focus:ring-1 focus:ring-purple-600 shadow-xs' 
        : 'bg-gray-100 text-gray-500 border-gray-200 cursor-not-allowed select-none'
    }`;
  };

  const renderFieldLabel = (label: string, fieldKey: string, extraNote?: string) => {
    const isHighlighted = highlightedFields.has(fieldKey);
    return (
      <div className="flex items-center justify-between gap-1 mb-0.5">
        <label className={`text-[9px] font-bold uppercase ${isHighlighted ? 'text-indigo-900 font-black' : 'text-gray-400'}`}>
          {label} {extraNote && <span className="text-[8px] font-normal lowercase">({extraNote})</span>}
        </label>
        {isHighlighted && (
          <span className="px-1.5 py-0.2 bg-gradient-to-r from-amber-500 via-indigo-600 to-purple-600 text-white rounded text-[8px] font-black uppercase tracking-wider shadow-xs flex items-center gap-0.5 animate-pulse">
            <Sparkles className="w-2 h-2" />
            Edited
          </span>
        )}
      </div>
    );
  };
  
  // Edit variables mapping to the chosen asset
  const [editPeaNumber, setEditPeaNumber] = useState<string>('');
  const [editAssetNumber, setEditAssetNumber] = useState<string>('');
  const [editAdsNumber, setEditAdsNumber] = useState<string>('');
  const [editVoltage, setEditVoltage] = useState<string>('');
  const [editCity, setEditCity] = useState<string>('');
  const [editEqType, setEditEqType] = useState<EquipmentType>('Underground Cable');
  const [editManufacturer, setEditManufacturer] = useState<string>('');
  const [editCountry, setEditCountry] = useState<string>('');
  const [editLocationType, setEditLocationType] = useState<LocationType>('Substation');
  const [editSubstation, setEditSubstation] = useState<string>('');
  const [editLandmark, setEditLandmark] = useState<string>('');
  const [editLat, setEditLat] = useState<string>('');
  const [editLng, setEditLng] = useState<string>('');
  const [editRegYear, setEditRegYear] = useState<number>(new Date().getFullYear());

  const [editLoadCurrent, setEditLoadCurrent] = useState<string>('');
  const [editSheathCurrent, setEditSheathCurrent] = useState<string>('');
  const [editTemp, setEditTemp] = useState<string>('');
  const [editDischarge, setEditDischarge] = useState<string>('');
  const [editPdResult, setEditPdResult] = useState<PDResultType>('None');
  const [editInsulation, setEditInsulation] = useState<string>('');
  const [editTanDelta, setEditTanDelta] = useState<TanDeltaResult>('No Action Required');

  // 15 New General Info columns
  const [editProductionMonth, setEditProductionMonth] = useState<string>('');
  const [editInstallationDate, setEditInstallationDate] = useState<string>('');
  const [editWbs, setEditWbs] = useState<string>('');
  const [editBusinessType, setEditBusinessType] = useState<string>('');
  const [editCostCenter, setEditCostCenter] = useState<string>('');
  const [editGistag, setEditGistag] = useState<string>('');
  const [editClass, setEditClass] = useState<string>('');
  const [editContractNumber, setEditContractNumber] = useState<string>('');
  const [editFeeder, setEditFeeder] = useState<string>('');
  const [editSubstationId, setEditSubstationId] = useState<string>('');
  const [editOperateId, setEditOperateId] = useState<string>('');
  const [editSerialNumber, setEditSerialNumber] = useState<string>('');
  const [editModel, setEditModel] = useState<string>('');
  const [editWorkOrder, setEditWorkOrder] = useState<string>('');
  const [editSize, setEditSize] = useState<string>('400 sq.mm');
  const [editAssetValue, setEditAssetValue] = useState<string>('');
  const [editQrDocument, setEditQrDocument] = useState<string>('');
  const [editPhase, setEditPhase] = useState<string>('');
  const [editRegistrationMethod, setEditRegistrationMethod] = useState<RegistrationMethod>(REG_METHOD_ZPMC001);
  const [editMaterialCode, setEditMaterialCode] = useState<string>('');
  const [editBatch, setEditBatch] = useState<string>('');
  const [editPoNumber, setEditPoNumber] = useState<string>('');
  const [editPoItem, setEditPoItem] = useState<string>('');
  const [editMaintenanceArea, setEditMaintenanceArea] = useState<string>('');
  const [editWarrantyUpdateIndicator, setEditWarrantyUpdateIndicator] = useState<string>('');
  const [editWarrantyStartDate, setEditWarrantyStartDate] = useState<string>('');
  const [editWarrantyEndDate, setEditWarrantyEndDate] = useState<string>('');
  const [zmmeValidationError, setZmmeValidationError] = useState<string | null>(null);
  const [showAdvancedEdit, setShowAdvancedEdit] = useState<boolean>(false);

  const isSelectedAssetZmme020 = isZmme020Method(editRegistrationMethod);

  // Online PD Amplitude
  const [editOnlinePdAmplitude, setEditOnlinePdAmplitude] = useState<string>('');

  const [editVisualUrl, setEditVisualUrl] = useState<string>('');
  const [editThermalUrl, setEditThermalUrl] = useState<string>('');
  const [visualFile, setVisualFile] = useState<File | null>(null);
  const [thermalFile, setThermalFile] = useState<File | null>(null);
  const [visualPreview, setVisualPreview] = useState<string>('');
  const [thermalPreview, setThermalPreview] = useState<string>('');

  // Close enlarged image modal on ESC key
  useEffect(() => {
    if (!enlargedImage) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setEnlargedImage(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [enlargedImage]);

  const currentAssetArea = useMemo(() => {
    if (!selectedAsset) return 'N1';
    return getAssetArea(selectedAsset);
  }, [selectedAsset]);

  // System Constraint: 33 kV is Southern Area 2-3 (S2, S3) only
  useEffect(() => {
    if (selectedAsset) {
      const area = getAssetArea(selectedAsset);
      if (area !== 'S2' && area !== 'S3' && editVoltage === '33') {
        setEditVoltage('115');
      }
    }
  }, [selectedAsset, editVoltage]);

  // System Constraint: Submarine Cable is only in [C2], [S2], [S3]
  useEffect(() => {
    if (selectedAsset) {
      const area = getAssetArea(selectedAsset);
      if (!['C2', 'S2', 'S3'].includes(area) && editEqType === 'Submarine Cable') {
        setEditEqType('Underground Cable');
      }
    }
  }, [selectedAsset, editEqType]);

  // Sync editEqType when editVoltage changes during editing
  useEffect(() => {
    if (isEditing && editVoltage) {
      const availableTypes = getAvailableEquipmentTypes(editVoltage);
      if (!availableTypes.includes(editEqType)) {
        setEditEqType(availableTypes[0]);
      }
    }
  }, [editVoltage, isEditing]);

  // Sync editManufacturer when editEqType changes during editing (Legacy ZPMC001 assets only; ZMME020 uses SAP Brand Library)
  useEffect(() => {
    if (isEditing && editEqType && !isZmme020Method(editRegistrationMethod)) {
      const availableBrands = getManufacturersForEquipmentType(editEqType);
      if (!editManufacturer || !availableBrands.includes(editManufacturer)) {
        setEditManufacturer(availableBrands[0] || 'Others');
      }
    }
  }, [editEqType, isEditing, editRegistrationMethod]);

  // AI Guidance text
  const [aiRecommendation, setAiRecommendation] = useState<string>('');

  // --- Popup Modals State ---
  const [showNoEquipmentPopup, setShowNoEquipmentPopup] = useState<boolean>(false);
  const [showSaveChoiceModal, setShowSaveChoiceModal] = useState<boolean>(false);
  const [showDeleteConfirmModal, setShowDeleteConfirmModal] = useState<boolean>(false);
  const [deletingAsset, setDeletingAsset] = useState<boolean>(false);
  const [showDiagnosticEditModal, setShowDiagnosticEditModal] = useState<boolean>(false);
  const [diagnosticEditSection, setDiagnosticEditSection] = useState<'online_prpd' | 'offline_pd' | 'all'>('all');

  // Auto-restrict area for standard single-area users
  useEffect(() => {
    if (user.role !== 'Admin' && user.role !== 'Manager' && user.interestArea !== 'ALL' && user.interestArea !== 'All') {
      setFilterArea(user.interestArea);
    }
  }, [user]);

  // Load database rows on mount or spreadsheetId change
  const loadDatabase = async () => {
    if (onRefresh) {
      setLoading(true);
      setSyncStatus('Fetching real-time asset registry...');
      try {
        await onRefresh();
      } catch (err: any) {
        console.error(err);
      } finally {
        setLoading(false);
        setSyncStatus('');
      }
      return;
    }

    setLoading(true);
    setSyncStatus('Fetching real-time asset registry...');
    try {
      const activeToken = getEffectiveGoogleToken(googleToken);
      if (spreadsheetId) {
        const data = await fetchSheetsData(activeToken, spreadsheetId);
        
        // Calculate dynamic health metrics for each fetched asset
        const processed = data.map(asset => {
          const { score, status } = calculateHealth({
            equipmentId: asset.equipmentId,
            surfaceTemperature: asset.surfaceTemperature || 35,
            externalDischarge: asset.externalDischarge || 0,
            insulationResistance: asset.insulationResistance || 15.0,
            loadCurrent: asset.loadCurrent || 120,
            sheathCurrent: asset.sheathCurrent || 8,
            pdResult: asset.pdResult || 'None',
            tanDelta: asset.tanDelta || 'No record'
          });
          return {
            ...asset,
            healthScore: score,
            healthStatus: status
          };
        });

        setAllAssets(processed);
        setSyncStatus('');
      } else {
        // Fallback to local storage if offline
        const localData = localStorage.getItem('local_cable_assets');
        if (localData) {
          const parsed = JSON.parse(localData);
          const processed = parsed.map((asset: any) => {
            const { score, status } = calculateHealth({
              equipmentId: asset.equipmentId,
              surfaceTemperature: asset.surfaceTemperature || 35,
              externalDischarge: asset.externalDischarge || 0,
              insulationResistance: asset.insulationResistance || 15.0,
              loadCurrent: asset.loadCurrent || 120,
              sheathCurrent: asset.sheathCurrent || 8,
              pdResult: asset.pdResult || 'None',
              tanDelta: asset.tanDelta || 'No record'
            });
            return {
              ...asset,
              healthScore: score,
              healthStatus: status
            };
          });
          setAllAssets(processed);
        }
        setSyncStatus('');
      }
    } catch (err: any) {
      console.error(err);
      setSyncStatus(`Database load failed: ${err.message}`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (assets && assets.length > 0) {
      const processed = assets.map(asset => {
        const { score, status } = calculateHealth({
          equipmentId: asset.equipmentId,
          surfaceTemperature: asset.surfaceTemperature || 35,
          externalDischarge: asset.externalDischarge || 0,
          insulationResistance: asset.insulationResistance || 15.0,
          loadCurrent: asset.loadCurrent || 120,
          sheathCurrent: asset.sheathCurrent || 8,
          pdResult: asset.pdResult || 'None',
          tanDelta: asset.tanDelta || 'No record'
        });
        return {
          ...asset,
          healthScore: score,
          healthStatus: status
        };
      });
      setAllAssets(processed);
    } else {
      loadDatabase();
    }
  }, [assets, googleToken, spreadsheetId]);

  // Reset filterCity when filterArea changes
  useEffect(() => {
    setFilterCity('All');
  }, [filterArea]);

  // Auto-run initial lookup when assets finish loading or deep-link initialEquipmentId is provided
  useEffect(() => {
    if (initialEquipmentId && latestAssets.length > 0) {
      const match = latestAssets.find(a => 
        a.equipmentId?.toLowerCase() === initialEquipmentId.toLowerCase() ||
        a.peaNumber?.toLowerCase() === initialEquipmentId.toLowerCase() ||
        a.assetNumber?.toLowerCase() === initialEquipmentId.toLowerCase() ||
        a.adsNumber?.toLowerCase() === initialEquipmentId.toLowerCase()
      );
      if (match) {
        selectAsset(match);
      } else {
        setSearchType('Equipment ID');
        setSearchValue(initialEquipmentId);
        handleSearch();
      }
    } else if (!selectedAsset && latestAssets.length > 0) {
      handleSearch();
    }
  }, [latestAssets, initialEquipmentId]);

  // Get list of available cities based on area filter
  const availableCities = useMemo(() => {
    if (filterArea === 'All') {
      const allRawCities = Object.values(PEA_AREA_CITIES).flat();
      return Array.from(new Set(allRawCities));
    }
    return PEA_AREA_CITIES[filterArea] || [];
  }, [filterArea]);

  // Handle asset search submission
  const handleSearch = () => {
    let list = latestAssets;

    if (searchValue.trim()) {
      // 1. Direct Lookup Mode: Ignore dropdown filters (City, Voltage, EqType) to avoid conflicts when searching specific identifiers.
      // We only enforce the user interest area check for regular non-Admin/non-Manager single-area users.
      if (user.role !== 'Admin' && user.role !== 'Manager' && user.interestArea !== 'ALL' && user.interestArea !== 'All') {
        const userArea = user.interestArea;
        list = list.filter(a => getAssetArea(a) === userArea);
      }

      // 2. Filter list based on matching the precise search criteria
      const normalizedSearch = searchValue.trim().toLowerCase();
      let matchedList = list.filter(a => {
        if (searchType === 'PEA Number') {
          return a.peaNumber?.trim().toLowerCase().includes(normalizedSearch);
        }
        if (searchType === 'Equipment Number ADS' || (searchType as string) === 'Asset Number (AA)') {
          return a.assetNumber?.trim().toLowerCase().includes(normalizedSearch);
        }
        if (searchType === 'Account Asset Number (AA)' || (searchType as string) === 'ADS Number') {
          return a.adsNumber?.trim().toLowerCase().includes(normalizedSearch);
        }
        if (searchType === 'Equipment ID') {
          return a.equipmentId?.trim().toLowerCase().includes(normalizedSearch);
        }
        if (searchType === 'WBS') {
          return a.wbs?.trim().toLowerCase().includes(normalizedSearch);
        }
        return false;
      });

      // 3. Smart Fallback: If no exact matches were found for the chosen search type, search across all possible identifier fields.
      if (matchedList.length === 0) {
        matchedList = list.filter(a => {
          return (
            a.peaNumber?.trim().toLowerCase().includes(normalizedSearch) ||
            a.assetNumber?.trim().toLowerCase().includes(normalizedSearch) ||
            a.adsNumber?.trim().toLowerCase().includes(normalizedSearch) ||
            a.equipmentId?.trim().toLowerCase().includes(normalizedSearch) ||
            a.wbs?.trim().toLowerCase().includes(normalizedSearch)
          );
        });
      }

      list = matchedList;
    } else {
      // 3. General Browsing Mode: Apply all hierarchical structural and dropdown filters when search input is empty.
      if (user.role !== 'Admin' && user.role !== 'Manager' && user.interestArea !== 'ALL' && user.interestArea !== 'All') {
        const userArea = user.interestArea;
        list = list.filter(a => getAssetArea(a) === userArea);
      } else if (filterArea !== 'All' && filterArea !== 'ALL') {
        list = list.filter(a => getAssetArea(a) === filterArea);
      }

      if (filterCity !== 'All') {
        list = list.filter(a => a.city === filterCity);
      }
      if (filterVoltage !== 'All') {
        list = list.filter(a => a.voltageLevel === filterVoltage);
      }
      if (filterEqType !== 'All') {
        list = list.filter(a => a.equipmentType === filterEqType);
      }
      if (filterYear !== 'All') {
        list = list.filter(a => String(a.yearOfRegistration) === filterYear);
      }
    }

    // 4. Evaluate Search Results
    if (list.length === 0) {
      setShowNoEquipmentPopup(true);
      setSelectedAsset(null);
    } else {
      // Automatically select first matching equipment and populate forms
      selectAsset(list[0]);
    }
  };

  // Populate edit fields when an asset is selected
  const selectAsset = (asset: CableAsset) => {
    setSelectedAsset(asset);
    setIsEditing(false);
    setAiRecommendation(''); // clear stale advisor text

    // General
    setEditPeaNumber(asset.peaNumber || '');
    setEditAssetNumber(asset.assetNumber || '');
    setEditAdsNumber(asset.adsNumber || '');
    setEditVoltage(asset.voltageLevel || '115');
    setEditCity(asset.city || '');
    setEditEqType(asset.equipmentType || 'Underground Cable');
    setEditManufacturer(asset.manufacturer || '');
    setEditCountry(normalizeCountryToFullName(asset.country || ''));
    setEditLocationType(asset.locationType || 'Substation');
    setEditSubstation(asset.substationName || '');
    setEditLandmark(asset.landmark || '');
    setEditLat(asset.gps?.lat?.toString() || '');
    setEditLng(asset.gps?.lng?.toString() || '');
    setEditRegYear(asset.yearOfRegistration || new Date().getFullYear());

    // 15 New General Info columns
    setEditProductionMonth(asset.productionMonth || '');
    setEditInstallationDate(formatToDDMMYYYY(asset.installationDate || ''));
    setEditWbs(asset.wbs || '');
    setEditBusinessType(asset.businessType || '');
    setEditCostCenter(asset.costCenter || '');
    setEditGistag(asset.gistag || '');
    setEditClass(asset.class || '');
    setEditContractNumber(asset.contractNumber || '');
    setEditFeeder(asset.feeder || '');
    setEditSubstationId(asset.substationId || '');
    setEditOperateId(asset.operateId || '');
    setEditSerialNumber(asset.serialNumber || '');
    setEditModel(asset.model || '');
    setEditWorkOrder(asset.workOrder || '');
    setEditSize(asset.size || '');
    setEditAssetValue(asset.assetValue || '');
    setEditQrDocument(asset.qrDocument || '');
    setEditPhase(asset.phase || '');

    // ZMME020 Registration Method & SerData fields (Cols AJ–AR; legacy rows default to ZPMC001)
    setEditRegistrationMethod(normalizeRegistrationMethod(asset.registrationMethod));
    setEditMaterialCode(asset.materialCode || '');
    setEditBatch(asset.batch || '');
    setEditPoNumber(asset.poNumber || '');
    setEditPoItem(asset.poItem || '');
    setEditMaintenanceArea(asset.maintenanceArea || '');
    setEditWarrantyUpdateIndicator(asset.warrantyUpdateIndicator || '');
    setEditWarrantyStartDate(asset.warrantyStartDate || '');
    setEditWarrantyEndDate(asset.warrantyEndDate || '');
    setZmmeValidationError(null);

    // Engineering
    setEditLoadCurrent(asset.loadCurrent?.toString() || '');
    setEditSheathCurrent(asset.sheathCurrent?.toString() || '');
    setEditTemp(asset.surfaceTemperature?.toString() || '');
    setEditDischarge(asset.externalDischarge?.toString() || '');
    setEditPdResult(asset.pdResult || 'None');
    setEditOnlinePdAmplitude(asset.onlinePdAmplitude?.toString() || '');
    setEditInsulation(asset.insulationResistance?.toString() || '');
    setEditTanDelta(asset.tanDelta || 'No Action Required');

    // Visuals
    setEditVisualUrl(asset.visualPictureUrl || '');
    setEditThermalUrl(asset.thermalImageUrl || '');
    setVisualFile(null);
    setThermalFile(null);
    setVisualPreview('');
    setThermalPreview('');
  };

  // Image change handlers inside edit panel
  const handleEditImageChange = async (e: ChangeEvent<HTMLInputElement>, type: 'visual' | 'thermal') => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const processed = await processUploadedImageFile(file);
      if (type === 'visual') {
        setVisualFile(processed.file);
        setVisualPreview(processed.previewUrl);
      } else {
        setThermalFile(processed.file);
        setThermalPreview(processed.previewUrl);
      }
    } catch {
      if (type === 'visual') {
        setVisualFile(file);
      } else {
        setThermalFile(file);
      }
    }
  };

  // Trigger custom AI Integrity analysis
  const handleGetAIAdvisory = async () => {
    if (!selectedAsset) return;

    setLoadingAI(true);
    setAiRecommendation('');
    
    // Construct mock model using current states
    const { score: activeScore, status: activeStatus } = calculateHealth({
      equipmentId: selectedAsset.equipmentId,
      surfaceTemperature: parseFloat(editTemp) || 35,
      externalDischarge: parseFloat(editDischarge) || 0,
      insulationResistance: parseFloat(editInsulation) || 15.0,
      loadCurrent: parseFloat(editLoadCurrent) || 120,
      sheathCurrent: parseFloat(editSheathCurrent) || 8,
      pdResult: editPdResult,
      tanDelta: editTanDelta
    });

    const checkAsset = {
      equipmentId: selectedAsset.equipmentId,
      equipmentType: editEqType,
      voltageLevel: editVoltage,
      city: editCity,
      substationName: editSubstation,
      healthScore: activeScore,
      healthStatus: activeStatus,
      surfaceTemperature: parseFloat(editTemp) || 35,
      externalDischarge: parseFloat(editDischarge) || 0,
      insulationResistance: parseFloat(editInsulation) || 15.0,
      loadCurrent: parseFloat(editLoadCurrent) || 120,
      sheathCurrent: parseFloat(editSheathCurrent) || 8
    };

    try {
      const res = await fetch('/api/ai-recommendation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ asset: checkAsset })
      });
      if (res.ok) {
        const body = await res.json();
        setAiRecommendation(body.recommendation || '');
      } else {
        throw new Error('Server returned error status');
      }
    } catch (err) {
      // Dynamic fallback recommendation
      const fallbackAdvisory = `
# PEA Diagnostic Advisory Report - ${checkAsset.equipmentId} (Offline Fallback)
  
## 1. Dynamic Health Overview
- **Equipment ID**: \`${checkAsset.equipmentId}\`
- **Equipment Type**: **${checkAsset.equipmentType}** (Voltage: **${checkAsset.voltageLevel} kV**)
- **Location**: **${checkAsset.substationName || 'N/A'}**, ${checkAsset.city}
- **Calculated Health Score**: **${checkAsset.healthScore}/100**
- **Status Classification**: **${checkAsset.healthStatus}**

## 2. Engineering Parameters Diagnostic
- **Operating Temp**: **${checkAsset.surfaceTemperature}°C** (Limit: 70°C)
- **PD Activity**: **${checkAsset.externalDischarge} pC** (Limit: 100 pC)
- **Insulation Value**: **${checkAsset.insulationResistance} GΩ** (Limit: >1.0 GΩ)
- **Current Ratio**: **${checkAsset.loadCurrent ? ((checkAsset.sheathCurrent / checkAsset.loadCurrent) * 100).toFixed(1) : '0.0'}%** (Limit: <30%)

## 3. Recommended Field Engineering Directives
1. **Regular Inspection Patrol**: Verify contact interfaces and grease levels.
2. **Contact Tension Mapping**: Scan high current contact splices with infrared handheld sweepers.
3. **Moisture Ingress Safeguard**: Audit seal rings and silicone joints on the cable jackets.
`;
      setAiRecommendation(fallbackAdvisory);
    } finally {
      setLoadingAI(false);
    }
  };

  // Helper to resolve the correct spreadsheetId and folderId based on an asset's area
  const resolveAssetSpreadsheet = async (asset: CableAsset): Promise<{ spreadsheetId: string | null; folderId: string | null }> => {
    let targetSpreadsheetId: string | null = asset.spreadsheetId || null;
    let targetFolderId: string | null = null;
    const activeToken = getEffectiveGoogleToken(googleToken);

    let assetArea = getAssetArea(asset);
    if (!assetArea || !PEA_AREAS.includes(assetArea as any)) {
      assetArea = 'N1'; // Default fallback
    }

    try {
      // 1. Fetch sector-specific spreadsheet & folder from Firestore / Central Admin Config first
      const sectorData = await getSectorSpreadsheet(assetArea);
      if (sectorData) {
        if (!targetSpreadsheetId && sectorData.spreadsheetId) {
          targetSpreadsheetId = sectorData.spreadsheetId;
        }
        if (sectorData.folderId) {
          targetFolderId = sectorData.folderId;
        }
      }
    } catch (err: any) {
      console.error(`Failed to resolve spreadsheet for area ${assetArea}:`, err);
    }

    if (!targetSpreadsheetId || !targetFolderId) {
      try {
        const map = await getMasterSpreadsheetsMap(activeToken, false);
        if (!targetSpreadsheetId && map.spreadsheets && map.spreadsheets[assetArea]) {
          targetSpreadsheetId = map.spreadsheets[assetArea];
        }
        if (!targetFolderId && map.folders && map.folders[assetArea]) {
          targetFolderId = map.folders[assetArea];
        }
      } catch (e) {
        console.warn("Could not retrieve master spreadsheets/folders map:", e);
      }
    }

    if (!targetSpreadsheetId) {
      targetSpreadsheetId = spreadsheetId || null;
    }
    if (!targetFolderId) {
      targetFolderId = folderId || null;
    }

    return { spreadsheetId: targetSpreadsheetId, folderId: targetFolderId };
  };

  // Execution: Save by Overwriting Existing Rows in Google Sheets
  const handleSaveOverwrite = async () => {
    if (!selectedAsset) return;
    setSaving(true);
    setShowSaveChoiceModal(false);
    setSyncStatus('Resolving database connection for the asset\'s area...');
    setProgressModal({
      isOpen: true,
      title: 'Overwriting Asset Record',
      stepMessage: 'Resolving regional Google Sheet and Drive folder connections...',
      percent: 10,
      isError: false,
      isComplete: false
    });

    const parseNumericInput = (raw: string, fallback: number): number => {
      const cleaned = String(raw ?? '').trim();
      if (!cleaned) return fallback;
      const parsed = parseFloat(cleaned);
      return isNaN(parsed) ? fallback : parsed;
    };

    try {
      const activeToken = getEffectiveGoogleToken(googleToken);
      const { spreadsheetId: targetSpreadsheetId, folderId: targetFolderId } = await resolveAssetSpreadsheet(selectedAsset);

      if (!targetSpreadsheetId) {
        throw new Error(`Could not resolve target Google Spreadsheet ID for asset ${selectedAsset.equipmentId}. Please verify Admin Google Sheet configuration.`);
      }

      const timestamp = getBangkokTimestamp();
      let finalVisualUrl = editVisualUrl;
      let finalThermalUrl = editThermalUrl;

      const uploadHierarchy = {
        area: getAssetArea(selectedAsset) || deriveAssetArea(selectedAsset),
        city: editCity || selectedAsset.city || 'Unassigned',
        equipmentId: selectedAsset.equipmentId
      };

      // 1. Photo uploads to Google Drive (Area -> City -> Equipment ID) or server fallback
      if (visualFile) {
        setSyncStatus('Uploading new general photos (Area → City → Asset folder)...');
        setProgressModal(prev => ({ ...prev, percent: 25, stepMessage: 'Uploading visual inspection photo...' }));
        try {
          finalVisualUrl = await uploadImageToDrive(activeToken, targetFolderId || '', visualFile, uploadHierarchy);
        } catch (uploadErr: any) {
          if (uploadErr?.status === 403) throw uploadErr;
          console.warn("Visual photo upload fallback:", uploadErr);
          finalVisualUrl = visualPreview || editVisualUrl;
        }
      } else if (visualPreview) {
        finalVisualUrl = visualPreview;
      }

      if (thermalFile) {
        setSyncStatus('Uploading new thermographic snaps (Area → City → Asset folder)...');
        setProgressModal(prev => ({ ...prev, percent: 35, stepMessage: 'Uploading thermal thermogram scan...' }));
        try {
          finalThermalUrl = await uploadImageToDrive(activeToken, targetFolderId || '', thermalFile, uploadHierarchy);
        } catch (uploadErr: any) {
          if (uploadErr?.status === 403) throw uploadErr;
          console.warn("Thermal photo upload fallback:", uploadErr);
          finalThermalUrl = thermalPreview || editThermalUrl;
        }
      } else if (thermalPreview) {
        finalThermalUrl = thermalPreview;
      }

      const finalPeaNumber = (editPeaNumber || '').trim();
      const finalAssetNumber = (editAssetNumber || '').trim();
      const finalAdsNumber = (editAdsNumber || '').trim();
      const updatedEquipmentId = selectedAsset.equipmentId;

      const parsedLoadCurrent = parseNumericInput(editLoadCurrent, 120);
      const parsedSheathCurrent = parseNumericInput(editSheathCurrent, 8);
      const parsedTemp = parseNumericInput(editTemp, 35);
      const parsedDischarge = parseNumericInput(editDischarge, 5);
      const parsedOnlinePdAmp = parseNumericInput(editOnlinePdAmplitude, 0);
      const parsedInsulation = parseNumericInput(editInsulation, 15.0);
      const parsedLat = parseNumericInput(editLat, 13.7563);
      const parsedLng = parseNumericInput(editLng, 100.5018);

      // Construct complete updated asset object
      const updatedAsset: CableAsset = {
        ...selectedAsset,
        spreadsheetId: targetSpreadsheetId,
        timestamp,
        operatorName: user.name,
        voltageLevel: editVoltage,
        city: editCity,
        equipmentType: editEqType,
        manufacturer: editManufacturer || 'Prysmian Group',
        country: normalizeCountryToFullName(editCountry || 'Thailand'),
        locationType: editLocationType,
        substationName: editSubstation || 'Main Station',
        landmark: editLandmark || 'No landmarks',
        gps: { lat: parsedLat, lng: parsedLng },
        yearOfRegistration: editRegYear,
        peaNumber: finalPeaNumber,
        assetNumber: finalAssetNumber,
        adsNumber: finalAdsNumber,
        productionMonth: editProductionMonth,
        installationDate: editInstallationDate,
        wbs: editWbs,
        businessType: editBusinessType,
        costCenter: editCostCenter,
        gistag: editGistag,
        class: editClass,
        contractNumber: editContractNumber,
        feeder: editFeeder,
        substationId: editSubstationId,
        operateId: editOperateId,
        serialNumber: editSerialNumber,
        model: editModel,
        workOrder: editWorkOrder,
        size: editSize,
        assetValue: editAssetValue,
        loadCurrent: parsedLoadCurrent,
        sheathCurrent: parsedSheathCurrent,
        surfaceTemperature: parsedTemp,
        externalDischarge: parsedDischarge,
        pdResult: editPdResult,
        onlinePdAmplitude: parsedOnlinePdAmp,
        insulationResistance: parsedInsulation,
        tanDelta: editTanDelta,
        visualPictureUrl: finalVisualUrl || visualPreview,
        thermalImageUrl: finalThermalUrl || thermalPreview,
        qrDocument: (editQrDocument || '').trim(),
        phase: (editPhase || '').trim(),
        registrationMethod: normalizeRegistrationMethod(editRegistrationMethod),
        materialCode: (editMaterialCode || '').trim(),
        batch: (editBatch || '').trim(),
        poNumber: (editPoNumber || '').trim(),
        poItem: (editPoItem || '').trim(),
        maintenanceArea: (editMaintenanceArea || '').trim(),
        warrantyUpdateIndicator: (editWarrantyUpdateIndicator || '').trim(),
        warrantyStartDate: isZmme020Method(editRegistrationMethod)
          ? resolveZmme020WarrantyDates(editInstallationDate, editWarrantyStartDate, editWarrantyEndDate).warrantyStartDate
          : (editWarrantyStartDate || '').trim(),
        warrantyEndDate: isZmme020Method(editRegistrationMethod)
          ? resolveZmme020WarrantyDates(editInstallationDate, editWarrantyStartDate, editWarrantyEndDate).warrantyEndDate
          : (editWarrantyEndDate || '').trim()
      };

      // Compute dynamic health metrics
      const { score, status } = calculateHealth({
        equipmentId: updatedAsset.equipmentId,
        surfaceTemperature: updatedAsset.surfaceTemperature ?? 35,
        externalDischarge: updatedAsset.externalDischarge ?? 0,
        insulationResistance: updatedAsset.insulationResistance ?? 15.0,
        loadCurrent: updatedAsset.loadCurrent ?? 120,
        sheathCurrent: updatedAsset.sheathCurrent ?? 8,
        pdResult: updatedAsset.pdResult || 'None',
        tanDelta: updatedAsset.tanDelta || 'No record'
      });
      updatedAsset.healthScore = score;
      updatedAsset.healthStatus = status;

      // 2. Locate exact rows by Equipment ID + timestamp/record number in live Google Sheets
      setSyncStatus('Locating asset coordinates in Google Sheets...');
      setProgressModal(prev => ({ ...prev, percent: 50, stepMessage: 'Locating target rows in Google Sheets...' }));
      const resolved = await fetchSheetsRowIndices(
        activeToken,
        targetSpreadsheetId,
        selectedAsset.equipmentId,
        selectedAsset.number,
        selectedAsset.timestamp
      );

      if (!resolved.fetchSucceeded) {
        throw new Error(`Unable to read Google Sheet "${targetSpreadsheetId}" to locate row indices for ${selectedAsset.equipmentId}. Please check Google Sheets authorization.`);
      }

      setSyncStatus('Updating Google Sheets database records...');
      setProgressModal(prev => ({ ...prev, percent: 65, stepMessage: `Writing General Information (${resolved.genTitle})...` }));

      const genPayload: Record<string, any> = {
        number: resolved.genRowNumber ?? selectedAsset.number ?? 1,
        timestamp,
        operatorName: user.name,
        voltageLevel: editVoltage,
        city: editCity,
        equipmentType: editEqType,
        manufacturer: editManufacturer || 'Prysmian Group',
        country: normalizeCountryToFullName(editCountry || 'Thailand'),
        locationType: editLocationType,
        substationName: editSubstation || 'Main Station',
        landmark: editLandmark || 'No landmarks',
        gps: `${parsedLat}, ${parsedLng}`,
        yearOfRegistration: editRegYear,
        peaNumber: finalPeaNumber,
        assetNumber: finalAssetNumber,
        adsNumber: finalAdsNumber,
        productionMonth: editProductionMonth || 'N/A',
        installationDate: editInstallationDate || 'N/A',
        wbs: editWbs || 'N/A',
        businessType: editBusinessType || 'N/A',
        costCenter: editCostCenter || 'N/A',
        gistag: editGistag || 'N/A',
        class: editClass || 'N/A',
        contractNumber: editContractNumber || 'N/A',
        feeder: editFeeder || 'N/A',
        substationId: editSubstationId || 'N/A',
        operateId: editOperateId || 'N/A',
        serialNumber: editSerialNumber || 'N/A',
        model: editModel || 'N/A',
        workOrder: editWorkOrder || 'N/A',
        size: editSize || 'N/A',
        assetValue: editAssetValue || 'N/A',
        equipmentId: updatedEquipmentId,
        qrDocument: (editQrDocument || '').trim(),
        phase: (editPhase || '').trim(),
        registrationMethod: normalizeRegistrationMethod(editRegistrationMethod),
        materialCode: (editMaterialCode || '').trim(),
        batch: (editBatch || '').trim(),
        poNumber: (editPoNumber || '').trim(),
        poItem: (editPoItem || '').trim(),
        maintenanceArea: (editMaintenanceArea || '').trim(),
        warrantyUpdateIndicator: (editWarrantyUpdateIndicator || '').trim(),
        warrantyStartDate: updatedAsset.warrantyStartDate || '',
        warrantyEndDate: updatedAsset.warrantyEndDate || ''
      };

      const engPayload: Record<string, any> = {
        number: resolved.engRowNumber ?? resolved.genRowNumber ?? selectedAsset.number ?? 1,
        timestamp,
        operatorName: user.name,
        equipmentId: updatedEquipmentId,
        loadCurrent: parsedLoadCurrent,
        sheathCurrent: parsedSheathCurrent,
        surfaceTemperature: parsedTemp,
        externalDischarge: parsedDischarge,
        pdResult: editPdResult,
        onlinePdAmplitude: parsedOnlinePdAmp,
        insulationResistance: parsedInsulation,
        tanDelta: editTanDelta
      };

      const visPayload: Record<string, any> = {
        number: resolved.visRowNumber ?? resolved.genRowNumber ?? selectedAsset.number ?? 1,
        timestamp,
        operatorName: user.name,
        equipmentId: updatedEquipmentId,
        visualPictureUrl: finalVisualUrl || '',
        thermalImageUrl: finalThermalUrl || ''
      };

      if (resolved.genRowIndex !== -1) {
        await updateSheetRow(
          activeToken,
          targetSpreadsheetId,
          resolved.genTitle,
          resolved.genRowIndex,
          genPayload,
          'A:AR',
          resolved.genHeaders,
          resolved.genExistingRow
        );
      } else {
        await appendGeneralRow(activeToken, targetSpreadsheetId, genPayload, { skipTab4Sync: resolved.pdRowIndex !== -1 });
      }

      setProgressModal(prev => ({ ...prev, percent: 78, stepMessage: `Writing Engineering Information (${resolved.engTitle})...` }));
      if (resolved.engRowIndex !== -1) {
        await updateSheetRow(
          activeToken,
          targetSpreadsheetId,
          resolved.engTitle,
          resolved.engRowIndex,
          engPayload,
          'A:L',
          resolved.engHeaders,
          resolved.engExistingRow
        );
      } else {
        await appendEngineeringRow(activeToken, targetSpreadsheetId, engPayload);
      }

      setProgressModal(prev => ({ ...prev, percent: 88, stepMessage: `Writing Visual & Thermal Images (${resolved.visTitle})...` }));
      if (resolved.visRowIndex !== -1) {
        await updateSheetRow(
          activeToken,
          targetSpreadsheetId,
          resolved.visTitle,
          resolved.visRowIndex,
          visPayload,
          'A:F',
          resolved.visHeaders,
          resolved.visExistingRow
        );
      } else {
        await appendVisualRow(activeToken, targetSpreadsheetId, visPayload);
      }

      // Set update metadata
      updatedAsset.latestUpdatedAt = timestamp;
      updatedAsset.latestUpdatedBy = user.name;
      updatedAsset.lastEditSource = 'asset_record';
      updatedAsset.isEdited = true;

      // Log activity to audit logger
      try {
        await logAssetActivity({
          type: 'edit',
          source: 'asset_record',
          equipmentId: updatedAsset.equipmentId,
          equipmentType: updatedAsset.equipmentType || 'Underground Cable',
          voltageLevel: updatedAsset.voltageLevel ? `${updatedAsset.voltageLevel} kV` : '115 kV',
          area: deriveAssetArea(updatedAsset),
          operatorName: user.name || 'PEA Operator',
          userEmail: user.email,
          timestamp: timestamp,
          details: `Edited asset detail in Asset Record panel by ${user.name}`,
          changedFields: ['General Info', 'Engineering Specs', 'Visual/Thermal Images'],
          gps: updatedAsset.gps,
          substationName: updatedAsset.substationName,
          landmark: updatedAsset.landmark,
          city: updatedAsset.city
        });

        await sendAdminNotification({
          type: 'edit',
          title: 'Asset Record Edited',
          message: `User ${user.name} edited the existing asset ${updatedAsset.equipmentId} (${deriveAssetArea(updatedAsset)}).`,
          equipmentId: updatedAsset.equipmentId,
          operatorName: user.name,
          userEmail: user.email,
          timestamp: timestamp,
          details: `Edited general information, engineering specs, or visual/thermal images.`,
          area: deriveAssetArea(updatedAsset)
        });
      } catch (logErr) {
        console.warn("Audit activity log recording note:", logErr);
      }

      // Update local React state, Firestore central cache, and local storage backups
      setProgressModal(prev => ({ ...prev, percent: 95, stepMessage: 'Syncing updated record to local and central cache...' }));
      const currentList = allAssets && allAssets.length > 0 ? allAssets : latestAssets;
      const eqCount = currentList.filter(a => a.equipmentId === updatedAsset.equipmentId).length;
      const updatedAllAssets = currentList.map(a => {
        if (a.equipmentId !== updatedAsset.equipmentId) return a;
        const matchesSpecificRevision =
          (a.number === selectedAsset.number && a.timestamp === selectedAsset.timestamp) ||
          eqCount <= 1;
        return matchesSpecificRevision ? updatedAsset : a;
      });

      setAllAssets(updatedAllAssets);
      setSelectedAsset(updatedAsset);

      try {
        await saveCentralAssetsCache(updatedAllAssets, true);
      } catch (cacheErr) {
        console.warn("Firestore central cache update note:", cacheErr);
      }

      safeSetLocalStorage('pea_central_assets_backup', JSON.stringify(updatedAllAssets));
      safeSetLocalStorage('registered_assets', JSON.stringify(updatedAllAssets));
      safeSetLocalStorage('local_cable_assets', JSON.stringify(updatedAllAssets));

      if (onRefresh) {
        onRefresh();
      }

      setSyncStatus('Changes saved to Google Sheets successfully!');
      setProgressModal({
        isOpen: true,
        title: 'Asset Changes Saved',
        stepMessage: `Overwrote latest record for ${selectedAsset.equipmentId} in Google Sheets! (100%)`,
        percent: 100,
        isError: false,
        isComplete: true
      });
      setTimeout(() => {
        setSyncStatus('');
        setIsEditing(false);
      }, 1000);

    } catch (err: any) {
      console.error('[Overwrite Asset Error]:', err);
      setSyncStatus('');
      setProgressModal({
        isOpen: true,
        title: 'Overwrite Sync Error',
        stepMessage: 'Failed to save asset edits to Google Sheets.',
        percent: 0,
        isError: true,
        errorMessage: err?.message || 'Could not sync updates to Google Sheets.',
        isComplete: false
      });
    } finally {
      setSaving(false);
    }
  };

  // Execution: Save as New Record with Same Equipment ID
  const handleSaveAsNewRecord = async () => {
    if (!selectedAsset) return;
    setSaving(true);
    setShowSaveChoiceModal(false);
    setSyncStatus('Resolving database connection for the asset\'s area...');
    setProgressModal({
      isOpen: true,
      title: 'Saving New Audit Record',
      stepMessage: 'Resolving database connection for asset area...',
      percent: 15,
      isError: false,
      isComplete: false
    });

    try {
      const activeToken = getEffectiveGoogleToken(googleToken);
      // Resolve correct spreadsheet and folder based on asset's area
      const { spreadsheetId: targetSpreadsheetId, folderId: targetFolderId } = await resolveAssetSpreadsheet(selectedAsset);

      const timestamp = getBangkokTimestamp();

      // Calculate next sequential running number
      let rowNum = 1;
      if (targetSpreadsheetId) {
        try {
          setSyncStatus('Retrieving latest records to calculate running number...');
          setProgressModal(prev => ({ ...prev, percent: 30, stepMessage: 'Calculating sequential running index...' }));
          const currentAssets = await fetchSheetsData(activeToken, targetSpreadsheetId);
          if (currentAssets && currentAssets.length > 0) {
            const validNumbers = currentAssets.map(a => Number(a.number) || 0).filter(n => n > 0 && n < 100000);
            rowNum = validNumbers.length > 0 ? Math.max(...validNumbers) + 1 : currentAssets.length + 1;
          }
        } catch (err) {
          console.error("Failed to fetch target spreadsheet data for row number, using fallback:", err);
          if (allAssets && allAssets.length > 0) {
            const validNumbers = allAssets.map(a => Number(a.number) || 0).filter(n => n > 0 && n < 100000);
            rowNum = validNumbers.length > 0 ? Math.max(...validNumbers) + 1 : allAssets.length + 1;
          } else {
            rowNum = 1;
          }
        }
      } else {
        if (allAssets && allAssets.length > 0) {
          const validNumbers = allAssets.map(a => Number(a.number) || 0).filter(n => n > 0 && n < 100000);
          rowNum = validNumbers.length > 0 ? Math.max(...validNumbers) + 1 : allAssets.length + 1;
        } else {
          rowNum = 1;
        }
      }
      
      let finalVisualUrl = editVisualUrl;
      let finalThermalUrl = editThermalUrl;
      const submissionFolder = formatSubmissionFolderName(selectedAsset.equipmentId, timestamp);
      const uploadHierarchy = {
        area: getAssetArea(selectedAsset) || deriveAssetArea(selectedAsset),
        city: editCity || selectedAsset.city || 'Unassigned',
        equipmentId: selectedAsset.equipmentId,
        submissionFolder
      };

      // 1. Photo uploads to Google Drive (Area -> City -> Equipment ID -> Timestamped Revision Folder) or server fallback
      if (visualFile) {
        setSyncStatus(`Uploading new general photos (${uploadHierarchy.equipmentId}/${submissionFolder})...`);
        setProgressModal(prev => ({ ...prev, percent: 45, stepMessage: `Uploading visual photos to ${submissionFolder}...` }));
        try {
          finalVisualUrl = await uploadImageToDrive(activeToken, targetFolderId || '', visualFile, uploadHierarchy);
        } catch (uploadErr: any) {
          if (uploadErr?.status === 403) throw uploadErr;
          console.warn("Visual photo upload fallback:", uploadErr);
          finalVisualUrl = visualPreview || editVisualUrl;
        }
      } else if (visualPreview) {
        finalVisualUrl = visualPreview;
      }

      if (thermalFile) {
        setSyncStatus(`Uploading new thermographic snaps (${uploadHierarchy.equipmentId}/${submissionFolder})...`);
        setProgressModal(prev => ({ ...prev, percent: 55, stepMessage: `Uploading thermographic images to ${submissionFolder}...` }));
        try {
          finalThermalUrl = await uploadImageToDrive(activeToken, targetFolderId || '', thermalFile, uploadHierarchy);
        } catch (uploadErr: any) {
          if (uploadErr?.status === 403) throw uploadErr;
          console.warn("Thermal photo upload fallback:", uploadErr);
          finalThermalUrl = thermalPreview || editThermalUrl;
        }
      } else if (thermalPreview) {
        finalThermalUrl = thermalPreview;
      }

      const finalPeaNumber = (editPeaNumber || '').trim();
      const finalAssetNumber = (editAssetNumber || '').trim();
      const finalAdsNumber = (editAdsNumber || '').trim();

      // Preserve original equipmentId when logging a new maintenance record for an existing asset
      const updatedEquipmentId = selectedAsset.equipmentId;

      const resolvedNewMethod = normalizeRegistrationMethod(editRegistrationMethod);
      const resolvedNewWarranty = isZmme020Method(resolvedNewMethod)
        ? resolveZmme020WarrantyDates(editInstallationDate, editWarrantyStartDate, editWarrantyEndDate)
        : { warrantyStartDate: (editWarrantyStartDate || '').trim(), warrantyEndDate: (editWarrantyEndDate || '').trim() };

      // 2. Write as Appended Rows (44 Columns A–AR)
      const generalRow = [
        rowNum, timestamp, user.name, editVoltage, editCity, editEqType,
        editManufacturer || 'Prysmian Group', normalizeCountryToFullName(editCountry || 'Thailand'), editLocationType,
        editSubstation || 'Main Station', editLandmark || 'No landmarks',
        `${editLat || '13.7563'}, ${editLng || '100.5018'}`, editRegYear,
        finalPeaNumber, finalAssetNumber, finalAdsNumber,
        editProductionMonth || 'N/A', editInstallationDate || 'N/A', editWbs || 'N/A', editBusinessType || 'N/A',
        editCostCenter || 'N/A', editGistag || 'N/A', editClass || 'N/A', editContractNumber || 'N/A',
        editFeeder || 'N/A', editSubstationId || 'N/A', editOperateId || 'N/A', editSerialNumber || 'N/A',
        editModel || 'N/A', editWorkOrder || 'N/A', editSize || 'N/A', editAssetValue || 'N/A',
        updatedEquipmentId, (editQrDocument || '').trim(), (editPhase || '').trim(),
        resolvedNewMethod,
        (editMaterialCode || '').trim(),
        (editBatch || '').trim(),
        (editPoNumber || '').trim(),
        (editPoItem || '').trim(),
        (editMaintenanceArea || '').trim(),
        (editWarrantyUpdateIndicator || '').trim(),
        resolvedNewWarranty.warrantyStartDate,
        resolvedNewWarranty.warrantyEndDate
      ];

      const engineeringRow = [
        rowNum, timestamp, user.name, updatedEquipmentId,
        parseFloat(editLoadCurrent) || 120, parseFloat(editSheathCurrent) || 8,
        parseFloat(editTemp) || 35, parseFloat(editDischarge) || 5, editPdResult,
        parseFloat(editOnlinePdAmplitude) || 0,
        parseFloat(editInsulation) || 15.0, editTanDelta
      ];

      const visualRow = [
        rowNum, timestamp, user.name, updatedEquipmentId,
        finalVisualUrl, finalThermalUrl
      ];

      const combinedAsset: CableAsset = {
        ...selectedAsset,
        number: rowNum,
        timestamp,
        latestUpdatedAt: timestamp,
        latestUpdatedBy: user.name,
        operatorName: user.name,
        voltageLevel: editVoltage,
        city: editCity,
        equipmentType: editEqType,
        manufacturer: editManufacturer || 'Prysmian Group',
        country: normalizeCountryToFullName(editCountry || 'Thailand'),
        locationType: editLocationType,
        substationName: editSubstation || 'Main Station',
        landmark: editLandmark || 'No landmarks',
        gps: { lat: parseFloat(editLat) || 13.7563, lng: parseFloat(editLng) || 100.5018 },
        yearOfRegistration: editRegYear,
        peaNumber: finalPeaNumber,
        assetNumber: finalAssetNumber,
        adsNumber: finalAdsNumber,
        productionMonth: editProductionMonth,
        installationDate: editInstallationDate,
        wbs: editWbs,
        businessType: editBusinessType,
        costCenter: editCostCenter,
        gistag: editGistag,
        class: editClass,
        contractNumber: editContractNumber,
        feeder: editFeeder,
        substationId: editSubstationId,
        operateId: editOperateId,
        serialNumber: editSerialNumber,
        model: editModel,
        workOrder: editWorkOrder,
        size: editSize,
        assetValue: editAssetValue,
        equipmentId: selectedAsset.equipmentId,
        loadCurrent: parseFloat(editLoadCurrent) || 120,
        sheathCurrent: parseFloat(editSheathCurrent) || 8,
        surfaceTemperature: parseFloat(editTemp) || 35,
        externalDischarge: parseFloat(editDischarge) || 5,
        pdResult: editPdResult,
        onlinePdAmplitude: parseFloat(editOnlinePdAmplitude) || 0,
        insulationResistance: parseFloat(editInsulation) || 15.0,
        tanDelta: editTanDelta,
        visualPictureUrl: finalVisualUrl || visualPreview,
        thermalImageUrl: finalThermalUrl || thermalPreview,
        qrDocument: (editQrDocument || '').trim(),
        phase: (editPhase || '').trim(),
        registrationMethod: resolvedNewMethod,
        materialCode: (editMaterialCode || '').trim(),
        batch: (editBatch || '').trim(),
        poNumber: (editPoNumber || '').trim(),
        poItem: (editPoItem || '').trim(),
        maintenanceArea: (editMaintenanceArea || '').trim(),
        warrantyUpdateIndicator: (editWarrantyUpdateIndicator || '').trim(),
        warrantyStartDate: resolvedNewWarranty.warrantyStartDate,
        warrantyEndDate: resolvedNewWarranty.warrantyEndDate
      };

      const { score, status } = calculateHealth({
        equipmentId: combinedAsset.equipmentId,
        surfaceTemperature: combinedAsset.surfaceTemperature || 35,
        externalDischarge: combinedAsset.externalDischarge || 0,
        insulationResistance: combinedAsset.insulationResistance || 15.0,
        loadCurrent: combinedAsset.loadCurrent || 120,
        sheathCurrent: combinedAsset.sheathCurrent || 8,
        pdResult: combinedAsset.pdResult || 'None',
        tanDelta: combinedAsset.tanDelta || 'No record'
      });
      combinedAsset.healthScore = score;
      combinedAsset.healthStatus = status;

      const pdDiagRecord: PDDiagnosticInformation = {
        ...(selectedAsset.pdDiagnostics || {}),
        number: rowNum,
        timestamp,
        operatorName: user.name || 'Operator',
        equipmentId: updatedEquipmentId,
        peaNumber: finalPeaNumber,
        voltageLevel: editVoltage,
        city: editCity,
        equipmentType: editEqType,
        locationType: editLocationType,
        substation: editSubstation || 'Main Station'
      };
      if (selectedAsset.pdDiagnostics) {
        combinedAsset.pdDiagnostics = pdDiagRecord;
      }

      if (targetSpreadsheetId) {
        setSyncStatus('Adding new log entry rows to Google Sheets...');
        setProgressModal(prev => ({ ...prev, percent: 65, stepMessage: 'Writing General Information row to Google Sheets...' }));
        await appendGeneralRow(activeToken, targetSpreadsheetId, generalRow, { skipTab4Sync: true });

        setProgressModal(prev => ({ ...prev, percent: 80, stepMessage: 'Writing Engineering Parameters row to Google Sheets...' }));
        await appendEngineeringRow(activeToken, targetSpreadsheetId, engineeringRow);

        setProgressModal(prev => ({ ...prev, percent: 90, stepMessage: 'Writing Visual & Thermal image references...' }));
        await appendVisualRow(activeToken, targetSpreadsheetId, visualRow);

        setProgressModal(prev => ({ ...prev, percent: 94, stepMessage: 'Writing PD & Diagnostic Data row to Google Sheets...' }));
        await upsertPdDiagnosticRow(activeToken, targetSpreadsheetId, pdDiagRecord);
      }

      // ALWAYS update local React state, Firestore central cache, and local storage backups
      const currentList = allAssets && allAssets.length > 0 ? allAssets : latestAssets;
      const updatedAllAssets = [...currentList, combinedAsset];

      setAllAssets(updatedAllAssets);
      setSelectedAsset(combinedAsset);

      try {
        await saveCentralAssetsCache(updatedAllAssets, true);
      } catch (cacheErr) {
        console.warn("Firestore central cache update note:", cacheErr);
      }

      safeSetLocalStorage('pea_central_assets_backup', JSON.stringify(updatedAllAssets));
      safeSetLocalStorage('registered_assets', JSON.stringify(updatedAllAssets));
      safeSetLocalStorage('local_cable_assets', JSON.stringify(updatedAllAssets));

      if (onRefresh) {
        onRefresh();
      }

      setSyncStatus('New inspection entry successfully logged!');
      setProgressModal({
        isOpen: true,
        title: 'Record Saved Successfully',
        stepMessage: `New inspection audit entry logged for ${selectedAsset.equipmentId}! (100%)`,
        percent: 100,
        isError: false,
        isComplete: true
      });

      setTimeout(() => {
        setSyncStatus('');
        setIsEditing(false);
      }, 1000);

    } catch (err: any) {
      setProgressModal({
        isOpen: true,
        title: 'Save Error',
        stepMessage: 'Failed to log new audit entry.',
        percent: 0,
        isError: true,
        errorMessage: err.message || 'Could not sync new entry.',
        isComplete: false
      });
    } finally {
      setSaving(false);
    }
  };

  // Execution: Permanently Delete Asset across all Google Sheet tabs, Google Drive folders, and caches
  const handleConfirmDeleteAsset = async () => {
    if (!selectedAsset || deletingAsset) return;
    const targetAsset = selectedAsset;
    const targetEqId = (targetAsset.equipmentId || '').trim();
    if (!targetEqId) return;

    setShowDeleteConfirmModal(false);
    setDeletingAsset(true);
    setSyncStatus(`Deleting ${targetEqId} from database and Drive folders...`);
    setProgressModal({
      isOpen: true,
      title: 'Deleting Asset & Folders',
      stepMessage: 'Resolving regional Google Sheet and Drive folder connections...',
      percent: 15,
      isError: false,
      isComplete: false
    });

    try {
      const activeToken = getEffectiveGoogleToken(googleToken);
      const { spreadsheetId: targetSpreadsheetId, folderId: targetFolderId } = await resolveAssetSpreadsheet(targetAsset);
      const assetArea = getAssetArea(targetAsset) || deriveAssetArea(targetAsset);
      const eqLower = targetEqId.toLowerCase();
      const assetRevisions = (allAssets || []).filter(
        a => (a.equipmentId || '').trim().toLowerCase() === eqLower
      );

      const deleteOutcome = await deleteAssetFromSpreadsheetAndDrive(activeToken, {
        equipmentId: targetEqId,
        spreadsheetId: targetSpreadsheetId,
        area: assetArea,
        city: targetAsset.city || '',
        baseAreaFolderId: targetFolderId,
        assetRevisions: assetRevisions.length > 0 ? assetRevisions : [targetAsset],
        onProgress: (stepMessage, percent) => {
          setSyncStatus(stepMessage);
          setProgressModal(prev => ({ ...prev, stepMessage, percent }));
        }
      });

      setProgressModal(prev => ({
        ...prev,
        percent: 85,
        stepMessage: 'Cleaning portal cache and activity logs...'
      }));

      const timestamp = getBangkokTimestamp();
      const remainingAssets = (allAssets || []).filter(
        a => (a.equipmentId || '').trim().toLowerCase() !== eqLower
      );
      setAllAssets(remainingAssets);

      try {
        await saveCentralAssetsCache(remainingAssets, true);
      } catch (cacheErr) {
        console.warn('Firestore central cache delete sync note:', cacheErr);
      }

      for (const lsKey of ['pea_central_assets_backup', 'registered_assets', 'local_cable_assets']) {
        try {
          const raw = localStorage.getItem(lsKey);
          if (raw) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
              const filtered = parsed.filter(
                (item: any) => String(item?.equipmentId || '').trim().toLowerCase() !== eqLower
              );
              safeSetLocalStorage(lsKey, JSON.stringify(filtered));
              continue;
            }
          }
          safeSetLocalStorage(lsKey, JSON.stringify(remainingAssets));
        } catch (e) {
          safeSetLocalStorage(lsKey, JSON.stringify(remainingAssets));
        }
      }

      try {
        await logAssetActivity({
          type: 'deletion',
          source: 'asset_record',
          equipmentId: targetEqId,
          equipmentType: targetAsset.equipmentType || 'Underground Cable',
          voltageLevel: targetAsset.voltageLevel ? `${targetAsset.voltageLevel} kV` : '115 kV',
          area: assetArea,
          operatorName: user.name || 'PEA Operator',
          userEmail: user.email,
          timestamp,
          details: `Deleted asset ${targetEqId} (${deleteOutcome.deletedRowsTotal} sheet rows, ${deleteOutcome.deletedDriveFoldersCount} Drive folders) by ${user.name}`,
          gps: targetAsset.gps,
          substationName: targetAsset.substationName,
          landmark: targetAsset.landmark,
          city: targetAsset.city
        });

        await sendAdminNotification({
          type: 'deletion',
          title: 'Asset Deleted',
          message: `User ${user.name} permanently deleted asset ${targetEqId} (${assetArea}) from Google Sheets and Drive folders.`,
          equipmentId: targetEqId,
          operatorName: user.name,
          userEmail: user.email,
          timestamp,
          details: `Removed ${deleteOutcome.deletedRowsTotal} sheet row(s), ${deleteOutcome.deletedDriveFoldersCount} Drive folder(s), and ${deleteOutcome.deletedDriveFilesCount} file(s).`,
          area: assetArea
        });
      } catch (logErr) {
        console.warn('Audit log / notification warning after delete:', logErr);
      }

      setSelectedAsset(null);
      setIsEditing(false);
      setAiRecommendation('');
      if (
        searchValue.trim() &&
        (searchValue.trim().toLowerCase() === eqLower ||
          (targetAsset.peaNumber && searchValue.trim().toLowerCase() === targetAsset.peaNumber.trim().toLowerCase()))
      ) {
        setSearchValue('');
      }
      onClearInspectMode?.();

      if (onRefresh) {
        await Promise.resolve(onRefresh()).catch(err => console.warn('Refresh after delete warning:', err));
      }

      const folderTotal = deleteOutcome.deletedDriveFoldersCount + deleteOutcome.deletedLocalDirsCount;
      const summaryParts = [
        `${deleteOutcome.deletedRowsTotal} sheet row(s)`,
        `${folderTotal} folder(s)`,
        deleteOutcome.deletedDriveFilesCount > 0 ? `${deleteOutcome.deletedDriveFilesCount} file(s)` : ''
      ].filter(Boolean);

      setSyncStatus(`Deleted ${targetEqId} successfully.`);
      setProgressModal({
        isOpen: true,
        title: 'Asset Deleted Successfully',
        stepMessage: `Erased ${summaryParts.join(', ')} for ${targetEqId}.${
          deleteOutcome.warnings.length > 0 ? ` Note: ${deleteOutcome.warnings[0]}` : ''
        }`,
        percent: 100,
        isError: false,
        isComplete: true
      });
    } catch (err: any) {
      setSyncStatus('');
      setProgressModal({
        isOpen: true,
        title: 'Delete Asset Failed',
        stepMessage: 'Could not complete asset deletion.',
        percent: 0,
        isError: true,
        errorMessage: err?.message || 'Failed to delete asset from Google Sheets and Drive.',
        isComplete: false
      });
    } finally {
      setDeletingAsset(false);
    }
  };

  return (
    <div className="space-y-6" id="asset-record-view">
      {/* 1. Header Banner */}
      <div className="bg-white rounded-2xl border border-gray-100 p-6 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4" id="asset-record-header">
        <div>
          <span className="text-[10px] font-black text-purple-700 tracking-wider uppercase block">
            Grid Asset Intelligence Panel
          </span>
          <h2 className="text-xl font-black text-gray-900 uppercase tracking-tight mt-1">
            Asset Registry Database
          </h2>
          <p className="text-xs text-gray-500 mt-1">
            Search, filter, update, and review historical diagnostic telemetry across localized electrical networks.
          </p>
        </div>
        
        <div className="flex gap-2">
          <button 
            onClick={loadDatabase} 
            disabled={loading}
            className="bg-gray-50 border border-gray-200 text-gray-700 hover:bg-gray-100 px-3.5 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer"
          >
            {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Database className="w-3.5 h-3.5 text-purple-700" />}
            Refresh DB
          </button>
        </div>
      </div>

      {/* Sub-Navigation Sub-Tabs: 1. Asset Inspector & Editor, 2. Search & Export */}
      <div className="flex border border-gray-200/80 bg-white rounded-2xl p-1.5 shadow-xs gap-1.5" id="asset-record-subtabs">
        <button
          type="button"
          onClick={() => setActiveSubTab('inspector')}
          className={`flex-1 py-2.5 px-4 rounded-xl text-xs font-black transition-all flex items-center justify-center gap-2 cursor-pointer ${
            activeSubTab === 'inspector'
              ? 'bg-purple-900 text-white shadow-xs'
              : 'text-gray-600 hover:text-gray-900 hover:bg-gray-50'
          }`}
        >
          <Database className="w-4 h-4" />
          <span>Asset Inspector & Editor</span>
          {selectedAsset && (
            <span className={`text-[10px] px-2 py-0.5 rounded-full font-mono font-bold ${
              activeSubTab === 'inspector' ? 'bg-purple-800 text-purple-200' : 'bg-gray-100 text-gray-700'
            }`}>
              {selectedAsset.equipmentId}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveSubTab('search_export')}
          className={`flex-1 py-2.5 px-4 rounded-xl text-xs font-black transition-all flex items-center justify-center gap-2 cursor-pointer ${
            activeSubTab === 'search_export'
              ? 'bg-purple-900 text-white shadow-xs'
              : 'text-gray-600 hover:text-gray-900 hover:bg-gray-50'
          }`}
        >
          <Search className="w-4 h-4" />
          <span>Search & Export</span>
          <span className={`text-[9px] px-2.5 py-0.5 rounded-full font-black uppercase tracking-wider ${
            activeSubTab === 'search_export' ? 'bg-purple-800 text-purple-200' : 'bg-sky-100 text-sky-800'
          }`}>
            CSV + SF6 Estimations
          </span>
        </button>
      </div>

      {activeSubTab === 'search_export' ? (
        <AssetSearchExport
          user={user}
          assets={allAssets && allAssets.length > 0 ? allAssets : (assets || [])}
          onSelectAssetForInspect={(asset) => {
            selectAsset(asset);
            setActiveSubTab('inspector');
            setTimeout(() => {
              const el = document.getElementById('selected-asset-panel');
              if (el) el.scrollIntoView({ behavior: 'smooth' });
            }, 100);
          }}
          onRefreshDatabase={loadDatabase}
        />
      ) : (
        <>
      {/* 2. Filter & Search Panel */}
      <div className="bg-white rounded-2xl border border-gray-100 p-3.5 sm:p-4 shadow-sm space-y-3" id="asset-search-filters">
        <div className="flex items-center gap-1.5 border-b border-gray-100 pb-2">
          <Search className="w-4 h-4 text-purple-700" />
          <h3 className="text-xs font-bold text-gray-900 uppercase tracking-wider">Search Database Query</h3>
        </div>

        {/* Filters Matrix */}
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-2.5">
          {/* Area Selector */}
          <div className="flex flex-col gap-1">
            <label className="text-[10px] font-bold text-gray-400 uppercase">PEA Area Coverage</label>
            <select
              value={filterArea}
              onChange={e => setFilterArea(e.target.value)}
              disabled={user.role !== 'Admin' && user.role !== 'Manager'}
              className="bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-2 text-xs font-medium text-gray-700 focus:outline-hidden disabled:bg-gray-100 disabled:text-gray-400"
            >
              {(user.role === 'Admin' || user.role === 'Manager') && <option value="All">All Regions (Executive Mode)</option>}
              {PEA_AREAS.map(area => (
                <option key={area} value={area}>Area {area} - {PEA_AREA_NAMES[area]}</option>
              ))}
            </select>
          </div>

          {/* City Selector */}
          <div className="flex flex-col gap-1">
            <label className="text-[10px] font-bold text-gray-400 uppercase">City / Province</label>
            <select
              value={filterCity}
              onChange={e => setFilterCity(e.target.value)}
              className="bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-2 text-xs font-medium text-gray-700 focus:outline-hidden"
            >
              <option value="All">All Cities</option>
              {availableCities.map(c => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>

          {/* Voltage Level */}
          <div className="flex flex-col gap-1">
            <label className="text-[10px] font-bold text-gray-400 uppercase">Voltage Level (kV)</label>
            <select
              value={filterVoltage}
              onChange={e => setFilterVoltage(e.target.value)}
              className="bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-2 text-xs font-medium text-gray-700 focus:outline-hidden"
            >
              <option value="All">All Voltages</option>
              {VOLTAGE_LEVELS.map(v => (
                <option key={v} value={v}>{v} kV</option>
              ))}
            </select>
          </div>

          {/* Equipment Type */}
          <div className="flex flex-col gap-1">
            <label className="text-[10px] font-bold text-gray-400 uppercase">Equipment Type</label>
            <select
              value={filterEqType}
              onChange={e => setFilterEqType(e.target.value)}
              className="bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-2 text-xs font-medium text-gray-700 focus:outline-hidden"
            >
              <option value="All">All Types</option>
              {EQUIPMENT_TYPES.map(t => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
          </div>

          {/* Year of Register */}
          <div className="flex flex-col gap-1">
            <label className="text-[10px] font-bold text-gray-400 uppercase">Year of Register</label>
            <select
              value={filterYear}
              onChange={e => setFilterYear(e.target.value)}
              className="bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-2 text-xs font-medium text-gray-700 focus:outline-hidden"
            >
              <option value="All">All Years</option>
              {Array.from({ length: 25 }, (_, i) => {
                const yr = new Date().getFullYear() - i;
                const bYr = yr + 543;
                return (
                  <option key={yr} value={String(yr)}>
                    {yr} (B.E. {bYr})
                  </option>
                );
              })}
            </select>
          </div>
        </div>

        {/* Search Parameter & Dynamic Search Row */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 border-t border-gray-50 pt-4">
          <div className="flex flex-col gap-1.5">
            <label className="text-[10px] font-bold text-gray-400 uppercase">Search Condition Selector</label>
            <select
              value={searchType}
              onChange={e => setSearchType(e.target.value as any)}
              className="bg-gray-50 border border-gray-200 rounded-lg py-2 px-3 text-xs font-medium text-gray-700 focus:outline-hidden"
            >
              <option value="PEA Number">PEA Number (ID)</option>
              <option value="Equipment Number ADS">Equipment Number ADS</option>
              <option value="Account Asset Number (AA)">Account Asset Number (AA)</option>
              <option value="Equipment ID">Equipment ID</option>
              <option value="WBS">WBS Code</option>
            </select>
          </div>

          <div className="flex flex-col gap-1.5 md:col-span-2">
            <label className="text-[10px] font-bold text-gray-400 uppercase">Search Query Value</label>
            <div className="flex gap-2">
              <input
                type="text"
                placeholder={`Type the ${searchType} to look up...`}
                value={searchValue}
                onChange={e => setSearchValue(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') handleSearch(); }}
                className="bg-gray-50 border border-gray-200 rounded-lg py-2 px-3 text-xs font-medium text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white grow"
              />
              <button
                type="button"
                onClick={handleSearch}
                className="bg-purple-900 text-white hover:bg-purple-950 px-5 py-2 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer shrink-0"
              >
                <Eye className="w-4 h-4" />
                Show Detail
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Sync Status Banner */}
      {syncStatus && (
        <div className="bg-purple-50 text-purple-700 border border-purple-100 p-4 rounded-xl text-xs font-semibold flex items-center gap-2.5">
          <Loader2 className="w-4 h-4 animate-spin shrink-0" />
          <span>{syncStatus}</span>
        </div>
      )}

      {/* WBS Summary Report Section */}
      {searchType === 'WBS' && searchValue.trim() !== '' && (
        <div className="bg-white rounded-2xl border border-purple-200 p-6 shadow-md space-y-4" id="wbs-summary-card">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-purple-100 pb-3">
            <div>
              <span className="text-[10px] font-black text-purple-700 uppercase tracking-widest block">
                Work Breakdown Structure (WBS) Summary Report
              </span>
              <h3 className="text-base font-black text-gray-900 uppercase tracking-tight mt-0.5">
                WBS Code: {searchValue.trim()}
              </h3>
            </div>
            <div className="flex items-center gap-2">
              {wbsMatchingAssets.length > 0 && (
                <button
                  type="button"
                  onClick={handleExportWBSCSV}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white px-3.5 py-1.5 rounded-lg text-xs font-black transition-all flex items-center gap-1.5 cursor-pointer shadow-xs border border-emerald-500"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  Generate CSV file
                </button>
              )}
              <span className="bg-purple-100 text-purple-900 border border-purple-300 text-xs font-black px-3 py-1.5 rounded-lg shadow-2xs">
                Total Equipment: {wbsMatchingAssets.length} Units
              </span>
            </div>
          </div>

          {/* Health Index Breakdown Metrics */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-emerald-50 border border-emerald-200 p-3 rounded-xl flex items-center justify-between">
              <div>
                <span className="text-[10px] font-bold text-emerald-700 uppercase block">Normal Health</span>
                <span className="text-lg font-black text-emerald-900">
                  {wbsMatchingAssets.filter(a => a.healthStatus === 'Green').length}
                </span>
              </div>
              <Check className="w-5 h-5 text-emerald-600" />
            </div>

            <div className="bg-amber-50 border border-amber-200 p-3 rounded-xl flex items-center justify-between">
              <div>
                <span className="text-[10px] font-bold text-amber-700 uppercase block">Fair / Monitor</span>
                <span className="text-lg font-black text-amber-900">
                  {wbsMatchingAssets.filter(a => a.healthStatus === 'Yellow').length}
                </span>
              </div>
              <AlertCircle className="w-5 h-5 text-amber-600" />
            </div>

            <div className="bg-orange-50 border border-orange-200 p-3 rounded-xl flex items-center justify-between">
              <div>
                <span className="text-[10px] font-bold text-orange-700 uppercase block">Further Study</span>
                <span className="text-lg font-black text-orange-900">
                  {wbsMatchingAssets.filter(a => a.healthStatus === 'Orange').length}
                </span>
              </div>
              <AlertCircle className="w-5 h-5 text-orange-600" />
            </div>

            <div className="bg-red-50 border border-red-200 p-3 rounded-xl flex items-center justify-between">
              <div>
                <span className="text-[10px] font-bold text-red-700 uppercase block">Action Required</span>
                <span className="text-lg font-black text-red-900">
                  {wbsMatchingAssets.filter(a => a.healthStatus === 'Red').length}
                </span>
              </div>
              <X className="w-5 h-5 text-red-600" />
            </div>
          </div>

          {/* Individual Equipment List under this WBS */}
          {wbsMatchingAssets.length > 0 ? (
            <div className="space-y-2">
              <span className="text-[10px] font-bold text-gray-500 uppercase block">
                Select Equipment Below to View / Edit Technical Details
              </span>
              <div className="max-h-72 overflow-y-auto border border-gray-200 rounded-xl divide-y divide-gray-100">
                {wbsMatchingAssets.map((item, idx) => (
                  <div 
                    key={item.equipmentId || idx}
                    className={`p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-purple-50/50 transition-all ${
                      selectedAsset?.equipmentId === item.equipmentId ? 'bg-purple-50 border-l-4 border-purple-700' : 'bg-white'
                    }`}
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-xs font-black text-gray-900">
                          {item.equipmentId || `Equipment #${item.number}`}
                        </span>
                        <span className="text-[10px] font-bold bg-gray-100 text-gray-700 px-2 py-0.5 rounded-sm">
                          {item.equipmentType}
                        </span>
                        <span className={`text-[9px] font-black px-2 py-0.5 rounded-sm uppercase ${
                          item.healthStatus === 'Green' ? 'bg-emerald-100 text-emerald-800' :
                          item.healthStatus === 'Yellow' ? 'bg-amber-100 text-amber-800' :
                          item.healthStatus === 'Orange' ? 'bg-orange-100 text-orange-800' :
                          'bg-red-100 text-red-800'
                        }`}>
                          {item.healthStatus}
                        </span>
                      </div>
                      <p className="text-[11px] text-gray-500">
                        {item.substationName ? `Substation: ${item.substationName}` : ''} 
                        {item.feeder ? ` | Feeder: ${item.feeder}` : ''}
                        {item.peaNumber ? ` | PEA: ${item.peaNumber}` : ''}
                        {item.assetNumber ? ` | ADS: ${item.assetNumber}` : ''}
                        {item.adsNumber ? ` | AA: ${item.adsNumber}` : ''}
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => selectAsset(item)}
                      className="bg-purple-900 hover:bg-purple-950 text-white text-xs font-bold px-3.5 py-1.5 rounded-lg transition-all flex items-center gap-1.5 self-start sm:self-center cursor-pointer shrink-0"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      Show Details
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <p className="text-xs text-gray-500 italic p-3 text-center bg-gray-50 rounded-xl">
              No equipment found matching WBS code "{searchValue.trim()}".
            </p>
          )}
        </div>
      )}

      {/* 3. Detail Panel / Editor (Visible only when an asset matches search) */}
      {selectedAsset ? (
        <div className="space-y-6" id="selected-asset-panel">
          {/* Panel Card */}
          <div className="bg-white rounded-2xl border border-gray-100 overflow-hidden shadow-xl" id="asset-detail-card">
            {/* Card Header Banner */}
            <div className="bg-gradient-to-r from-purple-950 to-purple-900 text-white p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <span className={`text-[9px] font-black px-2 py-0.5 rounded-sm uppercase tracking-wider ${
                    selectedAsset.healthStatus === 'Green' ? 'bg-emerald-500/20 text-emerald-300' :
                    selectedAsset.healthStatus === 'Yellow' ? 'bg-amber-500/20 text-amber-300' :
                    selectedAsset.healthStatus === 'Orange' ? 'bg-orange-500/20 text-orange-300' :
                    'bg-red-500/20 text-red-300'
                  }`}>
                    {selectedAsset.healthStatus} Status - Health Index: {selectedAsset.healthScore}/100
                  </span>
                  
                  <span className={`text-[9px] font-black font-mono px-2 py-0.5 rounded-sm tracking-wider ${
                    isSelectedAssetZmme020
                      ? 'bg-teal-500/25 text-teal-200 border border-teal-400/40'
                      : 'bg-white/15 text-purple-100 border border-white/20'
                  }`}>
                    {editRegistrationMethod}
                  </span>

                  {selectedAsset.adsNumber && (
                    <span className="text-[9px] font-bold bg-purple-800 text-purple-200 px-2 py-0.5 rounded-sm">
                      ADS: {selectedAsset.adsNumber}
                    </span>
                  )}

                  {selectedAsset.assetValue && (
                    <span className="text-[9px] font-bold bg-emerald-800 text-emerald-100 px-2 py-0.5 rounded-sm">
                      Asset Value: {selectedAsset.assetValue}
                    </span>
                  )}
                </div>
                
                <h3 className="text-lg font-black uppercase mt-1 tracking-tight">
                  {editEqType} Registry Detail
                </h3>
                <p className="text-xs text-purple-200 font-mono mt-0.5">
                  ID: {selectedAsset.equipmentId}
                </p>
                {(user.role === 'Admin' || user.role === 'Manager') && (
                  <p className="text-[10px] text-purple-200 font-semibold mt-1">
                    Current Version Editor: {selectedAsset.operatorName || 'System'} at {selectedAsset.timestamp || 'No Timestamp'}
                  </p>
                )}
              </div>

              <div className="flex gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleGetAIAdvisory}
                  disabled={loadingAI}
                  className="bg-purple-800 text-purple-100 hover:bg-purple-750 border border-purple-700 px-3.5 py-1.5 rounded-lg text-[11px] font-black flex items-center gap-1.5 cursor-pointer transition-all"
                >
                  {loadingAI ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5 text-yellow-300" />}
                  AI Advisor Analysis
                </button>
              </div>
            </div>

            {/* Telemetry History Engine Control Bar */}
            <div className="bg-purple-50/70 border-b border-purple-100/60 p-4 px-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2">
                <span className="font-black text-purple-900 uppercase tracking-wider text-[10px]">
                  Telemetry History Engine:
                </span>
                <span className="bg-purple-100 text-purple-800 px-2.5 py-0.5 rounded-full font-extrabold text-[10px]">
                  {editCount === 0 ? 'No edits (Original)' : `Edited ${editCount} times`}
                </span>
              </div>

              {(user.role === 'Admin' || user.role === 'Manager') ? (
                <div className="flex items-center gap-2">
                  <label className="font-bold text-gray-700">Jump to Version/Edit Time:</label>
                  <select
                    value={selectedAssetHistory.findIndex(h => h.number === selectedAsset.number && h.timestamp === selectedAsset.timestamp)}
                    onChange={e => {
                      const idx = parseInt(e.target.value);
                      const histRecord = selectedAssetHistory[idx];
                      if (histRecord) {
                        selectAsset(histRecord);
                        // Maintain isEditing to false when choosing historical record
                        setIsEditing(false);
                      }
                    }}
                    className="bg-white border border-gray-200 rounded-lg py-1 px-3.5 text-xs font-semibold text-gray-800 focus:outline-hidden cursor-pointer"
                  >
                    {selectedAssetHistory.map((rec, idx) => {
                      const isLatest = idx === selectedAssetHistory.length - 1;
                      return (
                        <option key={idx} value={idx}>
                          {rec.timestamp || 'Initial'} {rec.operatorName ? `- by ${rec.operatorName}` : ''} {isLatest ? '(Latest)' : ''}
                        </option>
                      );
                    })}
                  </select>
                </div>
              ) : (
                <div className="text-gray-500 text-[10px] font-semibold italic">
                  * Showing latest inspection telemetry. Historical edit logs restricted to Administrative role.
                </div>
              )}
            </div>

            {/* Editing Work area */}
            <div className="p-6 space-y-6">
              {/* Inspection Audit Highlight Banner */}
              {(inspectedLogState || highlightedFields.size > 0) && (
                <div className="bg-gradient-to-r from-amber-500 via-indigo-600 to-purple-700 p-0.5 rounded-2xl shadow-lg animate-fadeIn">
                  <div className="bg-white/95 backdrop-blur-md p-4 rounded-[14px] flex flex-col md:flex-row items-start md:items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center shrink-0 shadow-inner">
                        <Sparkles className="w-5 h-5 text-amber-600 animate-spin-slow" />
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wider bg-amber-500 text-white shadow-xs">
                            Audit Inspection Mode
                          </span>
                          <span className="text-xs font-bold text-gray-900 font-mono">
                            {selectedAsset?.equipmentId}
                          </span>
                        </div>
                        <p className="text-xs text-gray-600 font-medium mt-0.5">
                          {inspectedLogState?.details || `Inspecting modifications made by ${selectedAsset?.latestUpdatedBy || 'operator'}`}.
                          <span className="ml-1 text-amber-700 font-bold">
                            ({highlightedFields.size} edited parameter{highlightedFields.size === 1 ? '' : 's'} highlighted with glowing amber borders).
                          </span>
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 self-end md:self-center shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setInspectedLogState(null);
                          if (onClearInspectMode) onClearInspectMode();
                        }}
                        className="px-3 py-1.5 bg-gray-100 hover:bg-gray-200 text-gray-700 hover:text-gray-900 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>Dismiss Inspection</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                
                {/* COLUMN 1: GENERAL INFORMATION */}
                <div className="bg-gray-50/50 border border-gray-100 p-5 rounded-xl space-y-4">
                  <div className="flex items-center gap-1.5 border-b border-gray-100 pb-2 mb-1">
                    <Database className="w-4 h-4 text-purple-700" />
                    <h4 className="text-[11px] font-black text-gray-900 uppercase tracking-widest">
                      1. General Details
                    </h4>
                  </div>

                  {/* PEA, Asset & ADS Numbers */}
                  <div className="space-y-3">
                    <div className="flex flex-col">
                      <label className="text-[9px] font-bold text-gray-500 uppercase mb-0.5">PEA Number (ID) [Read-Only]</label>
                      <input
                        type="text"
                        value={editPeaNumber}
                        onChange={e => setEditPeaNumber(e.target.value)}
                        disabled={true}
                        className="w-full bg-gray-100 border border-gray-200 rounded-lg py-1.5 px-3 text-xs font-semibold text-gray-500 cursor-not-allowed select-none"
                      />
                    </div>

                    <div className="flex flex-col">
                      {renderFieldLabel('Registration Method', 'registrationMethod', 'Col AJ')}
                      <select
                        value={editRegistrationMethod}
                        onChange={e => {
                          const nextMethod = normalizeRegistrationMethod(e.target.value);
                          setEditRegistrationMethod(nextMethod);
                          setZmmeValidationError(null);
                          if (isZmme020Method(nextMethod) && !editWarrantyStartDate && editInstallationDate) {
                            const w = resolveZmme020WarrantyDates(editInstallationDate);
                            setEditWarrantyStartDate(w.warrantyStartDate);
                            setEditWarrantyEndDate(w.warrantyEndDate);
                          }
                        }}
                        disabled={!isEditing}
                        className={`${getInputClassName('registrationMethod', true)} font-mono ${
                          isSelectedAssetZmme020 && !isEditing ? '!bg-teal-50 !text-teal-900 !border-teal-200' : ''
                        }`}
                      >
                        <option value={REG_METHOD_ZPMC001}>{REG_METHOD_ZPMC001}</option>
                        <option value={REG_METHOD_ZMME020}>{REG_METHOD_ZMME020}</option>
                      </select>
                    </div>

                    <div className="flex flex-col">
                      {renderFieldLabel('Equipment Number ADS', 'assetNumber')}
                      <input
                        type="text"
                        value={editAssetNumber}
                        onChange={e => setEditAssetNumber(e.target.value)}
                        disabled={!isEditing}
                        className={getInputClassName('assetNumber')}
                      />
                    </div>

                    <div className="flex flex-col">
                      {renderFieldLabel('Account Asset Number (AA)', 'adsNumber')}
                      <input
                        type="text"
                        value={editAdsNumber}
                        onChange={e => setEditAdsNumber(e.target.value)}
                        disabled={!isEditing}
                        className={getInputClassName('adsNumber')}
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div className="flex flex-col">
                        {renderFieldLabel('Voltage Level (kV)', 'voltageLevel')}
                        <select
                          value={editVoltage}
                          onChange={e => setEditVoltage(e.target.value)}
                          disabled={!isEditing}
                          className={getInputClassName('voltageLevel', true)}
                        >
                          <option value="115">115 kV</option>
                          <option value="33">33 kV</option>
                          <option value="22">22 kV</option>
                          <option value="0.4">0.4 kV</option>
                        </select>
                      </div>

                      <div className="flex flex-col">
                        {renderFieldLabel('Registration Year', 'yearOfRegistration')}
                        <input
                          type="number"
                          value={editRegYear}
                          onChange={e => setEditRegYear(parseInt(e.target.value) || new Date().getFullYear())}
                          disabled={!isEditing}
                          className={getInputClassName('yearOfRegistration')}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div className="flex flex-col">
                        {renderFieldLabel('City', 'city')}
                        <select
                          value={editCity}
                          onChange={e => setEditCity(e.target.value)}
                          disabled={!isEditing}
                          className={getInputClassName('city', true)}
                        >
                          {(PEA_AREA_CITIES[currentAssetArea] || []).map(c => (
                            <option key={c} value={c}>{c}</option>
                          ))}
                        </select>
                      </div>

                      <div className="flex flex-col">
                        {renderFieldLabel('Location Type', 'locationType')}
                        <select
                          value={editLocationType}
                          onChange={e => setEditLocationType(e.target.value as LocationType)}
                          disabled={!isEditing}
                          className={getInputClassName('locationType', true)}
                        >
                          <option value="Substation">Substation</option>
                          <option value="Transmission Line">Transmission Line</option>
                          <option value="Distribution Line">Distribution Line</option>
                        </select>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div className="flex flex-col">
                        {renderFieldLabel('Equipment Type', 'equipmentType')}
                        <select
                          value={editEqType}
                          onChange={e => setEditEqType(e.target.value as EquipmentType)}
                          disabled={!isEditing}
                          className={getInputClassName('equipmentType', true)}
                        >
                          {getAvailableEquipmentTypes(editVoltage || '115').map(t => (
                            <option key={t} value={t}>{t}</option>
                          ))}
                        </select>
                      </div>

                      <div className="flex flex-col">
                        {renderFieldLabel('Phase', 'phase', 'Col AI')}
                        <select
                          value={editPhase}
                          onChange={e => setEditPhase(e.target.value)}
                          disabled={!isEditing}
                          className={getInputClassName('phase', true)}
                        >
                          <option value="">-- Select Phase --</option>
                          {PHASE_OPTIONS.map(p => (
                            <option key={p} value={p}>{p}</option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="flex flex-col">
                      {renderFieldLabel('Substation Name / Section', 'substationName')}
                      <input
                        type="text"
                        value={editSubstation}
                        onChange={e => setEditSubstation(e.target.value)}
                        disabled={!isEditing}
                        className={getInputClassName('substationName')}
                      />
                    </div>

                    <div className="flex flex-col">
                      {renderFieldLabel('Landmark Location', 'landmark')}
                      <textarea
                        rows={2}
                        value={editLandmark}
                        onChange={e => setEditLandmark(e.target.value)}
                        disabled={!isEditing}
                        className={getInputClassName('landmark')}
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div className="flex flex-col">
                        {renderFieldLabel('GPS Latitude', 'gps')}
                        <input
                          type="text"
                          value={editLat}
                          onChange={e => setEditLat(e.target.value)}
                          disabled={!isEditing}
                          className={getInputClassName('gps')}
                        />
                      </div>
                      <div className="flex flex-col">
                        {renderFieldLabel('GPS Longitude', 'gps')}
                        <input
                          type="text"
                          value={editLng}
                          onChange={e => setEditLng(e.target.value)}
                          disabled={!isEditing}
                          className={getInputClassName('gps')}
                        />
                      </div>
                    </div>

                    <div className="flex flex-col pt-2 border-t border-gray-200/80">
                      {renderFieldLabel('Asset Value', 'assetValue', 'Col AF')}
                      <input
                        type="text"
                        placeholder="e.g. 2,500,000 THB"
                        value={editAssetValue}
                        onChange={e => setEditAssetValue(e.target.value)}
                        disabled={!isEditing}
                        className={highlightedFields.has('assetValue') ? getInputClassName('assetValue') : "w-full bg-emerald-50/40 border border-emerald-200 rounded-lg py-1.5 px-3 font-semibold text-emerald-900 focus:outline-hidden focus:border-emerald-600 focus:bg-white disabled:bg-emerald-50/30"}
                      />
                    </div>
                  </div>
                </div>

                {/* COLUMN 2: ENGINEERING TELEMETRY & SPECIFICATIONS */}
                <div className="bg-gray-50/50 border border-gray-100 p-5 rounded-xl space-y-4">
                  <div className="flex items-center gap-1.5 border-b border-gray-100 pb-2 mb-1">
                    <Activity className="w-4 h-4 text-purple-700" />
                    <h4 className="text-[11px] font-black text-gray-900 uppercase tracking-widest">
                      2. Engineering Telemetry & Specs
                    </h4>
                  </div>

                  {/* Section A: Cable & Equipment Specifications */}
                  <div className="space-y-3">
                    <span className="text-[9px] font-black text-purple-800 uppercase tracking-wider block bg-purple-100/60 px-2 py-0.5 rounded-sm">
                      Cable Technical Specifications
                    </span>

                    {isSelectedAssetZmme020 ? (
                      <>
                        <div className="bg-teal-50/60 border border-teal-200 rounded-xl p-3 space-y-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[9px] font-black uppercase tracking-wider text-teal-900">
                              SAP Library Brand & Model (ZMME020)
                            </span>
                            <span className="text-[9px] font-mono text-teal-700 font-bold">
                              538 Brands
                            </span>
                          </div>
                          <SapBrandModelPicker
                            brand={editManufacturer}
                            model={editModel}
                            disabled={!isEditing}
                            compact
                            brandLabel="Manufacturer / SAP Brand"
                            modelLabel="SAP Model"
                            brandError={isEditing ? validateSapBrandAndModel(editManufacturer, editModel).brandError : undefined}
                            modelError={isEditing ? validateSapBrandAndModel(editManufacturer, editModel).modelError : undefined}
                            onBrandChange={(newBrand, autoModel) => {
                              setEditManufacturer(newBrand);
                              if (autoModel !== undefined) setEditModel(autoModel);
                              setZmmeValidationError(null);
                              const defaultCountry = getDefaultCountryForManufacturer(newBrand);
                              if (defaultCountry) setEditCountry(defaultCountry);
                            }}
                            onModelChange={(newModel) => {
                              setEditModel(newModel);
                              setZmmeValidationError(null);
                            }}
                          />
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                          <div className="flex flex-col">
                            {renderFieldLabel('Country of Origin', 'country')}
                            <select
                              value={editCountry}
                              onChange={e => setEditCountry(e.target.value)}
                              disabled={!isEditing}
                              className={getInputClassName('country', true)}
                            >
                              {COUNTRIES_OF_ORIGIN.map(c => <option key={c} value={c}>{c}</option>)}
                            </select>
                          </div>
                          <div className="flex flex-col">
                            {renderFieldLabel('Serial Number', 'serialNumber')}
                            <input
                              type="text"
                              placeholder="S/N..."
                              value={editSerialNumber}
                              onChange={e => setEditSerialNumber(e.target.value)}
                              disabled={!isEditing}
                              className={getInputClassName('serialNumber')}
                            />
                          </div>
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="grid grid-cols-2 gap-2">
                          <div className="flex flex-col">
                            {renderFieldLabel('Manufacturer', 'manufacturer')}
                            <select
                              value={editManufacturer}
                              onChange={e => {
                                const newM = e.target.value;
                                setEditManufacturer(newM);
                                const defaultCountry = getDefaultCountryForManufacturer(newM);
                                if (defaultCountry) {
                                  setEditCountry(defaultCountry);
                                }
                              }}
                              disabled={!isEditing}
                              className={getInputClassName('manufacturer', true)}
                            >
                              {getManufacturersForEquipmentType(editEqType).map(m => <option key={m} value={m}>{m}</option>)}
                            </select>
                          </div>
                          <div className="flex flex-col">
                            {renderFieldLabel('Country of Origin', 'country')}
                            <select
                              value={editCountry}
                              onChange={e => setEditCountry(e.target.value)}
                              disabled={!isEditing}
                              className={getInputClassName('country', true)}
                            >
                              {COUNTRIES_OF_ORIGIN.map(c => <option key={c} value={c}>{c}</option>)}
                            </select>
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                          <div className="flex flex-col">
                            {renderFieldLabel('Model', 'model')}
                            <input
                              type="text"
                              placeholder="Model..."
                              value={editModel}
                              onChange={e => setEditModel(e.target.value)}
                              disabled={!isEditing}
                              className={getInputClassName('model')}
                            />
                          </div>
                          <div className="flex flex-col">
                            {renderFieldLabel('Serial Number', 'serialNumber')}
                            <input
                              type="text"
                              placeholder="S/N..."
                              value={editSerialNumber}
                              onChange={e => setEditSerialNumber(e.target.value)}
                              disabled={!isEditing}
                              className={getInputClassName('serialNumber')}
                            />
                          </div>
                        </div>
                      </>
                    )}

                    <div className="grid grid-cols-2 gap-2">
                      <div className="flex flex-col">
                        {renderFieldLabel('Size (Cross Section)', 'size', 'Col AE')}
                        <input
                          type="text"
                          placeholder="e.g. 1x400 sq.mm"
                          value={editSize}
                          onChange={e => setEditSize(e.target.value)}
                          disabled={!isEditing}
                          className={getInputClassName('size')}
                        />
                      </div>
                      <div className="flex flex-col">
                        {renderFieldLabel('Production Month', 'productionMonth', 'Col Q')}
                        <input
                          type="text"
                          placeholder="e.g. 07/2018"
                          value={editProductionMonth}
                          onChange={e => setEditProductionMonth(e.target.value)}
                          disabled={!isEditing}
                          className={getInputClassName('productionMonth')}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div className="flex flex-col">
                        {renderFieldLabel('Installation Date', 'installationDate', 'Col R')}
                        <input
                          type="text"
                          placeholder="dd/mm/yyyy"
                          value={editInstallationDate}
                          onChange={e => setEditInstallationDate(e.target.value)}
                          disabled={!isEditing}
                          className={getInputClassName('installationDate')}
                        />
                      </div>
                      <div className="flex flex-col">
                        {renderFieldLabel('WBS Code', 'wbs')}
                        <input
                          type="text"
                          placeholder="WBS..."
                          value={editWbs}
                          onChange={e => setEditWbs(e.target.value)}
                          disabled={!isEditing}
                          className={getInputClassName('wbs')}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div className="flex flex-col">
                        {renderFieldLabel('Business Type', 'businessType')}
                        <input
                          type="text"
                          placeholder="e.g. Transmission or N/A"
                          value={editBusinessType}
                          onChange={e => setEditBusinessType(e.target.value)}
                          disabled={!isEditing}
                          className={getInputClassName('businessType')}
                        />
                      </div>
                      <div className="flex flex-col">
                        {renderFieldLabel('Cost Center', 'costCenter')}
                        <input
                          type="text"
                          placeholder="CC..."
                          value={editCostCenter}
                          onChange={e => setEditCostCenter(e.target.value)}
                          disabled={!isEditing}
                          className={getInputClassName('costCenter')}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div className="flex flex-col">
                        {renderFieldLabel('GISTAG', 'gistag')}
                        <input
                          type="text"
                          placeholder="GIS..."
                          value={editGistag}
                          onChange={e => setEditGistag(e.target.value)}
                          disabled={!isEditing}
                          className={getInputClassName('gistag')}
                        />
                      </div>
                      <div className="flex flex-col">
                        {renderFieldLabel('Class', 'class')}
                        <input
                          type="text"
                          placeholder="e.g. High Voltage or N/A"
                          value={editClass}
                          onChange={e => setEditClass(e.target.value)}
                          disabled={!isEditing}
                          className={getInputClassName('class')}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div className="flex flex-col">
                        {renderFieldLabel('Contract Number', 'contractNumber')}
                        <input
                          type="text"
                          placeholder="CN-..."
                          value={editContractNumber}
                          onChange={e => setEditContractNumber(e.target.value)}
                          disabled={!isEditing}
                          className={getInputClassName('contractNumber')}
                        />
                      </div>
                      <div className="flex flex-col">
                        {renderFieldLabel('Work Order', 'workOrder')}
                        <input
                          type="text"
                          placeholder="WO-..."
                          value={editWorkOrder}
                          onChange={e => setEditWorkOrder(e.target.value)}
                          disabled={!isEditing}
                          className={getInputClassName('workOrder')}
                        />
                      </div>
                    </div>

                    {/* Dedicated ZMME020 SerData & Warranty Section (Visible only for ZMME020 assets) */}
                    {isSelectedAssetZmme020 && (
                      <div className="bg-teal-50/70 border border-teal-200 rounded-xl p-3 space-y-2.5 mt-2">
                        <div className="flex items-center justify-between border-b border-teal-200/80 pb-1.5">
                          <span className="text-[9px] font-black text-teal-900 uppercase tracking-wider">
                            ZMME020 SerData & Warranty (Cols AK–AR)
                          </span>
                          <span className="text-[9px] font-mono font-bold bg-teal-700 text-white px-1.5 py-0.5 rounded">
                            SerData
                          </span>
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                          <div className="flex flex-col">
                            {renderFieldLabel('Material Code *', 'materialCode', 'Col AK')}
                            <input
                              type="text"
                              placeholder="e.g. 1020150215"
                              value={editMaterialCode}
                              onChange={e => {
                                setEditMaterialCode(e.target.value);
                                setZmmeValidationError(null);
                              }}
                              disabled={!isEditing}
                              className={`${getInputClassName('materialCode')} font-mono`}
                            />
                          </div>
                          <div className="flex flex-col">
                            {renderFieldLabel('Batch', 'batch', 'Col AL')}
                            <input
                              type="text"
                              placeholder="Batch..."
                              value={editBatch}
                              onChange={e => setEditBatch(e.target.value)}
                              disabled={!isEditing}
                              className={`${getInputClassName('batch')} font-mono`}
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                          <div className="flex flex-col">
                            {renderFieldLabel('PO Number', 'poNumber', 'Col AM')}
                            <input
                              type="text"
                              placeholder="PO Number..."
                              value={editPoNumber}
                              onChange={e => setEditPoNumber(e.target.value)}
                              disabled={!isEditing}
                              className={`${getInputClassName('poNumber')} font-mono`}
                            />
                          </div>
                          <div className="flex flex-col">
                            {renderFieldLabel('PO Item', 'poItem', 'Col AN')}
                            <input
                              type="text"
                              placeholder="e.g. 10"
                              value={editPoItem}
                              onChange={e => setEditPoItem(e.target.value)}
                              disabled={!isEditing}
                              className={`${getInputClassName('poItem')} font-mono`}
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                          <div className="flex flex-col">
                            {renderFieldLabel('Maintenance Area', 'maintenanceArea', 'Col AO')}
                            <input
                              type="text"
                              placeholder="e.g. C2"
                              value={editMaintenanceArea}
                              onChange={e => setEditMaintenanceArea(e.target.value)}
                              disabled={!isEditing}
                              className={`${getInputClassName('maintenanceArea')} font-mono`}
                            />
                          </div>
                          <div className="flex flex-col">
                            {renderFieldLabel('Warranty Flag', 'warrantyUpdateIndicator', 'Col AP')}
                            <select
                              value={editWarrantyUpdateIndicator}
                              onChange={e => setEditWarrantyUpdateIndicator(e.target.value)}
                              disabled={!isEditing}
                              className={`${getInputClassName('warrantyUpdateIndicator', true)} font-mono`}
                            >
                              <option value="">Blank (Standard)</option>
                              <option value="X">X (Update)</option>
                            </select>
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                          <div className="flex flex-col">
                            {renderFieldLabel('Warranty Start', 'warrantyStartDate', 'Col AQ')}
                            <input
                              type="text"
                              placeholder="YYYYMMDD"
                              value={editWarrantyStartDate}
                              onChange={e => setEditWarrantyStartDate(e.target.value)}
                              disabled={!isEditing}
                              className={`${getInputClassName('warrantyStartDate')} font-mono tabular-nums`}
                            />
                          </div>
                          <div className="flex flex-col">
                            {renderFieldLabel('Warranty End', 'warrantyEndDate', 'Col AR')}
                            <input
                              type="text"
                              placeholder="YYYYMMDD"
                              value={editWarrantyEndDate}
                              onChange={e => setEditWarrantyEndDate(e.target.value)}
                              disabled={!isEditing}
                              className={`${getInputClassName('warrantyEndDate')} font-mono tabular-nums`}
                            />
                          </div>
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-3 gap-1.5">
                      <div className="flex flex-col">
                        {renderFieldLabel('Feeder ID', 'feeder')}
                        <input
                          type="text"
                          placeholder="FDR..."
                          value={editFeeder}
                          onChange={e => setEditFeeder(e.target.value)}
                          disabled={!isEditing}
                          className={getInputClassName('feeder')}
                        />
                      </div>
                      <div className="flex flex-col">
                        {renderFieldLabel('Substation ID', 'substationId')}
                        <input
                          type="text"
                          placeholder="SUB..."
                          value={editSubstationId}
                          onChange={e => setEditSubstationId(e.target.value)}
                          disabled={!isEditing}
                          className={getInputClassName('substationId')}
                        />
                      </div>
                      <div className="flex flex-col">
                        {renderFieldLabel('Operate ID', 'operateId')}
                        <input
                          type="text"
                          placeholder="OP..."
                          value={editOperateId}
                          onChange={e => setEditOperateId(e.target.value)}
                          disabled={!isEditing}
                          className={getInputClassName('operateId')}
                        />
                      </div>
                    </div>

                    {/* Engineering Document QR Code (Column AH) */}
                    <div className="pt-2">
                      <div className={`border rounded-xl p-3 space-y-2 transition-all ${
                        highlightedFields.has('qrDocument')
                          ? 'bg-amber-100/60 border-amber-400 ring-2 ring-indigo-500/40'
                          : 'bg-gradient-to-r from-amber-50 to-orange-50 border-amber-200'
                      }`}>
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <div className="p-1.5 bg-amber-500 text-white rounded-lg shadow-2xs">
                              <QrCode className="w-4 h-4" />
                            </div>
                            <div>
                              <div className="flex items-center gap-1.5">
                                <h4 className="text-[11px] font-black text-amber-950 uppercase tracking-wider">
                                  QR Document Link
                                </h4>
                                {highlightedFields.has('qrDocument') && (
                                  <span className="px-1.5 py-0.2 text-[8px] font-black bg-amber-500 text-white rounded-sm shadow-2xs uppercase">
                                    Edited
                                  </span>
                                )}
                              </div>
                              <p className="text-[9px] text-amber-800 font-medium">
                                As-built drawings, catalogue, type test & routine test storage
                              </p>
                            </div>
                          </div>
                          {!isEditing && selectedAsset.qrDocument && (
                            <a
                              href={selectedAsset.qrDocument}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-[10px] bg-amber-600 hover:bg-amber-700 text-white font-bold px-2.5 py-1 rounded-lg flex items-center gap-1 transition-all shadow-2xs cursor-pointer shrink-0"
                            >
                              <ExternalLink className="w-3 h-3" />
                              <span>Open Document</span>
                            </a>
                          )}
                        </div>

                        {isEditing ? (
                          <div className="space-y-1 pt-1">
                            <label className="text-[9px] font-bold text-amber-900 uppercase block">Cloud Storage Link URL</label>
                            <input
                              type="url"
                              value={editQrDocument}
                              onChange={e => setEditQrDocument(e.target.value)}
                              placeholder="https://drive.google.com/... or cloud document link"
                              className={getInputClassName('qrDocument')}
                            />
                          </div>
                        ) : selectedAsset.qrDocument ? (
                          <div className="flex items-center gap-3 bg-white/90 p-2.5 rounded-lg border border-amber-100">
                            {/* QR Code generated strictly from authentic original link to prevent expiration */}
                            <div className="p-1 bg-white rounded-lg border border-amber-200 shadow-2xs shrink-0" title="Permanent direct QR code (Generated from original full URL)">
                              <QRCodeSVG value={selectedAsset.qrDocument} size={80} level="M" />
                            </div>
                            <div className="flex-1 min-w-0 space-y-1.5">
                              <div className="flex items-center gap-1.5">
                                <a
                                  href={selectedAsset.qrDocument}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-[11px] font-bold text-amber-900 hover:text-amber-700 font-mono truncate block hover:underline"
                                  title={`Original Direct Link: ${selectedAsset.qrDocument}`}
                                >
                                  {formatShortUrl(selectedAsset.qrDocument, 32)}
                                </a>
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (selectedAsset.qrDocument) {
                                      navigator.clipboard.writeText(selectedAsset.qrDocument);
                                      setCopiedDoc(true);
                                      setTimeout(() => setCopiedDoc(false), 2000);
                                    }
                                  }}
                                  className="text-[10px] text-gray-400 hover:text-amber-800 p-1 rounded hover:bg-amber-100/60 transition-all cursor-pointer shrink-0"
                                  title="Copy full original URL to clipboard"
                                >
                                  {copiedDoc ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                                </button>
                              </div>
                              <p className="text-[10px] text-gray-500 leading-tight">
                                Scan QR code with phone or tablet to open online engineering documents.
                              </p>
                              <div className="text-[9px] text-emerald-700 font-medium flex items-center gap-1">
                                <ShieldCheck className="w-3 h-3 text-emerald-600 shrink-0" />
                                <span>Permanent original link QR (No expiration)</span>
                              </div>
                            </div>
                          </div>
                        ) : (
                          <div className="text-[10px] text-amber-800 italic bg-white/60 p-2 rounded-lg border border-amber-100 text-center">
                            No cloud engineering document link registered for this asset.
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Section B: Engineering Telemetry Measurements */}
                    <div className="pt-3 border-t border-gray-200/80 space-y-3">
                      <span className="text-[9px] font-black text-purple-800 uppercase tracking-wider block bg-purple-100/60 px-2 py-0.5 rounded-sm">
                        Diagnostic Telemetry Measurements
                      </span>

                      <div className="grid grid-cols-2 gap-2">
                        <div className="flex flex-col">
                          {renderFieldLabel('Load Current (Amps)', 'loadCurrent')}
                          <input
                            type="number"
                            value={editLoadCurrent}
                            onChange={e => setEditLoadCurrent(e.target.value)}
                            disabled={!isEditing}
                            className={getInputClassName('loadCurrent')}
                          />
                        </div>
                        <div className="flex flex-col">
                          {renderFieldLabel('Sheath Current (Amps)', 'sheathCurrent')}
                          <input
                            type="number"
                            value={editSheathCurrent}
                            onChange={e => setEditSheathCurrent(e.target.value)}
                            disabled={!isEditing}
                            className={getInputClassName('sheathCurrent')}
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div className="flex flex-col">
                          {renderFieldLabel('Surface Temp (°C)', 'surfaceTemperature')}
                          <input
                            type="number"
                            value={editTemp}
                            onChange={e => setEditTemp(e.target.value)}
                            disabled={!isEditing}
                            className={getInputClassName('surfaceTemperature')}
                          />
                        </div>
                        <div className="flex flex-col">
                          {renderFieldLabel('External PD (pC)', 'externalDischarge')}
                          <input
                            type="number"
                            value={editDischarge}
                            onChange={e => setEditDischarge(e.target.value)}
                            disabled={!isEditing}
                            className={getInputClassName('externalDischarge')}
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div className="flex flex-col">
                          {renderFieldLabel('Online PD Pattern', 'pdResult')}
                          <select
                            value={editPdResult}
                            onChange={e => setEditPdResult(e.target.value as PDResultType)}
                            disabled={!isEditing}
                            className={getInputClassName('pdResult', true)}
                          >
                            <option value="None">None (Stable)</option>
                            <option value="Corona">Corona</option>
                            <option value="Surface">Surface</option>
                            <option value="Internal">Internal Void</option>
                            <option value="Floating">Floating Potential</option>
                            <option value="Void">Insulation Void</option>
                            <option value="Treeing">Electrical Treeing</option>
                          </select>
                        </div>
                        <div className="flex flex-col">
                          {renderFieldLabel('Online PD Amplitude (pC)', 'onlinePdAmplitude')}
                          <input
                            type="number"
                            step="any"
                            value={editOnlinePdAmplitude}
                            onChange={e => setEditOnlinePdAmplitude(e.target.value)}
                            disabled={!isEditing}
                            className={getInputClassName('onlinePdAmplitude')}
                            placeholder="e.g. 150"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div className="flex flex-col">
                          {renderFieldLabel('Insulation Resistance (GΩ)', 'insulationResistance')}
                          <input
                            type="number"
                            step="any"
                            value={editInsulation}
                            onChange={e => setEditInsulation(e.target.value)}
                            disabled={!isEditing}
                            className={getInputClassName('insulationResistance')}
                          />
                        </div>
                        <div className="flex flex-col">
                          {renderFieldLabel('Tan Delta Loss Result', 'tanDelta')}
                          <select
                            value={editTanDelta}
                            onChange={e => setEditTanDelta(e.target.value as TanDeltaResult)}
                            disabled={!isEditing}
                            className={getInputClassName('tanDelta', true)}
                          >
                            <option value="No Action Required">No Action Required</option>
                            <option value="Action Required">Action Required</option>
                            <option value="Further Study Advised">Further Study Advised</option>
                            <option value="No record">No record</option>
                          </select>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* COLUMN 3: PHOTO ARCHIVES & PREVIEW SUMMARY */}
                <div className="bg-gray-50/50 border border-gray-100 p-5 rounded-xl space-y-4">
                  <div className="flex items-center gap-1.5 border-b border-gray-100 pb-2 mb-1">
                    <Camera className="w-4 h-4 text-purple-700" />
                    <h4 className="text-[11px] font-black text-gray-900 uppercase tracking-widest">
                      3. Visual & Thermal Records
                    </h4>
                  </div>

                  <div className="space-y-4">
                    {/* Visual Photo Block */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        {renderFieldLabel('Visual Light Photograph', 'visualPictureUrl')}
                      </div>
                      <div 
                        onClick={() => {
                          const imgUrl = visualPreview || editVisualUrl || 'https://images.unsplash.com/photo-1544724569-5f546fd6f2b5?w=400';
                          setEnlargedImage({
                            url: imgUrl,
                            fallbackUrl: 'https://images.unsplash.com/photo-1544724569-5f546fd6f2b5?w=400',
                            title: 'Visual Light Photograph',
                            subtitle: `${selectedAsset.equipmentId || selectedAsset.peaNumber || 'Asset'} • Optical Inspection Record`,
                            type: 'visual',
                            externalUrl: imgUrl
                          });
                        }}
                        className={`rounded-lg overflow-hidden bg-white p-1 transition-all cursor-pointer group relative ${
                          highlightedFields.has('visualPictureUrl')
                            ? 'border-2 border-amber-500 ring-2 ring-indigo-500/40 edited-photo-box'
                            : 'border border-gray-200 hover:border-purple-400 hover:shadow-md'
                        }`}
                        title="Click to view larger image"
                      >
                        <img
                          src={visualPreview || editVisualUrl || 'https://images.unsplash.com/photo-1544724569-5f546fd6f2b5?w=400'}
                          alt="Visual Light Capture"
                          referrerPolicy="no-referrer"
                          onError={(e) => {
                            e.currentTarget.src = 'https://images.unsplash.com/photo-1544724569-5f546fd6f2b5?w=400';
                          }}
                          className="w-full h-32 object-cover rounded-md group-hover:scale-[1.02] transition-transform duration-200"
                        />
                        <div className="absolute inset-1 rounded-md bg-slate-900/0 group-hover:bg-slate-900/40 transition-colors flex items-center justify-center opacity-0 group-hover:opacity-100">
                          <span className="bg-white/95 text-gray-900 text-[10px] font-bold px-2.5 py-1 rounded-full shadow-md flex items-center gap-1.5 backdrop-blur-xs">
                            <ZoomIn className="w-3 h-3 text-purple-700" />
                            Click to Enlarge
                          </span>
                        </div>
                      </div>
                      {isEditing && (
                        <input
                          type="file"
                          accept="image/*,.heic,.heif"
                          onChange={e => handleEditImageChange(e, 'visual')}
                          className="text-[10px] text-gray-500 file:mr-3 file:py-1 file:px-2.5 file:rounded-md file:border-0 file:text-[10px] file:font-bold file:bg-purple-50 file:text-purple-700 hover:file:bg-purple-100 animate-fadeIn mt-1.5"
                        />
                      )}
                    </div>

                    {/* Thermal Photo Block */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        {renderFieldLabel('Thermal / Infrared Snapshot', 'thermalImageUrl')}
                      </div>
                      <div 
                        onClick={() => {
                          const imgUrl = thermalPreview || editThermalUrl || 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=400';
                          setEnlargedImage({
                            url: imgUrl,
                            fallbackUrl: 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=400',
                            title: 'Thermal / Infrared Snapshot',
                            subtitle: `${selectedAsset.equipmentId || selectedAsset.peaNumber || 'Asset'} • Thermography Diagnostic Record`,
                            type: 'thermal',
                            externalUrl: imgUrl
                          });
                        }}
                        className={`rounded-lg overflow-hidden bg-white p-1 transition-all cursor-pointer group relative ${
                          highlightedFields.has('thermalImageUrl')
                            ? 'border-2 border-amber-500 ring-2 ring-indigo-500/40 edited-photo-box'
                            : 'border border-gray-200 hover:border-purple-400 hover:shadow-md'
                        }`}
                        title="Click to view larger image"
                      >
                        <img
                          src={thermalPreview || editThermalUrl || 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=400'}
                          alt="Thermography Diagnostic"
                          referrerPolicy="no-referrer"
                          onError={(e) => {
                            e.currentTarget.src = 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=400';
                          }}
                          className="w-full h-32 object-cover rounded-md group-hover:scale-[1.02] transition-transform duration-200"
                        />
                        <div className="absolute inset-1 rounded-md bg-slate-900/0 group-hover:bg-slate-900/40 transition-colors flex items-center justify-center opacity-0 group-hover:opacity-100">
                          <span className="bg-white/95 text-gray-900 text-[10px] font-bold px-2.5 py-1 rounded-full shadow-md flex items-center gap-1.5 backdrop-blur-xs">
                            <ZoomIn className="w-3 h-3 text-purple-700" />
                            Click to Enlarge
                          </span>
                        </div>
                      </div>
                      {isEditing && (
                        <input
                          type="file"
                          accept="image/*,.heic,.heif"
                          onChange={e => handleEditImageChange(e, 'thermal')}
                          className="text-[10px] text-gray-500 file:mr-3 file:py-1 file:px-2.5 file:rounded-md file:border-0 file:text-[10px] file:font-bold file:bg-purple-50 file:text-purple-700 hover:file:bg-purple-100 animate-fadeIn mt-1.5"
                        />
                      )}
                    </div>

                    {/* Satellite Location Block */}
                    {(() => {
                      const mapLat = editLat ? (parseFloat(editLat) || 13.7563) : (selectedAsset?.gps?.lat || 13.7563);
                      const mapLng = editLng ? (parseFloat(editLng) || 100.5018) : (selectedAsset?.gps?.lng || 100.5018);
                      const satelliteUrl = `/api/map-image?lat=${mapLat}&lng=${mapLng}`;
                      const fallbackUrl = `https://services.arcgisonline.com/arcgis/rest/services/World_Imagery/MapServer/export?bbox=${mapLng - 0.003},${mapLat - 0.002},${mapLng + 0.003},${mapLat + 0.002}&bboxSR=4326&size=1000,600&format=png&f=image`;
                      return (
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between">
                            <div className="flex items-center gap-1.5">
                              {renderFieldLabel('Equipment Satellite Location', 'gps')}
                            </div>
                            <a 
                              href={`https://www.google.com/maps/search/?api=1&query=${mapLat},${mapLng}`} 
                              target="_blank" 
                              rel="noopener noreferrer"
                              className="text-[9px] font-bold text-purple-700 hover:text-purple-900 flex items-center gap-1 hover:underline"
                              title="Open location in Google Maps"
                            >
                              <ExternalLink className="w-2.5 h-2.5" />
                              <span>Open Maps</span>
                            </a>
                          </div>
                          <div 
                            onClick={() => {
                              setEnlargedImage({
                                url: satelliteUrl,
                                fallbackUrl,
                                title: 'Equipment Satellite Location',
                                subtitle: `Coordinates: ${mapLat.toFixed(5)}, ${mapLng.toFixed(5)} • ${selectedAsset.substationName || selectedAsset.city || ''}`,
                                type: 'satellite',
                                externalUrl: `https://www.google.com/maps/search/?api=1&query=${mapLat},${mapLng}`
                              });
                            }}
                            className={`rounded-lg overflow-hidden bg-white p-1 relative group transition-all cursor-pointer ${
                              highlightedFields.has('gps')
                                ? 'border-2 border-amber-500 ring-2 ring-indigo-500/40 edited-photo-box'
                                : 'border border-gray-200 hover:border-purple-400 hover:shadow-md'
                            }`}
                            title="Click to view larger satellite image"
                          >
                            <img
                              src={satelliteUrl}
                              alt="Equipment Satellite Location"
                              referrerPolicy="no-referrer"
                              onError={(e) => {
                                const target = e.currentTarget;
                                const fallbackUrlSmall = `https://services.arcgisonline.com/arcgis/rest/services/World_Imagery/MapServer/export?bbox=${mapLng - 0.002},${mapLat - 0.001},${mapLng + 0.002},${mapLat + 0.001}&bboxSR=4326&size=600,300&format=png&f=image`;
                                if (target.src !== fallbackUrlSmall) {
                                  target.src = fallbackUrlSmall;
                                }
                              }}
                              className="w-full h-32 object-cover rounded-md group-hover:scale-[1.02] transition-transform duration-200"
                            />
                            <div className="absolute inset-1 rounded-md bg-slate-900/0 group-hover:bg-slate-900/40 transition-colors flex items-center justify-center opacity-0 group-hover:opacity-100 z-10">
                              <span className="bg-white/95 text-gray-900 text-[10px] font-bold px-2.5 py-1 rounded-full shadow-md flex items-center gap-1.5 backdrop-blur-xs">
                                <ZoomIn className="w-3 h-3 text-purple-700" />
                                Click to Enlarge
                              </span>
                            </div>
                            <div className="absolute bottom-2 left-2 bg-slate-900/80 backdrop-blur-xs text-white text-[9px] font-mono px-2 py-0.5 rounded-md flex items-center gap-1 shadow-xs z-10">
                              <MapPin className="w-2.5 h-2.5 text-purple-400 shrink-0" />
                              <span>{mapLat.toFixed(5)}, {mapLng.toFixed(5)}</span>
                            </div>
                          </div>
                        </div>
                      );
                    })()}

                    {/* Quick Asset Summary Card */}
                    <div className="bg-white border border-purple-100 rounded-xl p-3.5 space-y-2 shadow-xs">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-black text-purple-900 uppercase">Asset Health Status</span>
                        <span className={`text-[10px] font-black px-2 py-0.5 rounded-full ${
                          selectedAsset.healthStatus === 'Green' ? 'bg-emerald-100 text-emerald-800' :
                          selectedAsset.healthStatus === 'Yellow' ? 'bg-amber-100 text-amber-800' :
                          selectedAsset.healthStatus === 'Orange' ? 'bg-orange-100 text-orange-800' :
                          'bg-red-100 text-red-800'
                        }`}>
                          {selectedAsset.healthStatus} ({selectedAsset.healthScore}%)
                        </span>
                      </div>

                      <div className="text-[10px] space-y-1 text-gray-600 border-t border-gray-100 pt-2">
                        <div className="flex justify-between">
                          <span className="font-medium text-gray-400">Registration Method:</span>
                          <span className={`font-bold font-mono ${isSelectedAssetZmme020 ? 'text-teal-800' : 'text-purple-900'}`}>
                            {editRegistrationMethod}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="font-medium text-gray-400">Registered By:</span>
                          <span className="font-bold text-gray-800">{selectedAsset.operatorName || 'System'}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="font-medium text-gray-400">Recorded Value:</span>
                          <span className="font-bold text-emerald-700 font-mono">{editAssetValue || selectedAsset.assetValue || 'N/A'}</span>
                        </div>
                        <div className="flex justify-between items-center pt-1 border-t border-gray-100">
                          <span className="font-medium text-gray-400">Asset QR Tag:</span>
                          <button
                            type="button"
                            onClick={() => {
                              setQrAsset(selectedAsset);
                              setShowQRModal(true);
                            }}
                            className="text-purple-700 hover:text-purple-900 font-black flex items-center gap-1 cursor-pointer hover:underline"
                          >
                            <QrCode className="w-3.5 h-3.5" />
                            <span>View QR Code</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

              </div>

              {/* AI Recommendation Panel Insert */}
              {aiRecommendation && (
                <div className="bg-gradient-to-br from-purple-50 to-white border border-purple-100 rounded-xl p-5 mt-4 space-y-3" id="ai-advisory-panel">
                  <div className="flex items-center gap-2">
                    <Sparkles className="w-5 h-5 text-purple-700 animate-pulse" />
                    <span className="text-xs font-black text-purple-900 uppercase tracking-wider">AI Diagnostic Guidance Advisor</span>
                  </div>
                  
                  <div className="bg-white/80 border border-purple-50 rounded-lg p-4">
                    <MarkdownAdvisory content={aiRecommendation} />
                  </div>
                </div>
              )}

              {/* Inline ZMME020 Validation Notice */}
              {isEditing && zmmeValidationError && (
                <div className="bg-red-50 border border-red-300 rounded-xl px-4 py-3 flex items-start gap-2.5 text-xs text-red-800 font-semibold">
                  <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  <span>{zmmeValidationError}</span>
                </div>
              )}

              {/* Card Footer Actions */}
              <div className="border-t border-gray-100 pt-5 flex flex-wrap justify-end gap-3 mt-4">
                {!isEditing && canUserUploadOrEdit(user) && (
                  <button
                    type="button"
                    id="delete-asset-btn"
                    onClick={() => setShowDeleteConfirmModal(true)}
                    disabled={deletingAsset || saving}
                    className="bg-red-600 hover:bg-red-700 text-white px-5 py-2 rounded-xl text-xs font-black transition-all flex items-center gap-1.5 cursor-pointer shadow-md disabled:bg-red-600/50 animate-fadeIn"
                  >
                    {deletingAsset ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                    Delete Asset
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    if (isEditing) {
                      selectAsset(selectedAsset);
                      setIsEditing(false);
                    } else {
                      setSelectedAsset(null);
                    }
                  }}
                  className="bg-gray-100 hover:bg-gray-200 text-gray-700 px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer"
                >
                  {isEditing ? 'Cancel Edit' : 'Close'}
                </button>
                {isEditing ? (
                  <button
                    type="button"
                    onClick={() => {
                      if (isSelectedAssetZmme020) {
                        const issues: string[] = [];
                        if (!editMaterialCode.trim()) {
                          issues.push('Material Code (Col AK) is required for ZMME020 assets.');
                        }
                        const sapCheck = validateSapBrandAndModel(editManufacturer, editModel);
                        if (!sapCheck.validBrand && sapCheck.brandError) issues.push(sapCheck.brandError);
                        if (!sapCheck.validModel && sapCheck.modelError) issues.push(sapCheck.modelError);
                        if (issues.length > 0) {
                          setZmmeValidationError(issues.join(' '));
                          return;
                        }
                      }
                      setZmmeValidationError(null);
                      setShowSaveChoiceModal(true);
                    }}
                    disabled={saving}
                    className="bg-purple-900 hover:bg-purple-950 text-white px-5 py-2 rounded-xl text-xs font-black transition-all flex items-center gap-1.5 cursor-pointer shadow-md disabled:bg-purple-800/50 animate-fadeIn"
                  >
                    {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                    Save Asset Changes
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => exportAssetToPDF(selectedAsset!)}
                      className="bg-emerald-700 hover:bg-emerald-800 text-white px-5 py-2 rounded-xl text-xs font-black transition-all flex items-center gap-1.5 cursor-pointer shadow-md animate-fadeIn"
                    >
                      <FileText className="w-4 h-4" />
                      Generate Field PDF
                    </button>
                    {canUserUploadOrEdit(user) ? (
                      <button
                        type="button"
                        onClick={() => setIsEditing(true)}
                        className="bg-purple-900 hover:bg-purple-950 text-white px-5 py-2 rounded-xl text-xs font-black transition-all flex items-center gap-1.5 cursor-pointer shadow-md animate-fadeIn"
                      >
                        <Edit className="w-4 h-4" />
                        Edit Data
                      </button>
                    ) : (
                      <span
                        className="bg-amber-50 border border-amber-200 text-amber-800 px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5"
                        title="View-Only: Only Admin-approved registered users can edit assets or upload files"
                      >
                        View-Only Access
                      </span>
                    )}
                  </>
                )}
              </div>

            </div>
          </div>

          {/* ADMIN & MANAGER ENGINEERING DIAGNOSTICS */}
          {(user.role === 'Admin' || user.role === 'Manager') && (
            <div className="bg-white rounded-xl border border-slate-200 p-6 space-y-6 mt-6" id="admin-diagnostics-card">
              
              {/* Suite Top Navigation Header & Executive PDF */}
              <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center border-b border-slate-200 pb-4 gap-4">
                <div>
                  <div className="text-[11px] font-bold text-purple-800 uppercase tracking-wider">
                    Admin Advanced Diagnostic Suite · Submit Log Wizard Pages 2–5
                  </div>
                  <h3 className="text-lg font-bold text-slate-900 tracking-tight mt-0.5">
                    {adminSuitePage === 'wizard_telemetry'
                      ? 'Page 1: Engineering Telemetry & Visual Capture (Wizard Steps 2–3)'
                      : adminSuitePage === 'online_prpd'
                      ? 'Page 2: Online HFCT PRPD Pattern Diagnostics (Wizard Step 4)'
                      : adminSuitePage === 'offline_pd'
                      ? 'Page 3: Offline PD, Tan Delta & 3×3 Risk Matrix (Wizard Step 5)'
                      : 'Page 4: Parameter Trends & PRPD Pattern Changing Analysis'}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {adminSuitePage === 'wizard_telemetry' &&
                      'Direct field telemetry from Submit Log Step 2 (load, sheath, temperature, PD, insulation, tan delta) and Step 3 (visual & thermal captures).'}
                    {adminSuitePage === 'online_prpd' &&
                      'Online HFCT PRPD captures, amplitude (mV/pC), pulse repetition rate (pps), phase range, defect class, and severity across records.'}
                    {adminSuitePage === 'offline_pd' &&
                      'Offline VLF Time Domain Reflectometry localization, 3-stage Tan Delta IEEE 400.2-2024 criteria, and 3×3 failure risk matrix.'}
                    {adminSuitePage === 'trends_growth' &&
                      'Chronological parameter trends (load current, PD amplitude, PD pulse rate) and record-over-record PRPD growth quantification.'}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleDownloadExecutivePDF}
                    disabled={generatingPDF}
                    className="bg-purple-900 text-white hover:bg-purple-950 disabled:bg-purple-800/50 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {generatingPDF ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FilePenLine className="w-3.5 h-3.5" />}
                    <span>Executive Summary PDF</span>
                  </button>
                </div>
              </div>

              {/* Suite Top 4-Page Selector */}
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2 p-1.5 bg-slate-100 rounded-xl border border-slate-200">
                <button
                  type="button"
                  onClick={() => setAdminSuitePage('wizard_telemetry')}
                  className={`py-2.5 px-3 rounded-lg text-xs font-semibold transition-all cursor-pointer flex items-center justify-center gap-2 whitespace-nowrap ${
                    adminSuitePage === 'wizard_telemetry'
                      ? 'bg-white text-purple-900 shadow-xs border border-slate-200'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
                  }`}
                >
                  <Database className="w-4 h-4 text-purple-700 shrink-0" />
                  <span>Page 1: Telemetry & Visual (2–3)</span>
                </button>

                <button
                  type="button"
                  onClick={() => setAdminSuitePage('online_prpd')}
                  className={`py-2.5 px-3 rounded-lg text-xs font-semibold transition-all cursor-pointer flex items-center justify-center gap-2 whitespace-nowrap ${
                    adminSuitePage === 'online_prpd'
                      ? 'bg-white text-purple-900 shadow-xs border border-slate-200'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
                  }`}
                >
                  <Activity className="w-4 h-4 text-indigo-600 shrink-0" />
                  <span>Page 2: Online PRPD (Step 4)</span>
                </button>

                <button
                  type="button"
                  onClick={() => setAdminSuitePage('offline_pd')}
                  className={`py-2.5 px-3 rounded-lg text-xs font-semibold transition-all cursor-pointer flex items-center justify-center gap-2 whitespace-nowrap ${
                    adminSuitePage === 'offline_pd'
                      ? 'bg-white text-purple-900 shadow-xs border border-slate-200'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
                  }`}
                >
                  <FileText className="w-4 h-4 text-red-600 shrink-0" />
                  <span>Page 3: Offline PD & TD (Step 5)</span>
                </button>

                <button
                  type="button"
                  onClick={() => setAdminSuitePage('trends_growth')}
                  className={`py-2.5 px-3 rounded-lg text-xs font-semibold transition-all cursor-pointer flex items-center justify-center gap-2 whitespace-nowrap ${
                    adminSuitePage === 'trends_growth'
                      ? 'bg-white text-purple-900 shadow-xs border border-slate-200'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
                  }`}
                >
                  <TrendingUp className="w-4 h-4 text-fuchsia-700 shrink-0" />
                  <span>Page 4: Trends & PRPD Growth</span>
                </button>
              </div>

              {/* PAGE 1: WIZARD STEPS 2-3 TELEMETRY & VISUAL */}
              {adminSuitePage === 'wizard_telemetry' && (
                <WizardTelemetryOverview
                  asset={selectedAsset}
                  history={selectedAssetHistory}
                />
              )}

              {/* PAGE 2: ONLINE HFCT PRPD PATTERN DIAGNOSTICS (WIZARD STEP 4) */}
              {adminSuitePage === 'online_prpd' && (
                <OnlinePrpdDiagnostics
                  asset={selectedAsset}
                  history={selectedAssetHistory}
                  googleToken={googleToken || undefined}
                  spreadsheetId={spreadsheetId || undefined}
                  driveFolderId={folderId || undefined}
                />
              )}

              {/* PAGE 3: OFFLINE CABLE PD & 3X3 RISK MATRIX (WIZARD STEP 5) */}
              {adminSuitePage === 'offline_pd' && (
                <OfflinePdDiagnostics
                  asset={selectedAsset}
                  history={selectedAssetHistory}
                />
              )}

              {/* PAGE 4: PARAMETER TRENDS & PRPD PATTERN CHANGING ANALYSIS */}
              {adminSuitePage === 'trends_growth' && (
                <DiagnosticTrendsAndPrpdGrowth
                  asset={selectedAsset}
                  history={selectedAssetHistory}
                />
              )}

              {/* Unified Suite Metadata Footer */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-3 border-t border-slate-200 text-[11px] text-slate-600">
                <div className="flex flex-wrap items-center gap-2 font-mono">
                  <span className="font-semibold text-slate-800">{selectedAsset.equipmentId}</span>
                  <span>·</span>
                  <span>{diagnosticTimeline.length} Recorded {diagnosticTimeline.length === 1 ? 'Inspection' : 'Inspections'}</span>
                  <span>·</span>
                  <span>PRPD Growth: {prpdGrowthSummary.statusLabel}</span>
                </div>
                <span className="text-slate-500">
                  Read-only diagnostic view · Submit new inspections via Submit Log (Pages 2–5)
                </span>
              </div>

            </div>
          )}

        </div>
      ) : (
        /* Empty / Instructions State */
        <div className="bg-white rounded-2xl border border-gray-100 py-16 px-6 text-center shadow-xs" id="empty-database-view">
          <Database className="w-12 h-12 text-gray-300 mx-auto mb-4 stroke-1" />
          <h4 className="text-xs font-black text-gray-400 uppercase tracking-widest">
            Pending Query Lookup
          </h4>
          <p className="text-xs text-gray-500 max-w-sm mx-auto mt-2">
            Configure your area coverage, set search parameters (PEA Number, Equipment Number ADS, or Account Asset Number (AA)), and click **Show Detail** to pull engineering logs from Google Sheets.
          </p>
        </div>
      )}

      {/* --- MODAL 1: NO EQUIPMENT POPUP DIALOG --- */}
      {showNoNoEquipmentPopup()}

      {/* --- MODAL 2: SAVE CHOICE MODAL DIALOG --- */}
      {showSaveChoiceDialog()}

      {/* --- MODAL 2B: DELETE ASSET CONFIRMATION DIALOG --- */}
      {showDeleteConfirmDialog()}

      {/* --- MODAL 3: QR CODE TAG MODAL --- */}
      {showQRModal && qrAsset && (
        <AssetQRCodeModal 
          asset={qrAsset} 
          onClose={() => {
            setShowQRModal(false);
            setQrAsset(null);
          }} 
        />
      )}

      {/* --- MODAL 4: QR CODE SCANNER MODAL --- */}
      {showScannerModal && (
        <QRScannerModal 
          onClose={() => setShowScannerModal(false)}
          onScanSuccess={(scannedEqId) => {
            setSearchType('Equipment ID');
            setSearchValue(scannedEqId);
            const match = latestAssets.find(a => 
              a.equipmentId?.toLowerCase() === scannedEqId.toLowerCase() ||
              a.peaNumber?.toLowerCase() === scannedEqId.toLowerCase() ||
              a.assetNumber?.toLowerCase() === scannedEqId.toLowerCase() ||
              a.adsNumber?.toLowerCase() === scannedEqId.toLowerCase()
            );
            if (match) {
              selectAsset(match);
            } else {
              handleSearch();
            }
          }}
        />
      )}

      {/* --- MODAL 5: DIAGNOSTIC & PD DATA EDIT MODAL --- */}
      {selectedAsset && (
        <DiagnosticEditModal
          asset={selectedAsset}
          isOpen={showDiagnosticEditModal}
          activeSection={diagnosticEditSection}
          onClose={() => setShowDiagnosticEditModal(false)}
          onSaveSuccess={async (updatedAsset) => {
            setSelectedAsset(updatedAsset);
            const currentList = allAssets && allAssets.length > 0 ? allAssets : latestAssets;
            const eqCount = currentList.filter(a => a.equipmentId === updatedAsset.equipmentId).length;
            const updatedAllAssets = currentList.map(a => {
              if (a.equipmentId !== updatedAsset.equipmentId) return a;
              const matchesSpecificRevision =
                (a.number === selectedAsset.number && a.timestamp === selectedAsset.timestamp) ||
                eqCount <= 1;
              return matchesSpecificRevision ? updatedAsset : a;
            });
            setAllAssets(updatedAllAssets);
            try {
              await saveCentralAssetsCache(updatedAllAssets, true);
            } catch (e) {
              console.warn("Save central assets cache warning:", e);
            }
            safeSetLocalStorage('pea_central_assets_backup', JSON.stringify(updatedAllAssets));
            safeSetLocalStorage('registered_assets', JSON.stringify(updatedAllAssets));
            safeSetLocalStorage('local_cable_assets', JSON.stringify(updatedAllAssets));
            if (onRefresh) {
              onRefresh();
            }
          }}
          googleToken={googleToken || undefined}
          spreadsheetId={spreadsheetId || undefined}
          driveFolderId={folderId || undefined}
        />
      )}
      </>
      )}

      {/* Registration Progress Popup */}
      <RegistrationProgressModal
        isOpen={progressModal.isOpen}
        title={progressModal.title}
        currentStepMessage={progressModal.stepMessage}
        progressPercent={progressModal.percent}
        isError={progressModal.isError}
        errorMessage={progressModal.errorMessage}
        isComplete={progressModal.isComplete}
        onClose={() => setProgressModal(prev => ({ ...prev, isOpen: false }))}
      />

      {/* --- TOPIC 3: ENLARGED PICTURE LIGHTBOX MODAL --- */}
      {enlargedImage && (
        <div 
          id="enlarged-picture-lightbox"
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6 transition-opacity duration-200 cursor-pointer"
          onClick={() => setEnlargedImage(null)}
        >
          <div 
            className="relative bg-slate-900 border border-slate-700/80 rounded-2xl shadow-2xl max-w-5xl w-full max-h-[92vh] flex flex-col overflow-hidden cursor-default"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="flex items-center justify-between px-5 py-3.5 bg-slate-800/90 border-b border-slate-700/80">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-purple-500/20 border border-purple-400/30 flex items-center justify-center text-purple-300 shrink-0">
                  {enlargedImage.type === 'thermal' ? <Activity className="w-4 h-4" /> :
                   enlargedImage.type === 'satellite' ? <MapPin className="w-4 h-4" /> :
                   <Camera className="w-4 h-4" />}
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-black text-white tracking-wide truncate">
                    {enlargedImage.title}
                  </h3>
                  {enlargedImage.subtitle && (
                    <p className="text-[11px] text-slate-400 font-medium truncate">
                      {enlargedImage.subtitle}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {enlargedImage.externalUrl && (
                  <a
                    href={enlargedImage.externalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="p-1.5 text-slate-300 hover:text-white hover:bg-slate-700/60 rounded-lg transition-colors flex items-center gap-1 text-xs font-semibold"
                    title="Open full-size in new tab"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Open External</span>
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => setEnlargedImage(null)}
                  className="p-1.5 text-slate-400 hover:text-white hover:bg-rose-500/20 hover:text-rose-400 rounded-lg transition-colors cursor-pointer"
                  title="Close (or click outside)"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Modal Image Body */}
            <div className="flex-1 bg-black/75 p-3 sm:p-6 flex items-center justify-center overflow-auto min-h-[260px] max-h-[72vh]">
              <img
                src={enlargedImage.url}
                alt={enlargedImage.title}
                referrerPolicy="no-referrer"
                onError={(e) => {
                  if (enlargedImage.fallbackUrl && e.currentTarget.src !== enlargedImage.fallbackUrl) {
                    e.currentTarget.src = enlargedImage.fallbackUrl;
                  }
                }}
                className="max-h-[68vh] max-w-full w-auto object-contain rounded-lg shadow-2xl transition-all"
              />
            </div>

            {/* Modal Footer */}
            <div className="px-5 py-2.5 bg-slate-900 border-t border-slate-800 flex items-center justify-between text-[11px] text-slate-400">
              <span className="font-mono text-slate-300 truncate max-w-[200px] sm:max-w-md">
                {selectedAsset?.equipmentId || selectedAsset?.peaNumber || 'Asset Record'}
              </span>
              <span className="text-slate-400 flex items-center gap-1.5 text-[10px] shrink-0">
                Click outside this dialog or press <kbd className="px-1.5 py-0.5 bg-slate-800 border border-slate-700 rounded text-[9px] text-slate-300 font-mono">ESC</kbd> to exit
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );

  // Modal 1 helper function
  function showNoNoEquipmentPopup() {
    if (!showNoEquipmentPopup) return null;
    return (
      <div className="fixed inset-0 bg-black/45 z-50 flex items-center justify-center p-4 backdrop-blur-xs animate-fade-in">
        <div className="bg-white rounded-2xl border border-gray-100 shadow-2xl max-w-sm w-full p-6 text-center space-y-4">
          <div className="w-12 h-12 rounded-full bg-red-50 text-red-600 flex items-center justify-center mx-auto">
            <AlertCircle className="w-6 h-6" />
          </div>
          
          <div className="space-y-1">
            <h3 className="text-sm font-black text-gray-900 uppercase">Search Alert</h3>
            <p className="text-xs text-gray-500">
              No equipment found in database matching your selection and search query.
            </p>
          </div>

          <button
            onClick={() => setShowNoEquipmentPopup(false)}
            className="w-full bg-gray-900 hover:bg-gray-950 text-white py-2 rounded-xl text-xs font-bold transition-all cursor-pointer"
          >
            Acknowledge
          </button>
        </div>
      </div>
    );
  }

  // Modal 2 helper function
  function showSaveChoiceDialog() {
    if (!showSaveChoiceModal || !selectedAsset) return null;
    return (
      <div className="fixed inset-0 bg-black/45 z-50 flex items-center justify-center p-4 backdrop-blur-xs animate-fade-in">
        <div className="bg-white rounded-2xl border border-gray-100 shadow-2xl max-w-md w-full p-6 space-y-5">
          <div className="flex justify-between items-start">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-lg bg-purple-50 text-purple-700 flex items-center justify-center">
                <FilePenLine className="w-4 h-4" />
              </div>
              <h3 className="text-xs font-black text-gray-900 uppercase tracking-wider">
                Save Changes: Choose Revision Mode
              </h3>
            </div>
            <button
              onClick={() => setShowSaveChoiceModal(false)}
              className="text-gray-400 hover:text-gray-600 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <p className="text-xs text-gray-600 leading-relaxed">
            Would you like to save your edits as a <strong>new revision</strong> or <strong>overwrite the latest version</strong> in Google Sheets?
          </p>

          <div className="space-y-3">
            {/* Choice A: Save as New Revision (Append + Timestamped Subfolder) */}
            <button
              onClick={handleSaveAsNewRecord}
              className="w-full text-left bg-purple-50 hover:bg-purple-100 border border-purple-200 p-4 rounded-xl space-y-1 transition-all flex flex-col cursor-pointer"
            >
              <span className="text-xs font-black text-purple-900 uppercase tracking-tight flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-yellow-500" />
                Save as New Revision
              </span>
              <span className="text-[10px] text-purple-700 leading-normal">
                Keeps all prior versions intact and appends a new latest inspection row under <strong>{selectedAsset.equipmentId}</strong> logged by <strong>{user.name}</strong>. Newly uploaded photos are stored in a new timestamped subfolder ({selectedAsset.equipmentId}_YYYY-MM-DD_HH-mm-ss).
              </span>
            </button>

            {/* Choice B: Overwrite Latest Version (Modify Existing Latest Row) */}
            <button
              onClick={handleSaveOverwrite}
              className="w-full text-left bg-gray-50 hover:bg-gray-100 border border-gray-200 p-4 rounded-xl space-y-1 transition-all flex flex-col cursor-pointer"
            >
              <span className="text-xs font-black text-gray-900 uppercase tracking-tight flex items-center gap-1.5">
                <Check className="w-3.5 h-3.5 text-emerald-600" />
                Overwrite Latest Version
              </span>
              <span className="text-[10px] text-gray-600 leading-normal">
                Updates the current latest record row directly in Google Sheets without adding a new revision entry or creating a new timestamped subfolder.
              </span>
            </button>
          </div>

          <div className="flex justify-end pt-2">
            <button
              onClick={() => setShowSaveChoiceModal(false)}
              className="bg-gray-100 hover:bg-gray-200 text-gray-700 px-4 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Modal 2B helper function: Delete Asset Confirmation
  function showDeleteConfirmDialog() {
    if (!showDeleteConfirmModal || !selectedAsset) return null;
    const revCount = Math.max(1, selectedAssetHistory.length);
    return (
      <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4 backdrop-blur-xs animate-fade-in">
        <div className="bg-white rounded-2xl border border-red-100 shadow-2xl max-w-md w-full p-6 space-y-5">
          <div className="flex justify-between items-start">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-red-50 border border-red-200 text-red-600 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-xs font-black text-red-700 uppercase tracking-wider">
                  Delete Asset Permanently
                </h3>
                <p className="text-[11px] text-gray-500 font-medium">
                  This action cannot be undone.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowDeleteConfirmModal(false)}
              className="text-gray-400 hover:text-gray-600 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="bg-red-50/70 border border-red-200/80 rounded-xl p-3.5 space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-gray-600">Equipment ID</span>
              <span className="font-mono font-black text-gray-900">{selectedAsset.equipmentId}</span>
            </div>
            {selectedAsset.peaNumber && (
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-gray-600">PEA Number</span>
                <span className="font-mono font-semibold text-gray-800">{selectedAsset.peaNumber}</span>
              </div>
            )}
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-gray-600">Area / City</span>
              <span className="font-semibold text-gray-800">
                {getAssetArea(selectedAsset)} · {selectedAsset.city || 'Unassigned'}
              </span>
            </div>
          </div>

          <div className="text-xs text-gray-600 leading-relaxed space-y-2">
            <p className="font-semibold text-gray-800">Confirming deletion will permanently erase:</p>
            <ul className="list-disc pl-4 space-y-1 text-[11px] text-gray-600">
              <li>
                All <strong>{revCount}</strong> record revision(s) for <strong>{selectedAsset.equipmentId}</strong> across every tab of the regional Google Sheet (<em>General Information</em>, <em>Engineering Information</em>, <em>Visual &amp; Thermal Images</em>, and <em>PD &amp; Diagnostic Data</em>).
              </li>
              <li>
                All Google Drive folders, timestamped subfolders, uploaded images, and PDF reports assigned to <strong>{selectedAsset.equipmentId}</strong>.
              </li>
            </ul>
          </div>

          <div className="flex justify-end gap-2.5 pt-2 border-t border-gray-100">
            <button
              type="button"
              onClick={() => setShowDeleteConfirmModal(false)}
              className="bg-gray-100 hover:bg-gray-200 text-gray-700 px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              id="confirm-delete-asset-btn"
              onClick={handleConfirmDeleteAsset}
              disabled={deletingAsset}
              className="bg-red-600 hover:bg-red-700 text-white px-4 py-2 rounded-xl text-xs font-black transition-all flex items-center gap-1.5 shadow-md cursor-pointer disabled:opacity-50"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Delete Asset Permanently
            </button>
          </div>
        </div>
      </div>
    );
  }
}

// Custom simple Markdown formatting component to avoid npm installation
function MarkdownAdvisory({ content }: { content: string }) {
  const lines = content.split('\n');
  return (
    <div className="space-y-3 font-sans text-xs text-gray-700 leading-relaxed">
      {lines.map((line, idx) => {
        const trimmed = line.trim();
        if (trimmed.startsWith('# ')) {
          return <h2 key={idx} className="text-sm font-black text-purple-900 border-b border-purple-100 pb-1 mt-4">{trimmed.replace('# ', '')}</h2>;
        }
        if (trimmed.startsWith('## ')) {
          return <h3 key={idx} className="text-xs font-black text-purple-800 mt-3">{trimmed.replace('## ', '')}</h3>;
        }
        if (trimmed.startsWith('### ')) {
          return <h4 key={idx} className="text-xs font-black text-purple-700 mt-2">{trimmed.replace('### ', '')}</h4>;
        }
        if (trimmed.startsWith('* ') || trimmed.startsWith('- ')) {
          return (
            <li key={idx} className="ml-4 list-disc text-gray-600 mt-1">
              {parseBold(trimmed.substring(2))}
            </li>
          );
        }
        if (/^\d+\./.test(trimmed)) {
          const match = trimmed.match(/^(\d+)\.\s*(.*)/);
          return (
            <div key={idx} className="ml-4 flex gap-1.5 mt-1 text-gray-600">
              <span className="font-bold text-purple-700">{match?.[1]}.</span>
              <span>{parseBold(match?.[2] || '')}</span>
            </div>
          );
        }
        if (trimmed === '') {
          return <div key={idx} className="h-2" />;
        }
        return <p key={idx} className="text-gray-600">{parseBold(trimmed)}</p>;
      })}
    </div>
  );
}

function parseBold(text: string) {
  const parts = text.split(/(\*\*.*?\*\*|\`.*?\`)/);
  return parts.map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return <strong key={i} className="font-bold text-gray-900">{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return <code key={i} className="bg-purple-50 border border-purple-100 px-1 py-0.5 rounded font-mono text-[10px] text-purple-800">{part.slice(1, -1)}</code>;
    }
    return part;
  });
}
