import React, { useState, useMemo, useEffect } from 'react';
import { CableAsset, EquipmentType, LocationType, PEAUser } from '../types';
import { getBangkokTimestamp } from '../utils/dateUtils';
import { 
  PEA_AREAS, 
  PEA_AREA_NAMES, 
  PEA_AREA_CITIES,
  EQUIPMENT_TYPES, 
  ALL_EQUIPMENT_TYPES,
  VOLTAGE_LEVELS,
  getEquipmentTypeAbbreviation,
  getPeaProtocolSpec,
  getManufacturersForEquipmentType,
  getDefaultCountryForManufacturer,
  COUNTRIES_OF_ORIGIN,
  generateEquipmentId,
  getEquipmentConditionPrefix,
  getLatestEquipmentRunningNumber,
  getDefaultClassForEquipmentType,
  normalizeVoltageLevel,
  normalizeEquipmentType,
  normalizeLocationType,
  normalizeCity,
  normalizeInstallationDate,
  getAssetArea,
  VALID_CSV_LOCATION_TYPES,
  VALID_CSV_PRODUCTION_MONTHS,
  VALID_CSV_GREGORIAN_YEARS,
  validateCsvPeaArea,
  validateCsvVoltageLevel,
  validateCsvLocationType,
  validateAndTransformCsvGps,
  validateCsvCityForArea,
  validateCsvProductionMonth,
  validateAndTransformCsvRegistrationYear,
  validateAndTransformCsvInstallationDate,
  evaluateCsvRecordIntegrity,
  PHASE_OPTIONS,
  normalizePhaseValue
} from '../utils/peaData';
import { 
  ShieldAlert, 
  CheckCircle, 
  AlertTriangle, 
  UploadCloud, 
  FileText, 
  FileSpreadsheet, 
  Play, 
  Trash2, 
  Edit, 
  Save, 
  X, 
  XCircle,
  Sparkles, 
  Lock,
  RefreshCw,
  Search,
  PlusCircle,
  Copy,
  Database,
  Download,
  Loader2,
  ShieldCheck
} from 'lucide-react';
import { 
  updateSheetRow, 
  fetchSheetsRowIndices, 
  autoDiscoverAndSync, 
  fetchSheetsData, 
  fetchFastRegionalIdentifiers,
  invalidateFastRegionalIdentifierCache,
  appendGeneralRow, 
  appendEngineeringRow, 
  appendVisualRow, 
  appendGeneralRowsBatch, 
  appendEngineeringRowsBatch, 
  appendVisualRowsBatch, 
  fetchLastSheetNumber, 
  getMasterSpreadsheetsMap, 
  batchUpdateSheetRows, 
  getEffectiveGoogleToken,
  ensureZmme020ColumnsInAll12Sheets
} from '../utils/googleSheets';
import { saveCentralAssetsCache, sendAdminNotification } from '../utils/firestore';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, Cell } from 'recharts';
import { ChevronDown, Layers, CheckCircle2, ArrowLeftRight } from 'lucide-react';
import { RegistrationProgressModal } from './RegistrationProgressModal';
import { CsvDuplicateConflictModal, CsvDuplicateConflict } from './CsvDuplicateConflictModal';
import { SapBrandModelPicker } from './SapBrandModelPicker';
import { logAssetActivity } from '../utils/auditLogger';
import { canUserRegisterAssets } from '../utils/userManagement';
import {
  validateSapBrandAndModel,
  resolveSapBrand,
  resolveSapModelForBrand,
  SAP_DEFAULT_MODEL_THAI
} from '../utils/sapBrandModelLibrary';
import {
  RegistrationModeKey,
  REG_METHOD_ZPMC001,
  REG_METHOD_ZMME020,
  normalizeRegistrationMethod,
  isZmme020Method,
  modeKeyToMethodLabel,
  resolveZmme020WarrantyDates,
  detectCsvTemplateOrigin,
  CsvOriginDetectionResult,
  extractCanonicalCsvRow,
  buildZmme020TemplateCsvString,
  buildZmme020UpdatedCsvString,
  buildZmme020SapTxtContent,
  encodeWindows874Ansi,
  normalizeCountryToFullName,
  normalizeCountryToIso2
} from '../utils/zmme020Utils';

interface AdminRegistrationSuiteProps {
  assets: CableAsset[];
  googleToken: string | null;
  spreadsheetId: string | null;
  spreadsheetIds: string[];
  onRefresh: () => void;
  user?: PEAUser | null;
}

export default function AdminRegistrationSuite({
  assets,
  googleToken,
  spreadsheetId,
  spreadsheetIds,
  onRefresh,
  user
}: AdminRegistrationSuiteProps) {
  const activeToken = getEffectiveGoogleToken(googleToken);

  // Navigation Tabs within Registration Suite
  const [activeSubTab, setActiveSubTab] = useState<'register' | 'integrity'>('register');

  // Dual Registration Mode State (Option 1: ZPMC001 Without SerData | Option 2: ZMME020 With SerData)
  const [registrationMode, setRegistrationMode] = useState<RegistrationModeKey>('ZPMC001');
  const [showRegistrationModeModal, setShowRegistrationModeModal] = useState<boolean>(true);
  const [detectedCsvOrigin, setDetectedCsvOrigin] = useState<CsvOriginDetectionResult | null>(null);
  const [csvSerDataRows, setCsvSerDataRows] = useState<Array<{
    registrationMethod: string;
    materialCode: string;
    batch: string;
    poNumber: string;
    poItem: string;
    maintenanceArea: string;
    warrantyUpdateIndicator: string;
    warrantyStartDate: string;
    warrantyEndDate: string;
  }>>([]);
  const [isSyncingZmme020Schema, setIsSyncingZmme020Schema] = useState<boolean>(false);
  const [schemaSyncBanner, setSchemaSyncBanner] = useState<string | null>(null);

  const isZmme020Active = registrationMode === 'ZMME020';

  const evaluateZmme020RowValidation = (rec: any) => {
    const activeZmme = isZmme020Active || isZmme020Method(rec?.registrationMethod);
    if (!activeZmme) {
      return {
        hasErrors: false,
        errorCount: 0,
        materialCodeError: undefined as string | undefined,
        brandError: undefined as string | undefined,
        modelError: undefined as string | undefined
      };
    }
    const matCode = String(rec?.materialCode || '').trim();
    const materialCodeError = !matCode ? 'Material Code (รหัสพัสดุ) is required for ZMME020' : undefined;
    const sapCheck = validateSapBrandAndModel(rec?.manufacturer, rec?.model);
    const errors = [
      materialCodeError,
      !sapCheck.validBrand ? sapCheck.brandError : undefined,
      !sapCheck.validModel ? sapCheck.modelError : undefined
    ].filter(Boolean);
    return {
      hasErrors: errors.length > 0,
      errorCount: errors.length,
      materialCodeError,
      brandError: !sapCheck.validBrand ? sapCheck.brandError : undefined,
      modelError: !sapCheck.validModel ? sapCheck.modelError : undefined
    };
  };

  const handleDownloadZmme020Template = () => {
    const csvContent = buildZmme020TemplateCsvString();
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    const dateStr = new Date().toISOString().substring(0, 10);
    link.setAttribute('download', `ZMME020_SerData_Template_${dateStr}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleDownloadLegacyZpmcTemplate = () => {
    const headers = [
      'Voltage Level', 'PEA Area', 'City', 'GPS', 'Location Type',
      'Equipment Number ADS', 'Account Asset Number AA', 'Equipment Type', 'Size',
      'PEA Number (ID)', 'Operate ID', 'Serial No', 'Manufacturer', 'Model', 'Country of Origin',
      'Production Month', 'Year of Registration', 'Substation Name', 'Substation ID',
      'Feeder', 'Landmark Location', 'Installation Date', 'WBS', 'Work Order',
      'Business Type', 'Cost Center', 'GISTAG', 'Class', 'Contract Number',
      'Asset Value', 'Equipment ID', 'QR Document', 'Phase'
    ];
    const sample = [
      '22', 'C2', 'Chon Buri', '13.361143, 100.984673', 'Distribution Line',
      '', '', 'Dry Type Termination', '240', '', '', 'SN-0001', '3M', 'QT-II Series', 'US',
      '09', '2026', 'บางแสน', 'BSN', '01', 'Sample Legacy Termination', '27/11/2026',
      '', '', '', '', '', 'Z_TM_TL', 'CN-2026-001', '', '', '', 'A'
    ];
    const esc = (v: string) => (v.includes(',') || v.includes('"') ? `"${v.replace(/"/g, '""')}"` : v);
    const csvContent = '\uFEFF' + [headers.map(esc).join(','), sample.map(esc).join(',')].join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    const dateStr = new Date().toISOString().substring(0, 10);
    link.setAttribute('download', `ZPMC001_Legacy_Template_${dateStr}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleManualSyncZmme020Schema = async () => {
    setIsSyncingZmme020Schema(true);
    setSchemaSyncBanner(null);
    try {
      const res = await ensureZmme020ColumnsInAll12Sheets(activeToken, spreadsheetIds);
      if (res.totalChecked === 0) {
        setSchemaSyncBanner(
          `ERROR: No regional Google Sheets were reachable. Please connect Google Sheets OAuth (top-right) and click Sync Schema (AJ–AR) again.`
        );
      } else if (res.failedCount > 0) {
        const firstErr = res.results.find(r => r.status === 'error')?.message || 'Google OAuth token expired or missing Editor permission';
        setSchemaSyncBanner(
          `ERROR: ${res.failedCount}/${res.totalChecked} sheets failed to write AJ–AR headers (${res.updatedCount} upgraded, ${res.alreadyPresentCount} ready). Reason: ${firstErr}. Please reconnect Google Sheets OAuth and try again.`
        );
      } else {
        setSchemaSyncBanner(
          `Database Schema Verified (${res.totalChecked}/${res.totalChecked} sheets): ${res.updatedCount} upgraded with AJ–AR headers, ${res.alreadyPresentCount} already ready, ${res.totalBackfilledRows} existing legacy row(s) tagged as ZPMC001 (No SerData).`
        );
      }
    } catch (err: any) {
      setSchemaSyncBanner(`ERROR: Schema sync failed — ${err?.message || 'Unable to verify all sheets right now.'}`);
    } finally {
      setIsSyncingZmme020Schema(false);
    }
  };

  // Manual Asset Entry Fields
  const [selectedArea, setSelectedArea] = useState<string>('N1');
  const [operatorName, setOperatorName] = useState<string>('PEA Admin');
  const [voltageLevel, setVoltageLevel] = useState<string>('115');
  const [equipmentType, setEquipmentType] = useState<EquipmentType>('Underground Cable');
  const [manufacturer, setManufacturer] = useState<string>('');
  const [country, setCountry] = useState<string>('Thailand');
  const [locationType, setLocationType] = useState<LocationType>('Substation');
  const [substationName, setSubstationName] = useState<string>('');
  const [landmark, setLandmark] = useState<string>('');
  const [lat, setLat] = useState<string>('13.7563');
  const [lng, setLng] = useState<string>('100.5018');
  const [yearOfRegistration, setYearOfRegistration] = useState<number>(new Date().getFullYear());
  
  // New General Info Columns
  const [productionMonth, setProductionMonth] = useState<string>('');
  const [installationDate, setInstallationDate] = useState<string>('');
  const [wbs, setWbs] = useState<string>('');
  const [businessType, setBusinessType] = useState<string>('');
  const [costCenter, setCostCenter] = useState<string>('');
  const [gistag, setGistag] = useState<string>('');
  const [assetClass, setAssetClass] = useState<string>('');
  const [contractNumber, setContractNumber] = useState<string>('');
  const [feeder, setFeeder] = useState<string>('');
  const [substationId, setSubstationId] = useState<string>('');
  const [operateId, setOperateId] = useState<string>('');
  const [serialNumber, setSerialNumber] = useState<string>('');
  const [model, setModel] = useState<string>('');
  const [workOrder, setWorkOrder] = useState<string>('');
  const [size, setSize] = useState<string>('400 sq.mm');

  // SAP manual keys
  const [assetNumber, setAssetNumber] = useState<string>(''); // Equipment Number ADS
  const [adsNumber, setAdsNumber] = useState<string>(''); // Account Asset Number (AA)

  // Auto generated PEA number preview
  const runningNumber = useMemo(() => {
    // Find the max running number for this equipment type
    const sameType = assets.filter(a => a.equipmentType === equipmentType);
    return sameType.length + 1;
  }, [assets, equipmentType]);

  const generatedPeaNumber = useMemo(() => {
    const spec = getPeaProtocolSpec({
      equipmentType,
      voltage: voltageLevel,
      locationType,
      size,
      yearOrDate: yearOfRegistration
    });
    const paddedNum = String(runningNumber).padStart(4, '0');
    return `${spec.patternPrefix}${paddedNum}`;
  }, [equipmentType, voltageLevel, locationType, size, yearOfRegistration, runningNumber]);

  const generatedEquipmentId = useMemo(() => {
    const params = {
      area: selectedArea,
      voltage: voltageLevel,
      year: yearOfRegistration,
      locationType,
      equipmentType,
      city: PEA_AREA_CITIES[selectedArea]?.[0] || 'Pathum Thani',
    };
    const latestNum = getLatestEquipmentRunningNumber(assets, params);
    return generateEquipmentId({
      ...params,
      cityIndex: latestNum + 1,
      peaNumber: generatedPeaNumber
    });
  }, [selectedArea, voltageLevel, yearOfRegistration, locationType, equipmentType, assets, generatedPeaNumber]);

  // CSV Bulk File Import states
  const [csvFileObj, setCsvFileObj] = useState<File | null>(null);
  const [csvParsedRows, setCsvParsedRows] = useState<string[][]>([]);
  const [selectedCsvOption, setSelectedCsvOption] = useState<1 | 2 | null>(null);
  const [isLoadingOption1Review, setIsLoadingOption1Review] = useState<boolean>(false);
  const [isLoadingOption2Review, setIsLoadingOption2Review] = useState<boolean>(false);
  const [option1ReviewList, setOption1ReviewList] = useState<any[]>([]);
  const [option2ReviewList, setOption2ReviewList] = useState<any[]>([]);
  const [showCsvModal, setShowCsvModal] = useState<boolean>(false);
  const [isProcessingOption1, setIsProcessingOption1] = useState<boolean>(false);
  const [editingOption1Item, setEditingOption1Item] = useState<{ index: number; data: any } | null>(null);
  const [editingOption2Item, setEditingOption2Item] = useState<{ index: number; data: any } | null>(null);
  const [option2StatusMsg, setOption2StatusMsg] = useState<string>('');
  const [isProcessingOption2, setIsProcessingOption2] = useState<boolean>(false);
  const [option2TotalToUpdate, setOption2TotalToUpdate] = useState<number>(0);
  const [option2CurrentIndex, setOption2CurrentIndex] = useState<number>(0);
  const [option2CurrentPea, setOption2CurrentPea] = useState<string>('');
  const [dragActive, setDragActive] = useState<boolean>(false);
  const [validationErrors, setValidationErrors] = useState<string[]>([]);
  const [commitSuccess, setCommitSuccess] = useState<string>('');
  const [mismatchModalData, setMismatchModalData] = useState<{
    spreadsheetId: string;
    rowIndex: number;
    existingData: any;
    uploadedData: any;
    mismatches: string[];
    onResolve: (overwrite: boolean) => void;
  } | null>(null);

  // CSV Upload Duplicate Conflict Prevention State
  const [csvDuplicateConflicts, setCsvDuplicateConflicts] = useState<CsvDuplicateConflict[]>([]);
  const [showDuplicateConflictModal, setShowDuplicateConflictModal] = useState<boolean>(false);

  // New Interactive Registration Check States
  const [exactMatchConflict, setExactMatchConflict] = useState<any | null>(null);
  const [peaDuplicateConflicts, setPeaDuplicateConflicts] = useState<any[]>([]);
  const [otherDuplicateConflicts, setOtherDuplicateConflicts] = useState<any[]>([]);
  const [showExactMatchModal, setShowExactMatchModal] = useState<boolean>(false);
  const [showPeaDuplicateModal, setShowPeaDuplicateModal] = useState<boolean>(false);
  const [showOtherDuplicateModal, setShowOtherDuplicateModal] = useState<boolean>(false);
  const [savedDataRowsForAutoResolve, setSavedDataRowsForAutoResolve] = useState<string[][]>([]);
  const [savedHeaderRowForAutoResolve, setSavedHeaderRowForAutoResolve] = useState<string[]>([]);
  const [canUpdateAdsAaFromCsv, setCanUpdateAdsAaFromCsv] = useState<boolean>(false);

  // Pop-up modal asking user to select import option right after file is selected and uploaded
  const [showImportOptionModal, setShowImportOptionModal] = useState<boolean>(false);
  const [isCheckingPeaDuplicates, setIsCheckingPeaDuplicates] = useState<boolean>(false);
  const [isOption1Locked, setIsOption1Locked] = useState<boolean>(false);
  const [option1LockedReason, setOption1LockedReason] = useState<string>('');

  // 3 Scenarios checking state for PEA Duplicate CSV upload
  const [showScenarioResolutionModal, setShowScenarioResolutionModal] = useState<boolean>(false);
  const [showScenario2ExitModal, setShowScenario2ExitModal] = useState<boolean>(false);
  const [scenario2ExitRows, setScenario2ExitRows] = useState<any[]>([]);
  const [scenarioAnalysisData, setScenarioAnalysisData] = useState<{
    uniquePeaRows: { rowNum: number; csvRowIndex: number; row: string[]; pea: string }[];
    scenario1Rows: any[];
    scenario2Rows: any[];
    scenario3Rows: any[];
    scenarioDiffAdsAaRows: any[];
    allScenarioRecords: any[];
  } | null>(null);
  const [isSavingScenarioUpdates, setIsSavingScenarioUpdates] = useState<boolean>(false);
  const [scenarioSaveStatusMsg, setScenarioSaveStatusMsg] = useState<string>('');
  const [scenarioGlobalChoice, setScenarioGlobalChoice] = useState<'new_values' | 'keep_existing'>('new_values');

  // Integrity checks duplicates state
  const [integrityFilterType, setIntegrityFilterType] = useState<'all' | 'pea' | 'sap' | 'aa'>('all');
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [resolveAction, setResolveAction] = useState<string>('');

  // Manual duplicate override editing states
  const [editingAsset, setEditingAsset] = useState<CableAsset | null>(null);
  const [editPea, setEditPea] = useState<string>('');
  const [editAds, setEditAds] = useState<string>('');
  const [editAa, setEditAa] = useState<string>('');
  const [savingAssetId, setSavingAssetId] = useState<string | null>(null);

  // Registration Progress Modal State
  const [progressModal, setProgressModal] = useState<{
    isOpen: boolean;
    title: string;
    stepMessage: string;
    percent: number;
    isError: boolean;
    errorMessage?: string;
    isComplete: boolean;
    totalItems?: number;
    currentItemIndex?: number;
    currentItemName?: string;
    actionButtonText?: string;
    onAction?: () => void;
  }>({
    isOpen: false,
    title: 'Registering New Asset',
    stepMessage: '',
    percent: 0,
    isError: false,
    isComplete: false
  });

  // Latest PEA Number per equipment type across 12 sheets (Column N)
  const [isCheckingPea, setIsCheckingPea] = useState<boolean>(false);
  const [scanMessage, setScanMessage] = useState<string>('');

  // 5 Dropdown Filters for Latest PEA Number finding
  const [filterVoltage, setFilterVoltage] = useState<string>('115');
  const [filterEquipmentType, setFilterEquipmentType] = useState<EquipmentType>('Underground Cable');
  const [filterLocationType, setFilterLocationType] = useState<LocationType>('Substation');
  const [filterSize, setFilterSize] = useState<string>('400 sq.mm');
  const [filterYear, setFilterYear] = useState<string>(String(new Date().getFullYear()));

  // Computed available equipment types based on voltage level
  const availableEquipmentTypes = useMemo(() => {
    if (filterVoltage === '115' || filterVoltage === '230') {
      return ALL_EQUIPMENT_TYPES.filter(t => !['Heat Shrink Termination', 'Slip-On Termination', 'Ring Main Unit', 'Unit Substation', 'LV ATS', 'Distribution Circuit'].includes(t));
    } else {
      return ALL_EQUIPMENT_TYPES.filter(t => !['Air Break Switch', 'HV ATS'].includes(t));
    }
  }, [filterVoltage]);

  // Computed available location types based on voltage level
  const availableLocationTypes = useMemo(() => {
    if (filterVoltage === '115' || filterVoltage === '230') {
      return ['Substation', 'Transmission Line'];
    } else {
      return ['Substation', 'Distribution Line'];
    }
  }, [filterVoltage]);

  // Computed available size options based on equipment type and location type
  const availableSizes = useMemo(() => {
    const isSubmarineOrRepairJoint = ['Submarine Power Cable', 'Submarine Cable', 'Subsea Repair Joint'].includes(filterEquipmentType);
    if (isSubmarineOrRepairJoint) {
      return filterEquipmentType === 'Subsea Repair Joint'
        ? ['70 sq.mm', '90/95 sq.mm', '120 sq.mm', '185 sq.mm', '240 sq.mm', '300 sq.mm', '500 sq.mm', '800 sq.mm', 'Other']
        : ['70 sq.mm', '90 sq.mm', '120 sq.mm', '185 sq.mm', '240 sq.mm', '300 sq.mm', '500 sq.mm', '800 sq.mm', 'Other'];
    }
    const cableOrTerm = ['Underground Cable', 'Oil Insulated Termination', 'Dry Type Termination', 'Heat Shrink Termination', 'Plug in Termination', 'Slip-On Termination', 'Cold Shrink Termination', 'Joint'].includes(filterEquipmentType);
    if (!cableOrTerm) {
      return ['Standard'];
    }
    const sizes = ['400 sq.mm', '240 sq.mm', '95 sq.mm', '500 sq.mm', '800 sq.mm', '35 sq.mm', '50 sq.mm', '300 sq.mm'];
    if (filterEquipmentType === 'Joint' && filterLocationType !== 'Substation') {
      sizes.push('Separate Joint', 'Straight Joint');
    }
    return sizes;
  }, [filterEquipmentType, filterLocationType]);

  const handleVoltageChange = (newVal: string) => {
    setFilterVoltage(newVal);
    const newEquips = (newVal === '115' || newVal === '230')
      ? ALL_EQUIPMENT_TYPES.filter(t => !['Heat Shrink Termination', 'Slip-On Termination', 'Ring Main Unit', 'Unit Substation', 'LV ATS', 'Distribution Circuit'].includes(t))
      : ALL_EQUIPMENT_TYPES.filter(t => !['Air Break Switch', 'HV ATS'].includes(t));
    if (!newEquips.includes(filterEquipmentType)) {
      setFilterEquipmentType(newEquips[0]);
    }
    const newLocs = (newVal === '115' || newVal === '230') ? ['Substation', 'Transmission Line'] : ['Substation', 'Distribution Line'];
    if (!newLocs.includes(filterLocationType)) {
      setFilterLocationType('Substation' as LocationType);
    }
  };

  const handleEquipmentTypeChange = (newEq: EquipmentType) => {
    setFilterEquipmentType(newEq);
    const isSubmarineOrRepairJoint = ['Submarine Power Cable', 'Submarine Cable', 'Subsea Repair Joint'].includes(newEq);
    if (isSubmarineOrRepairJoint) {
      const sbSizes = newEq === 'Subsea Repair Joint'
        ? ['70 sq.mm', '90/95 sq.mm', '120 sq.mm', '185 sq.mm', '240 sq.mm', '300 sq.mm', '500 sq.mm', '800 sq.mm', 'Other']
        : ['70 sq.mm', '90 sq.mm', '120 sq.mm', '185 sq.mm', '240 sq.mm', '300 sq.mm', '500 sq.mm', '800 sq.mm', 'Other'];
      if (!sbSizes.includes(filterSize)) {
        setFilterSize('70 sq.mm');
      }
      return;
    }
    const cableOrTerm = ['Underground Cable', 'Oil Insulated Termination', 'Dry Type Termination', 'Heat Shrink Termination', 'Plug in Termination', 'Slip-On Termination', 'Cold Shrink Termination', 'Joint'].includes(newEq);
    if (!cableOrTerm) {
      setFilterSize('Standard');
    } else {
      const sizes = ['400 sq.mm', '240 sq.mm', '95 sq.mm', '500 sq.mm', '800 sq.mm', '35 sq.mm', '50 sq.mm', '300 sq.mm'];
      if (newEq === 'Joint' && filterLocationType !== 'Substation') sizes.push('Separate Joint', 'Straight Joint');
      if (!sizes.includes(filterSize)) {
        setFilterSize(sizes[0]);
      }
    }
  };

  const handleLocationTypeChange = (newLoc: LocationType) => {
    setFilterLocationType(newLoc);
    if (filterEquipmentType === 'Joint') {
      const sizes = ['400 sq.mm', '240 sq.mm', '95 sq.mm', '500 sq.mm', '800 sq.mm', '35 sq.mm', '50 sq.mm', '300 sq.mm'];
      if (newLoc !== 'Substation') sizes.push('Separate Joint', 'Straight Joint');
      if (!sizes.includes(filterSize)) {
        setFilterSize(sizes[0]);
      }
    }
  };

  const [filterScanResult, setFilterScanResult] = useState<{
    latestPea: string;
    area: string;
    matchingCount: number;
    protocolPrefix: string;
    suggestedNextPea: string;
  }>({
    latestPea: 'N/A',
    area: '-',
    matchingCount: 0,
    protocolPrefix: '',
    suggestedNextPea: ''
  });

  const checkLatestPeaWithFilters = async () => {
    setIsCheckingPea(true);
    setScanMessage('Scanning Column N ("PEA Number") across 12 Google Sheets using PEA Protocol filters...');
    try {
      const selectedYearNum = parseInt(filterYear, 10) || new Date().getFullYear();
      const { patternPrefix } = getPeaProtocolSpec({
        equipmentType: filterEquipmentType,
        voltage: filterVoltage,
        locationType: filterLocationType,
        size: filterSize,
        yearOrDate: selectedYearNum
      });

      let latestPea = 'N/A';
      let bestArea = '-';
      let matchingCount = 0;
      let maxRunningNum = 0;

      const allCollectedAssets: { pea: string; area: string }[] = [];

      // High-speed regional asset lookup using fast identifier cache & lightweight General Information rows
      const allRegionalAssets = await fetchFastRegionalIdentifiers(activeToken, assets);
      allRegionalAssets.forEach(asset => {
        const pea = (asset.peaNumber || '').trim();
        if (pea && pea !== 'N/A') {
          allCollectedAssets.push({ pea, area: asset.city || (asset as any).area || 'Regional' });
        }
      });

      allCollectedAssets.forEach(item => {
        if (item.pea.toUpperCase().startsWith(patternPrefix.toUpperCase())) {
          matchingCount += 1;
          const matchNum = parseInt(item.pea.slice(-4), 10);
          if (!isNaN(matchNum)) {
            if (matchNum > maxRunningNum || latestPea === 'N/A') {
              maxRunningNum = matchNum;
              latestPea = item.pea;
              bestArea = item.area;
            }
          } else {
            if (latestPea === 'N/A' || item.pea > latestPea) {
              latestPea = item.pea;
              bestArea = item.area;
            }
          }
        }
      });

      const nextRunningNum = maxRunningNum > 0 ? maxRunningNum + 1 : 1;
      const suggestedNextPea = `${patternPrefix}${String(nextRunningNum).padStart(4, '0')}`;

      setFilterScanResult({
        latestPea,
        area: bestArea,
        matchingCount,
        protocolPrefix: patternPrefix,
        suggestedNextPea
      });
      setScanMessage(`Scan completed using protocol "${patternPrefix}". Found ${matchingCount} records across 12 sheets.`);
    } catch (err: any) {
      console.error("Error in filter scan:", err);
      setScanMessage(`Error scanning: ${err.message || 'Failed'}`);
    } finally {
      setIsCheckingPea(false);
    }
  };

  // Drag-and-drop / manual files selection upload handler
  const handleDrag = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === "dragenter" || e.type === "dragover") {
      setDragActive(true);
    } else if (e.type === "dragleave") {
      setDragActive(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      parseCSVFile(e.dataTransfer.files[0]);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      parseCSVFile(e.target.files[0]);
    }
  };

  const BLANK_IDENTIFIERS_SET = new Set(['', '-', '--', 'n/a', 'na', 'null', 'undefined', 'none', '[blank]', 'blank', '0']);
  const normalizeIdentifier = (val?: string | null): string => {
    if (!val) return '';
    const trimmed = String(val).trim();
    if (BLANK_IDENTIFIERS_SET.has(trimmed.toLowerCase())) {
      return '';
    }
    return trimmed.toUpperCase();
  };

  const runNewAssetRegistrationCheck = (
    dataRows: string[][]
  ): {
    exactMatch: any | null;
    peaDuplicates: any[];
    otherDuplicates: any[];
  } => {
    // Index existing database assets
    const existingPeaMap = new Map<string, CableAsset>();
    const existingAdsMap = new Map<string, CableAsset>();
    const existingAaMap = new Map<string, CableAsset>();

    assets.forEach(asset => {
      const p = normalizeIdentifier(asset.peaNumber);
      const ads = normalizeIdentifier(asset.adsNumber);
      const aa = normalizeIdentifier(asset.assetNumber);

      if (p) existingPeaMap.set(p, asset);
      if (ads) existingAdsMap.set(ads, asset);
      if (aa) existingAaMap.set(aa, asset);
    });

    let exactMatch: any | null = null;
    const peaDuplicates: any[] = [];
    const otherDuplicates: any[] = [];

    // Track duplicates inside the uploaded CSV to detect internal CSV duplicates too
    const seenCsvPea = new Map<string, number>();
    const seenCsvAds = new Map<string, number>();
    const seenCsvAa = new Map<string, number>();

    for (let i = 0; i < dataRows.length; i++) {
      const cols = dataRows[i];
      const rowNum = i + 2;

      const rawAds = normalizeIdentifier(cols[5]);
      const rawAa = normalizeIdentifier(cols[6]);
      const rawPea = normalizeIdentifier(cols[9]);

      // 1. Check EXACT MATCH (Same all 3 numbers condition with an existing asset)
      if (rawPea && rawAds && rawAa) {
        // Find existing asset that has matching PEA
        const matchAsset = assets.find(asset => 
          normalizeIdentifier(asset.peaNumber) === rawPea &&
          normalizeIdentifier(asset.adsNumber) === rawAds &&
          normalizeIdentifier(asset.assetNumber) === rawAa
        );
        if (matchAsset) {
          exactMatch = {
            type: 'EXACT_MATCH',
            value: `PEA: ${rawPea}, ADS: ${rawAds}, AA: ${rawAa}`,
            rowNum,
            existingAsset: matchAsset,
            csvRowIndex: i
          };
          break; // Exact match is a fatal stopper immediately
        }
      }

      // 2. Check PEA Number duplicate
      if (rawPea) {
        // database check
        if (existingPeaMap.has(rawPea)) {
          const matchAsset = existingPeaMap.get(rawPea)!;
          // check that it's not the exact match we handled above
          const isExact = exactMatch || (
            normalizeIdentifier(matchAsset.adsNumber) === rawAds &&
            normalizeIdentifier(matchAsset.assetNumber) === rawAa
          );
          if (!isExact) {
            const hasSapInRow = Boolean(
              rawAds && rawAa &&
              !BLANK_IDENTIFIERS_SET.has(rawAds.toLowerCase()) &&
              !BLANK_IDENTIFIERS_SET.has(rawAa.toLowerCase())
            );
            const dbMissingAdsAa = Boolean(
              (!matchAsset.adsNumber || BLANK_IDENTIFIERS_SET.has(matchAsset.adsNumber.trim().toLowerCase())) &&
              (!matchAsset.assetNumber || BLANK_IDENTIFIERS_SET.has(matchAsset.assetNumber.trim().toLowerCase()))
            );
            peaDuplicates.push({
              type: 'PEA_DUPLICATE',
              value: rawPea,
              rowNum,
              existingAsset: matchAsset,
              csvRowIndex: i,
              csvAds: (cols[5] || '').trim(),
              csvAa: (cols[6] || '').trim(),
              hasSapNumbers: hasSapInRow,
              existingHasNoAdsAa: dbMissingAdsAa
            });
          }
        }
        // internal CSV duplicate check
        else if (seenCsvPea.has(rawPea)) {
          const hasSapInRow = Boolean(
            rawAds && rawAa &&
            !BLANK_IDENTIFIERS_SET.has(rawAds.toLowerCase()) &&
            !BLANK_IDENTIFIERS_SET.has(rawAa.toLowerCase())
          );
          peaDuplicates.push({
            type: 'PEA_DUPLICATE',
            value: rawPea,
            rowNum,
            csvRowIndex: i,
            csvAds: (cols[5] || '').trim(),
            csvAa: (cols[6] || '').trim(),
            hasSapNumbers: hasSapInRow,
            existingHasNoAdsAa: false
          });
        } else {
          seenCsvPea.set(rawPea, rowNum);
        }
      }

      // 3. Check Equipment Number (ADS) duplicate
      if (rawAds) {
        // database check
        if (existingAdsMap.has(rawAds)) {
          const matchAsset = existingAdsMap.get(rawAds)!;
          const isExact = exactMatch || (
            normalizeIdentifier(matchAsset.peaNumber) === rawPea &&
            normalizeIdentifier(matchAsset.assetNumber) === rawAa
          );
          if (!isExact) {
            otherDuplicates.push({
              type: 'ADS_DUPLICATE',
              value: rawAds,
              rowNum,
              existingAsset: matchAsset,
              csvRowIndex: i
            });
          }
        }
        // internal CSV duplicate check
        else if (seenCsvAds.has(rawAds)) {
          otherDuplicates.push({
            type: 'ADS_DUPLICATE',
            value: rawAds,
            rowNum,
            csvRowIndex: i
          });
        } else {
          seenCsvAds.set(rawAds, rowNum);
        }
      }

      // 4. Check Account Asset Number (AA) duplicate
      if (rawAa) {
        // database check
        if (existingAaMap.has(rawAa)) {
          const matchAsset = existingAaMap.get(rawAa)!;
          const isExact = exactMatch || (
            normalizeIdentifier(matchAsset.peaNumber) === rawPea &&
            normalizeIdentifier(matchAsset.adsNumber) === rawAds
          );
          if (!isExact) {
            otherDuplicates.push({
              type: 'AA_DUPLICATE',
              value: rawAa,
              rowNum,
              existingAsset: matchAsset,
              csvRowIndex: i
            });
          }
        }
        // internal CSV duplicate check
        else if (seenCsvAa.has(rawAa)) {
          otherDuplicates.push({
            type: 'AA_DUPLICATE',
            value: rawAa,
            rowNum,
            csvRowIndex: i
          });
        } else {
          seenCsvAa.set(rawAa, rowNum);
        }
      }
    }

    return { exactMatch, peaDuplicates, otherDuplicates };
  };

  const COMPARISON_COLUMNS = [
    { csvIdx: 0, sheetColIdx: 3, label: 'Voltage Level', dbField: 'voltageLevel', getDbVal: (a: CableAsset) => a.voltageLevel },
    { csvIdx: 1, sheetColIdx: 4, label: 'PEA Area', dbField: 'area', getDbVal: (a: CableAsset) => getAssetArea(a) },
    { csvIdx: 2, sheetColIdx: 4, label: 'City', dbField: 'city', getDbVal: (a: CableAsset) => a.city },
    { csvIdx: 4, sheetColIdx: 8, label: 'Location Type', dbField: 'locationType', getDbVal: (a: CableAsset) => a.locationType },
    { csvIdx: 7, sheetColIdx: 5, label: 'Equipment Type', dbField: 'equipmentType', getDbVal: (a: CableAsset) => a.equipmentType },
    { csvIdx: 8, sheetColIdx: 30, label: 'Size', dbField: 'size', getDbVal: (a: CableAsset) => a.size },
    { csvIdx: 10, sheetColIdx: 26, label: 'Operate ID', dbField: 'operateId', getDbVal: (a: CableAsset) => a.operateId },
    { csvIdx: 11, sheetColIdx: 27, label: 'Serial Number', dbField: 'serialNumber', getDbVal: (a: CableAsset) => a.serialNumber },
    { csvIdx: 12, sheetColIdx: 6, label: 'Manufacturer', dbField: 'manufacturer', getDbVal: (a: CableAsset) => a.manufacturer },
    { csvIdx: 13, sheetColIdx: 28, label: 'Model', dbField: 'model', getDbVal: (a: CableAsset) => a.model },
    { csvIdx: 14, sheetColIdx: 7, label: 'Country', dbField: 'country', getDbVal: (a: CableAsset) => a.country },
    { csvIdx: 15, sheetColIdx: 16, label: 'Production Month', dbField: 'productionMonth', getDbVal: (a: CableAsset) => a.productionMonth },
    { csvIdx: 16, sheetColIdx: 12, label: 'Year of Registration', dbField: 'yearOfRegistration', getDbVal: (a: CableAsset) => a.yearOfRegistration ? String(a.yearOfRegistration) : '' },
    { csvIdx: 17, sheetColIdx: 9, label: 'Substation Name', dbField: 'substationName', getDbVal: (a: CableAsset) => a.substationName },
    { csvIdx: 18, sheetColIdx: 25, label: 'Substation ID', dbField: 'substationId', getDbVal: (a: CableAsset) => a.substationId },
    { csvIdx: 19, sheetColIdx: 24, label: 'Feeder', dbField: 'feeder', getDbVal: (a: CableAsset) => a.feeder },
    { csvIdx: 20, sheetColIdx: 10, label: 'Landmark', dbField: 'landmark', getDbVal: (a: CableAsset) => a.landmark },
    { csvIdx: 21, sheetColIdx: 17, label: 'Installation Date', dbField: 'installationDate', getDbVal: (a: CableAsset) => a.installationDate },
    { csvIdx: 22, sheetColIdx: 18, label: 'WBS', dbField: 'wbs', getDbVal: (a: CableAsset) => a.wbs },
    { csvIdx: 23, sheetColIdx: 29, label: 'Work Order', dbField: 'workOrder', getDbVal: (a: CableAsset) => a.workOrder },
    { csvIdx: 24, sheetColIdx: 19, label: 'Business Type', dbField: 'businessType', getDbVal: (a: CableAsset) => a.businessType },
    { csvIdx: 25, sheetColIdx: 20, label: 'Cost Center', dbField: 'costCenter', getDbVal: (a: CableAsset) => a.costCenter },
    { csvIdx: 26, sheetColIdx: 21, label: 'GIS Tag', dbField: 'gistag', getDbVal: (a: CableAsset) => a.gistag },
    { csvIdx: 27, sheetColIdx: 22, label: 'Class', dbField: 'class', getDbVal: (a: CableAsset) => a.class },
    { csvIdx: 28, sheetColIdx: 23, label: 'Contract Number', dbField: 'contractNumber', getDbVal: (a: CableAsset) => a.contractNumber },
    { csvIdx: 29, sheetColIdx: 31, label: 'Asset Value', dbField: 'assetValue', getDbVal: (a: CableAsset) => a.assetValue },
    { csvIdx: 31, sheetColIdx: 33, label: 'QR Document', dbField: 'qrDocument', getDbVal: (a: CableAsset) => a.qrDocument },
    { csvIdx: 32, sheetColIdx: 34, label: 'Phase', dbField: 'phase', getDbVal: (a: CableAsset) => a.phase },
  ];

  const normalizeCompareVal = (val?: string | null): string => {
    if (!val) return '';
    return String(val).trim().toLowerCase().replace(/\s+/g, ' ');
  };

  const isDifferentValue = (csvVal: string, dbVal: string, label: string): boolean => {
    const c = normalizeCompareVal(csvVal);
    const d = normalizeCompareVal(dbVal);
    if (!c || BLANK_IDENTIFIERS_SET.has(c)) return false;
    if (c === d) return false;

    // Country of Origin: treat ISO 2-letter codes (e.g. "CN") and full names ("China") as equivalent
    if (label === 'Country') {
      const cFull = normalizeCompareVal(normalizeCountryToFullName(csvVal));
      const dFull = normalizeCompareVal(normalizeCountryToFullName(dbVal));
      if (cFull && dFull && cFull === dFull) return false;
    }

    // Numbers with units: e.g. "115" vs "115 kv" or "400" vs "400 sq.mm"
    const cDigits = c.replace(/[^0-9.]/g, '');
    const dDigits = d.replace(/[^0-9.]/g, '');
    if (cDigits && dDigits && cDigits === dDigits) return false;

    return true;
  };

  const evaluateCsvRegistrationScenarios = (
    dataRows: string[][],
    headerRow?: string[]
  ): {
    uniquePeaRows: { rowNum: number; csvRowIndex: number; row: string[]; pea: string }[];
    scenario1Rows: any[];
    scenario2Rows: any[];
    scenario3Rows: any[];
    scenarioDiffAdsAaRows: any[];
    allScenarioRecords: any[];
  } => {
    const existingPeaMap = new Map<string, CableAsset>();
    assets.forEach(asset => {
      const p = normalizeIdentifier(asset.peaNumber);
      if (p) existingPeaMap.set(p, asset);
    });

    const uniquePeaRows: { rowNum: number; csvRowIndex: number; row: string[]; pea: string }[] = [];
    const scenario1Rows: any[] = [];
    const scenario2Rows: any[] = [];
    const scenario3Rows: any[] = [];
    const allScenarioRecords: any[] = [];

    for (let i = 0; i < dataRows.length; i++) {
      const row = dataRows[i];
      const rowNum = i + 2;
      const rawPea = (row[9] || '').trim();
      const normalizedPea = normalizeIdentifier(rawPea);

      // If no PEA number or PEA number is not found in existing database (all 12 Google Sheets)
      if (!normalizedPea || !existingPeaMap.has(normalizedPea)) {
        uniquePeaRows.push({ rowNum, csvRowIndex: i, row, pea: rawPea });
        continue;
      }

      // PEA is already present in database
      const matchAsset = existingPeaMap.get(normalizedPea)!;

      // 1. Check ADS (col 5) & AA (col 6) in CSV
      const csvAds = (row[5] || '').trim();
      const csvAa = (row[6] || '').trim();
      const csvHasAds = Boolean(csvAds && !BLANK_IDENTIFIERS_SET.has(csvAds.toLowerCase()));
      const csvHasAa = Boolean(csvAa && !BLANK_IDENTIFIERS_SET.has(csvAa.toLowerCase()));
      const csvHasBothAdsAa = csvHasAds && csvHasAa;

      // 2. Check ADS & AA in Database asset (assetNumber = ADS, adsNumber = AA)
      const dbAds = (matchAsset.assetNumber || '').trim();
      const dbAa = (matchAsset.adsNumber || '').trim();
      const dbHasAds = Boolean(dbAds && !BLANK_IDENTIFIERS_SET.has(dbAds.toLowerCase()));
      const dbHasAa = Boolean(dbAa && !BLANK_IDENTIFIERS_SET.has(dbAa.toLowerCase()));
      const dbHasBothAdsAa = dbHasAds && dbHasAa;
      const dbAdsAaEmpty = !dbHasAds && !dbHasAa;

      // Check if both upload CSV file and database ALREADY have an ADS and AA number
      const bothAlreadyHaveAdsAa = (csvHasAds || csvHasAa) && (dbHasAds || dbHasAa);
      const bothHaveFullAdsAa = csvHasBothAdsAa && dbHasBothAdsAa;

      const adsIsDiff = csvHasAds && isDifferentValue(csvAds, dbAds, 'Equipment Number (ADS)');
      const aaIsDiff = csvHasAa && isDifferentValue(csvAa, dbAa, 'Account Asset Number (AA)');
      const hasAdsOrAaDiff = Boolean(adsIsDiff || aaIsDiff);
      const hasAdsAaConflict = Boolean(bothAlreadyHaveAdsAa && hasAdsOrAaDiff);
      const isSameAdsAndAa = Boolean((bothHaveFullAdsAa || (csvHasAds && dbHasAds && !aaIsDiff && !adsIsDiff)) && !hasAdsOrAaDiff);

      // 3. Compare other columns
      const columnDiffs: any[] = [];

      // Note: PEA number, ADS, and AA numbers are permanent identifiers and unable to change.
      // Therefore, they are not editable in columnDiffs. Only differences in other columns can be updated.
      if (csvHasBothAdsAa && dbAdsAaEmpty) {
        // Scenario 1: DB ADS/AA are empty, CSV has ADS & AA
        columnDiffs.push({
          csvIdx: 5,
          sheetColIdx: 14,
          label: 'Equipment Number (ADS)',
          dbField: 'assetNumber',
          dbVal: dbAds || '(Empty in DB)',
          csvVal: csvAds,
          useNewValue: true,
          isAdsAaField: true
        });
        columnDiffs.push({
          csvIdx: 6,
          sheetColIdx: 15,
          label: 'Account Asset Number (AA)',
          dbField: 'adsNumber',
          dbVal: dbAa || '(Empty in DB)',
          csvVal: csvAa,
          useNewValue: true,
          isAdsAaField: true
        });
      }

      const headerPhaseIdx = headerRow
        ? headerRow.findIndex(h => String(h || '').trim().toLowerCase() === 'phase')
        : -1;

      for (const col of COMPARISON_COLUMNS) {
        const effectiveIdx = col.dbField === 'phase' && headerPhaseIdx >= 0 ? headerPhaseIdx : col.csvIdx;
        const rawCsvVal = (row[effectiveIdx] || '').trim();
        const csvVal =
          col.dbField === 'phase'
            ? normalizePhaseValue(rawCsvVal)
            : col.dbField === 'country'
              ? normalizeCountryToFullName(rawCsvVal)
              : rawCsvVal;
        const dbVal = String(col.getDbVal(matchAsset) || '').trim();

        if (!csvVal || BLANK_IDENTIFIERS_SET.has(csvVal.toLowerCase())) {
          continue; // CSV is blank, do not treat as diff
        }
        if (isDifferentValue(csvVal, dbVal, col.label)) {
          columnDiffs.push({
            csvIdx: col.csvIdx,
            sheetColIdx: col.sheetColIdx,
            label: col.label,
            dbField: col.dbField,
            dbVal,
            csvVal,
            useNewValue: true,
            isAdsAaField: false
          });
        }
      }

      let scenario: 1 | 2 | 3;
      let exitReason = '';

      if (csvHasBothAdsAa && dbAdsAaEmpty) {
        // Scenario 1: CSV contains ADS & AA, and database ADS & AA are empty
        scenario = 1;
      } else if (columnDiffs.length === 0) {
        // Scenario 2: Both sources have the same number (or both empty) and no other differences
        scenario = 2;
        if (bothHaveFullAdsAa && isSameAdsAndAa) {
          exitReason = 'Same PEA, ADS, and AA numbers already registered in database with identical values.';
        } else if (dbAdsAaEmpty && !csvHasAds && !csvHasAa) {
          exitReason = 'Both CSV and database have empty ADS & AA numbers with matching attributes.';
        } else {
          exitReason = 'All identifiers and attributes match existing database record.';
        }
      } else {
        // Scenario 3: Different ADS or AA number, or changes in other columns
        scenario = 3;
      }

      const record = {
        rowNum,
        csvRowIndex: i,
        row,
        peaNumber: rawPea,
        existingAsset: matchAsset,
        csvAds,
        csvAa,
        dbAds,
        dbAa,
        scenario,
        hasAdsAaConflict,
        isSameAdsAndAa,
        exitReason,
        columnDiffs,
        otherColumnsChanged: columnDiffs.length > 0
      };

      allScenarioRecords.push(record);
      if (scenario === 1) scenario1Rows.push(record);
      else if (scenario === 2) scenario2Rows.push(record);
      else if (scenario === 3) scenario3Rows.push(record);
    }

    const scenarioDiffAdsAaRows = allScenarioRecords.filter(r => r.hasAdsAaConflict);

    return { uniquePeaRows, scenario1Rows, scenario2Rows, scenario3Rows, scenarioDiffAdsAaRows, allScenarioRecords };
  };

  const handleSetAllScenarioChoices = (choice: 'new_values' | 'keep_existing') => {
    setScenarioGlobalChoice(choice);
    if (!scenarioAnalysisData) return;
    const useNew = choice === 'new_values';

    const updateItem = (item: any) => ({
      ...item,
      columnDiffs: item.columnDiffs.map((d: any) => ({ ...d, useNewValue: useNew }))
    });

    setScenarioAnalysisData({
      ...scenarioAnalysisData,
      scenario1Rows: scenarioAnalysisData.scenario1Rows.map(updateItem),
      scenario3Rows: scenarioAnalysisData.scenario3Rows.map(updateItem),
      scenarioDiffAdsAaRows: (scenarioAnalysisData.scenarioDiffAdsAaRows || []).map(updateItem),
      allScenarioRecords: scenarioAnalysisData.allScenarioRecords.map(updateItem)
    });
  };

  const handleToggleScenarioColumnDiffByRow = (rowNum: number, diffIdx: number, useNew: boolean) => {
    if (!scenarioAnalysisData) return;
    const updateItem = (item: any) => {
      if (item.rowNum !== rowNum) return item;
      const diffs = item.columnDiffs.map((d: any, i: number) =>
        i === diffIdx ? { ...d, useNewValue: useNew } : d
      );
      return { ...item, columnDiffs: diffs };
    };

    setScenarioAnalysisData({
      ...scenarioAnalysisData,
      scenario1Rows: scenarioAnalysisData.scenario1Rows.map(updateItem),
      scenario3Rows: scenarioAnalysisData.scenario3Rows.map(updateItem),
      scenarioDiffAdsAaRows: (scenarioAnalysisData.scenarioDiffAdsAaRows || []).map(updateItem),
      allScenarioRecords: scenarioAnalysisData.allScenarioRecords.map(updateItem)
    });
  };

  const handleExitScenarioUpload = () => {
    setShowImportOptionModal(false);
    setShowScenarioResolutionModal(false);
    setShowScenario2ExitModal(false);
    setShowExactMatchModal(false);
    setExactMatchConflict(null);
    setIsOption1Locked(false);
    setOption1LockedReason('');
    setIsCheckingPeaDuplicates(false);
    setScenarioAnalysisData(null);
    setScenario2ExitRows([]);
    setCsvFileObj(null);
    setCsvParsedRows([]);
    setSelectedCsvOption(null);
    setOption1ReviewList([]);
    setOption2ReviewList([]);
    const fileInput = document.getElementById('file-upload-input') as HTMLInputElement;
    if (fileInput) fileInput.value = '';
  };

  const startPeaDuplicateCheckingProcess = async (headerRow: string[], dataRows: string[][]) => {
    setIsCheckingPeaDuplicates(true);
    setOption2StatusMsg('Checking PEA numbers against all 12 regional Google Sheets...');

    try {
      // 1. Cross-check for difference values between each column of input CSV and database
      const scenarioAnalysis = evaluateCsvRegistrationScenarios(dataRows, headerRow);

      // Case 1: If no duplicated PEA number has found in database this will mark as a new asset registration.
      // A normal process for new asset register shall be commenced.
      if (scenarioAnalysis.uniquePeaRows.length === dataRows.length) {
        console.log(`[CSV Asset Registration] No duplicated PEA numbers found in database. Marking as new asset registration and commencing normal registration process.`);
        const rows = [headerRow, ...dataRows];
        setCsvParsedRows(rows);
        setValidationErrors([]);
        setOption2StatusMsg('');
        await handleSelectOption1(rows);
        return;
      }

      // Case 2: Duplicated PEA number found in database
      // Cross-check difference values between each column of input CSV and database
      const hasAnyColumnDiffs = scenarioAnalysis.scenario1Rows.some(r => r.columnDiffs.length > 0) ||
        scenarioAnalysis.scenario3Rows.some(r => r.columnDiffs.length > 0) ||
        scenarioAnalysis.scenarioDiffAdsAaRows.length > 0;

      // Sub-case 2A: Found no change when comparison between uploaded CSV file and database
      // (Using the original data or found no change -> exit the uploading process)
      if (!hasAnyColumnDiffs && scenarioAnalysis.uniquePeaRows.length === 0) {
        console.log(`[CSV Asset Registration] Duplicated PEA found with existing ADS/AA and no column changes detected. Exiting upload process.`);
        setScenario2ExitRows(scenarioAnalysis.scenario2Rows.length > 0 ? scenarioAnalysis.scenario2Rows : scenarioAnalysis.allScenarioRecords);
        setShowScenario2ExitModal(true);
        setCsvFileObj(null);
        setCsvParsedRows([]);
        setSelectedCsvOption(null);
        setOption1ReviewList([]);
        setOption2ReviewList([]);
        const fileInput = document.getElementById('file-upload-input') as HTMLInputElement;
        if (fileInput) fileInput.value = '';
        return;
      }

      // Sub-case 2B: Differences found in some column(s)
      // Pop-up will ask user to decide whether they want to do an update on another column
      // or exit the uploading process (using original data)
      setSavedHeaderRowForAutoResolve(headerRow);
      setSavedDataRowsForAutoResolve(dataRows);
      setScenarioAnalysisData(scenarioAnalysis);
      setShowScenarioResolutionModal(true);
    } catch (err: any) {
      console.error('Error during PEA duplicate checking process:', err);
      alert(`Error checking PEA duplicates: ${err.message || err}`);
    } finally {
      setIsCheckingPeaDuplicates(false);
      setOption2StatusMsg('');
    }
  };

  const handleChooseOption1FromModal = async () => {
    if (isOption1Locked) {
      alert(option1LockedReason || "Option 1 is locked. All 3 numbers (PEA, ADS, AA) already exist in the database with differences in other columns. Please select Option 2 to update.");
      return;
    }
    setShowImportOptionModal(false);
    setSelectedCsvOption(1);
    await startPeaDuplicateCheckingProcess(savedHeaderRowForAutoResolve, savedDataRowsForAutoResolve);
  };

  const handleChooseOption2FromModal = async () => {
    setShowImportOptionModal(false);
    setSelectedCsvOption(2);
    if (isOption1Locked) {
      await startPeaDuplicateCheckingProcess(savedHeaderRowForAutoResolve, savedDataRowsForAutoResolve);
    } else {
      const rowsToUse = [savedHeaderRowForAutoResolve, ...savedDataRowsForAutoResolve];
      await handleSelectOption2(rowsToUse);
    }
  };

  const handleExecuteScenarioUpdates = async () => {
    if (!scenarioAnalysisData) return;
    setIsSavingScenarioUpdates(true);
    setScenarioSaveStatusMsg('Preparing database updates across regional sheets...');

    try {
      const recordsToUpdate = [
        ...scenarioAnalysisData.scenario1Rows,
        ...scenarioAnalysisData.scenario3Rows.filter(r => r.columnDiffs.some((d: any) => d.useNewValue))
      ];

      if (recordsToUpdate.length === 0) {
        alert('All existing database values were retained. No changes were made to the database.');
        setIsSavingScenarioUpdates(false);
        setShowScenarioResolutionModal(false);
        if (scenarioAnalysisData.uniquePeaRows.length > 0) {
          const uniqueRows = [savedHeaderRowForAutoResolve, ...scenarioAnalysisData.uniquePeaRows.map(u => u.row)];
          setCsvParsedRows(uniqueRows);
          await handleSelectOption1(uniqueRows);
        } else {
          handleExitScenarioUpload();
        }
        return;
      }

      // Phase 1: Group batch updates across all 12 regional sheets
      let masterSheets: string[] = [];
      try {
        const masterMap = await getMasterSpreadsheetsMap(activeToken, false);
        masterSheets = Object.values(masterMap.spreadsheets || {}).filter(Boolean);
      } catch (e) {}
      const sheetsToCheck = Array.from(new Set([
        ...(spreadsheetIds || []),
        ...(spreadsheetId ? [spreadsheetId] : []),
        ...masterSheets
      ])).filter(Boolean);
      const cachedSheetsData: Record<string, CableAsset[]> = {};

      setScenarioSaveStatusMsg('Locating asset records across all 12 regional spreadsheets...');
      if (sheetsToCheck.length > 0) {
        await Promise.all(
          sheetsToCheck.map(async (sId) => {
            try {
              const res = await fetchSheetsData(activeToken, sId);
              cachedSheetsData[sId] = Array.isArray(res) ? res : ((res as any)?.assets || []);
            } catch (e) {
              console.warn(`Failed fetching sheet ${sId}:`, e);
              cachedSheetsData[sId] = [];
            }
          })
        );
      }

      const batchUpdatesBySheet: Record<string, { range: string; values: any[][] }[]> = {};
      const updatedAssetIds: string[] = [];

      for (let i = 0; i < recordsToUpdate.length; i++) {
        const item = recordsToUpdate[i];
        const targetPea = (item.peaNumber || '').trim();

        let foundLocations: { spreadsheetId: string; rowIndex: number; rowData: any }[] = [];
        for (const sId of sheetsToCheck) {
          const sheetRowsData = cachedSheetsData[sId] || [];
          sheetRowsData.forEach((ast, assetIndex) => {
            if (ast.peaNumber && ast.peaNumber.trim().toLowerCase() === targetPea.toLowerCase()) {
              foundLocations.push({
                spreadsheetId: sId,
                rowIndex: assetIndex + 2,
                rowData: ast
              });
            }
          });
        }

        if (foundLocations.length === 0) {
          console.warn(`Could not locate PEA ${targetPea} in fetched sheets.`);
          continue;
        }

        const match = foundLocations[0];
        const existing = match.rowData;

        const getValForSheetCol = (sheetColIdx: number, fallbackDbVal: any) => {
          const diff = item.columnDiffs.find((d: any) => d.sheetColIdx === sheetColIdx);
          if (diff && diff.useNewValue) {
            return diff.csvVal;
          }
          return fallbackDbVal !== undefined && fallbackDbVal !== null ? fallbackDbVal : '';
        };

        const updatedAds = item.scenario === 1 ? (item.csvAds || existing.assetNumber || '') : (existing.assetNumber || '');
        const updatedAa = item.scenario === 1 ? (item.csvAa || existing.adsNumber || '') : (existing.adsNumber || '');

        const fullRowValues = [
          existing.number,
          getBangkokTimestamp(),
          existing.operatorName || (user?.name || user?.email || 'CSV Update'),
          getValForSheetCol(3, existing.voltageLevel),
          getValForSheetCol(4, existing.city),
          getValForSheetCol(5, existing.equipmentType),
          getValForSheetCol(6, existing.manufacturer),
          normalizeCountryToFullName(getValForSheetCol(7, existing.country)),
          getValForSheetCol(8, existing.locationType),
          getValForSheetCol(9, existing.substationName),
          getValForSheetCol(10, existing.landmark || 'Primary Feeder Line'),
          existing.gps ? `${existing.gps.lat}, ${existing.gps.lng}` : '13.7563, 100.5018',
          getValForSheetCol(12, existing.yearOfRegistration),
          existing.peaNumber,
          updatedAds,
          updatedAa,
          getValForSheetCol(16, existing.productionMonth || ''),
          getValForSheetCol(17, existing.installationDate || ''),
          getValForSheetCol(18, existing.wbs || ''),
          getValForSheetCol(19, existing.businessType || ''),
          getValForSheetCol(20, existing.costCenter || ''),
          getValForSheetCol(21, existing.gistag || ''),
          getValForSheetCol(22, (existing.class === 'Z_RU' || !existing.class) ? getDefaultClassForEquipmentType(existing.equipmentType || '') : existing.class),
          getValForSheetCol(23, existing.contractNumber || ''),
          getValForSheetCol(24, existing.feeder || ''),
          getValForSheetCol(25, existing.substationId || ''),
          getValForSheetCol(26, existing.operateId || ''),
          getValForSheetCol(27, existing.serialNumber || ''),
          getValForSheetCol(28, existing.model || ''),
          getValForSheetCol(29, existing.workOrder || ''),
          getValForSheetCol(30, existing.size || ''),
          getValForSheetCol(31, existing.assetValue || ''),
          existing.equipmentId || '',
          getValForSheetCol(33, existing.qrDocument || ''),
          getValForSheetCol(34, existing.phase || ''),
          // Preserve or update Columns AJ-AR based on detected CSV origin
          (() => {
            const isZmmeUpload = detectedCsvOrigin?.origin === 'ZMME020' || detectedCsvOrigin?.origin === 'RAW_ZMME020_THAI';
            return isZmmeUpload
              ? REG_METHOD_ZMME020
              : normalizeRegistrationMethod(existing.registrationMethod);
          })(),
          (() => {
            const ser = csvSerDataRows[item.csvRowIndex];
            const isZmmeUpload = detectedCsvOrigin?.origin === 'ZMME020' || detectedCsvOrigin?.origin === 'RAW_ZMME020_THAI';
            return isZmmeUpload ? (ser?.materialCode || existing.materialCode || '') : (existing.materialCode || '');
          })(),
          (() => {
            const ser = csvSerDataRows[item.csvRowIndex];
            const isZmmeUpload = detectedCsvOrigin?.origin === 'ZMME020' || detectedCsvOrigin?.origin === 'RAW_ZMME020_THAI';
            return isZmmeUpload ? (ser?.batch || existing.batch || 'N') : (existing.batch || '');
          })(),
          (() => {
            const ser = csvSerDataRows[item.csvRowIndex];
            const isZmmeUpload = detectedCsvOrigin?.origin === 'ZMME020' || detectedCsvOrigin?.origin === 'RAW_ZMME020_THAI';
            return isZmmeUpload ? (ser?.poNumber || existing.poNumber || '') : (existing.poNumber || '');
          })(),
          (() => {
            const ser = csvSerDataRows[item.csvRowIndex];
            const isZmmeUpload = detectedCsvOrigin?.origin === 'ZMME020' || detectedCsvOrigin?.origin === 'RAW_ZMME020_THAI';
            return isZmmeUpload ? (ser?.poItem || existing.poItem || '') : (existing.poItem || '');
          })(),
          (() => {
            const ser = csvSerDataRows[item.csvRowIndex];
            const isZmmeUpload = detectedCsvOrigin?.origin === 'ZMME020' || detectedCsvOrigin?.origin === 'RAW_ZMME020_THAI';
            return isZmmeUpload ? (ser?.maintenanceArea || existing.maintenanceArea || '') : (existing.maintenanceArea || '');
          })(),
          (() => {
            const ser = csvSerDataRows[item.csvRowIndex];
            const isZmmeUpload = detectedCsvOrigin?.origin === 'ZMME020' || detectedCsvOrigin?.origin === 'RAW_ZMME020_THAI';
            return isZmmeUpload ? (ser?.warrantyUpdateIndicator ?? existing.warrantyUpdateIndicator ?? '') : (existing.warrantyUpdateIndicator || '');
          })(),
          (() => {
            const ser = csvSerDataRows[item.csvRowIndex];
            const isZmmeUpload = detectedCsvOrigin?.origin === 'ZMME020' || detectedCsvOrigin?.origin === 'RAW_ZMME020_THAI';
            return isZmmeUpload ? (ser?.warrantyStartDate || existing.warrantyStartDate || '') : (existing.warrantyStartDate || '');
          })(),
          (() => {
            const ser = csvSerDataRows[item.csvRowIndex];
            const isZmmeUpload = detectedCsvOrigin?.origin === 'ZMME020' || detectedCsvOrigin?.origin === 'RAW_ZMME020_THAI';
            return isZmmeUpload ? (ser?.warrantyEndDate || existing.warrantyEndDate || '') : (existing.warrantyEndDate || '');
          })()
        ];

        if (!batchUpdatesBySheet[match.spreadsheetId]) {
          batchUpdatesBySheet[match.spreadsheetId] = [];
        }
        batchUpdatesBySheet[match.spreadsheetId].push({
          range: `'General Information'!A${match.rowIndex}:AR${match.rowIndex}`,
          values: [fullRowValues]
        });

        // Update local memory
        const localIdx = assets.findIndex(a => a.peaNumber && a.peaNumber.trim().toLowerCase() === targetPea.toLowerCase());
        if (localIdx !== -1) {
          const t = assets[localIdx];
          if (item.scenario === 1) {
            t.assetNumber = updatedAds;
            t.adsNumber = updatedAa;
          }
          item.columnDiffs.forEach((d: any) => {
            if (d.useNewValue && d.dbField !== 'peaNumber' && d.dbField !== 'assetNumber' && d.dbField !== 'adsNumber') {
              (t as any)[d.dbField] = d.csvVal;
            }
          });
          t.latestUpdatedAt = getBangkokTimestamp();
          t.latestUpdatedBy = user?.name || user?.email || 'CSV Update';
          t.isEdited = true;
          updatedAssetIds.push(t.equipmentId || targetPea);
        }
      }

      // Phase 2: Save batch updates
      const sheetIdsList = Object.keys(batchUpdatesBySheet);
      for (let sIdx = 0; sIdx < sheetIdsList.length; sIdx++) {
        const sId = sheetIdsList[sIdx];
        const updates = batchUpdatesBySheet[sId];
        setScenarioSaveStatusMsg(`Saving ${updates.length} records to sheet ${sIdx + 1}/${sheetIdsList.length}...`);
        await batchUpdateSheetRows(activeToken, sId, updates);
      }

      // Phase 3: Log activity & notify
      const editorName = user?.name || user?.email || 'Admin';
      const bangkokTime = getBangkokTimestamp();
      logAssetActivity({
        type: 'edit',
        source: 'csv_scenario_update',
        equipmentId: updatedAssetIds[0] || 'Multiple Assets',
        equipmentType: 'Cable Asset',
        voltageLevel: '115 kV',
        area: 'PEA Regional',
        operatorName: editorName,
        userEmail: user?.email,
        timestamp: bangkokTime,
        details: `Saved CSV updates for ${recordsToUpdate.length} asset records across database sheets.`,
        changedFields: ['Scenario CSV Updates']
      }).catch(e => console.warn('Activity log failed:', e));

      sendAdminNotification({
        type: 'edit',
        title: 'Asset Records Updated via CSV',
        message: `${editorName} updated ${recordsToUpdate.length} asset records in Google Sheets.`,
        equipmentId: updatedAssetIds[0] || 'Multiple Assets',
        operatorName: editorName,
        userEmail: user?.email || '',
        timestamp: bangkokTime,
        details: `Updated ${recordsToUpdate.length} assets with SAP ADS/AA & reviewed column data.`,
        area: 'Regional'
      }).catch(e => console.warn('Notification failed:', e));

      invalidateFastRegionalIdentifierCache();
      setCommitSuccess(`Successfully updated ${recordsToUpdate.length} asset records in the database!`);
      setShowScenarioResolutionModal(false);

      if (scenarioAnalysisData.uniquePeaRows.length > 0) {
        const uniqueRows = [savedHeaderRowForAutoResolve, ...scenarioAnalysisData.uniquePeaRows.map(u => u.row)];
        setCsvParsedRows(uniqueRows);
        await handleSelectOption1(uniqueRows);
      } else {
        handleExitScenarioUpload();
      }
    } catch (err: any) {
      console.error('Failed saving scenario updates:', err);
      alert(`Error updating assets in database: ${err.message}`);
    } finally {
      setIsSavingScenarioUpdates(false);
      setScenarioSaveStatusMsg('');
    }
  };

  const handleResolvePeaStop = () => {
    setShowPeaDuplicateModal(false);
    setPeaDuplicateConflicts([]);
    setSavedDataRowsForAutoResolve([]);
    setSavedHeaderRowForAutoResolve([]);
    setCsvFileObj(null);
    setSelectedCsvOption(null);
    setOption1ReviewList([]);
    setOption2ReviewList([]);
    setCanUpdateAdsAaFromCsv(false);
    const fileInput = document.getElementById('file-upload-input') as HTMLInputElement;
    if (fileInput) fileInput.value = '';
  };

  const handleResolvePeaAutoGenerate = () => {
    // Collect all existing PEA numbers to feed the sequence checker and prevent any duplicate generations
    const allCollectedAssets: { pea: string; area: string }[] = [];
    assets.forEach(asset => {
      const pea = (asset.peaNumber || '').trim();
      allCollectedAssets.push({ pea, area: asset.city || (asset as any).area || 'Regional' });
    });

    const usedSeqMap = new Map<string, Set<number>>();
    const resolvedRows = savedDataRowsForAutoResolve.map((row, idx) => {
      // Check if this row had a PEA duplicate
      const isDuplicateRow = peaDuplicateConflicts.some(conflict => conflict.csvRowIndex === idx);
      if (!isDuplicateRow) {
        return row; // Keep row as-is
      }

      // Generate a brand new unique PEA number for this row
      const rawVolt = (row[0] || '115').trim();
      const rawArea = (row[1] || 'N1').trim();
      const rawCity = (row[2] || rawArea).trim();
      const rawLoc = (row[4] || '').trim();
      const rawEqType = (row[7] || 'Underground Cable').trim();
      const size = (row[8] || '').trim();
      const yearOfRegistration = (row[16] || String(new Date().getFullYear())).trim();
      const rawInstDate = (row[21] || new Date().toISOString().split('T')[0]).trim();

      const volt = normalizeVoltageLevel(rawVolt, rawEqType);
      const eqType = normalizeEquipmentType(rawEqType, '', '', volt);
      const locationType = normalizeLocationType(rawLoc, volt);
      const installationDate = normalizeInstallationDate(rawInstDate);

      const autoPea = generateAutoPeaForCsvRow(volt, eqType, locationType, size, allCollectedAssets, installationDate, yearOfRegistration, usedSeqMap);
      if (autoPea) {
        allCollectedAssets.push({ pea: autoPea, area: rawArea });
        
        // Return updated row with new unique PEA number (index 9)
        const updatedRow = [...row];
        updatedRow[9] = autoPea;
        return updatedRow;
      }
      return row;
    });

    // Reconstruct the csvParsedRows with header and the resolved rows!
    const finalRows = [savedHeaderRowForAutoResolve, ...resolvedRows];
    setCsvParsedRows(finalRows);
    setValidationErrors([]);
    setShowPeaDuplicateModal(false);
    setPeaDuplicateConflicts([]);
    setSavedDataRowsForAutoResolve([]);
    setSavedHeaderRowForAutoResolve([]);
    setSelectedCsvOption(null);
    setOption1ReviewList([]);
    setCanUpdateAdsAaFromCsv(false);
  };

  const handleResolvePeaUpdateAdsAa = () => {
    const fullRows = [savedHeaderRowForAutoResolve, ...savedDataRowsForAutoResolve];
    setShowPeaDuplicateModal(false);
    setPeaDuplicateConflicts([]);
    setSavedDataRowsForAutoResolve([]);
    setSavedHeaderRowForAutoResolve([]);
    setValidationErrors([]);
    setCanUpdateAdsAaFromCsv(false);

    setCsvParsedRows(fullRows);
    handleSelectOption2(fullRows);
  };

  const findCsvDuplicateConflicts = (
    dataRows: string[][],
    existingAssetsList: CableAsset[],
    calculatedPeas?: string[]
  ): CsvDuplicateConflict[] => {
    const conflicts: CsvDuplicateConflict[] = [];

    // Pre-allocate Map structures for O(1) instant duplicate checks
    const existingPeaMap = new Map<string, { asset: CableAsset; source: string }>();
    const existingAdsMap = new Map<string, { asset: CableAsset; source: string }>();
    const existingAaMap = new Map<string, { asset: CableAsset; source: string }>();

    // Single-pass indexing of all system assets
    for (let aIdx = 0; aIdx < existingAssetsList.length; aIdx++) {
      const asset = existingAssetsList[aIdx];
      const areaStr = asset.city || (asset as any).area || 'Central Database';
      const pea = normalizeIdentifier(asset.peaNumber);
      const ads = normalizeIdentifier(asset.adsNumber) || normalizeIdentifier(asset.assetNumber);
      const aa = normalizeIdentifier(asset.assetNumber) || normalizeIdentifier(asset.adsNumber);

      if (pea && !existingPeaMap.has(pea)) {
        existingPeaMap.set(pea, { asset, source: areaStr });
      }
      if (ads && !existingAdsMap.has(ads)) {
        existingAdsMap.set(ads, { asset, source: areaStr });
      }
      if (aa && !existingAaMap.has(aa)) {
        existingAaMap.set(aa, { asset, source: areaStr });
      }
    }

    // Track internal CSV duplicates to prevent multiple rows in the same file from using the same ID
    const seenCsvAds = new Map<string, number>();
    const seenCsvAa = new Map<string, number>();
    const seenCsvPea = new Map<string, number>();

    for (let i = 0; i < dataRows.length; i++) {
      const cols = dataRows[i];
      const rowNum = i + 2; // Row 1 is header

      if (cols.every(cell => !cell || cell.trim() === '') || (!cols[0] || cols[0].trim() === '')) {
        break; // Stop at empty row
      }

      const rawVolt = (cols[0] || '').trim();
      const rawArea = (cols[1] || '').trim();
      const rawAdsNumber = normalizeIdentifier(cols[5]); // Col F: Equipment Number ADS
      const rawAssetNumber = normalizeIdentifier(cols[6]); // Col G: Account Asset Number AA
      const rawEqType = (cols[7] || '').trim();
      const rawPeaInCsv = normalizeIdentifier(cols[9]); // Col J: PEA Number (if present in CSV)
      const rawSubstation = (cols[17] || '').trim();
      const rawLandmark = (cols[20] || '').trim();

      const autoAssignedPea = calculatedPeas && calculatedPeas[i]
        ? normalizeIdentifier(calculatedPeas[i])
        : '';

      const rowDetails = {
        equipmentType: rawEqType,
        voltageLevel: rawVolt,
        substationName: rawSubstation,
        area: rawArea,
        landmark: rawLandmark
      };

      // 1. Cross-Check PEA Number against Existing Assets
      const peaToCheck = rawPeaInCsv || autoAssignedPea;
      if (peaToCheck) {
        if (existingPeaMap.has(peaToCheck)) {
          const existing = existingPeaMap.get(peaToCheck)!;
          conflicts.push({
            rowNum,
            conflictType: 'PEA Number',
            conflictValue: peaToCheck,
            source: 'Existing System Asset',
            existingAssetInfo: {
              equipmentId: existing.asset.equipmentId,
              peaNumber: existing.asset.peaNumber,
              adsNumber: existing.asset.adsNumber,
              assetNumber: existing.asset.assetNumber,
              substationName: existing.asset.substationName,
              area: existing.source,
              voltageLevel: existing.asset.voltageLevel,
              equipmentType: existing.asset.equipmentType
            },
            rowDetails
          });
        }
      }

      // 2. Cross-Check Equipment Number (ADS) against Existing Assets
      if (rawAdsNumber) {
        if (existingAdsMap.has(rawAdsNumber)) {
          const existing = existingAdsMap.get(rawAdsNumber)!;
          conflicts.push({
            rowNum,
            conflictType: 'Equipment Number (ADS)',
            conflictValue: rawAdsNumber,
            source: 'Existing System Asset',
            existingAssetInfo: {
              equipmentId: existing.asset.equipmentId,
              peaNumber: existing.asset.peaNumber,
              adsNumber: existing.asset.adsNumber,
              assetNumber: existing.asset.assetNumber,
              substationName: existing.asset.substationName,
              area: existing.source,
              voltageLevel: existing.asset.voltageLevel,
              equipmentType: existing.asset.equipmentType
            },
            rowDetails
          });
        }
      }

      // 3. Cross-Check Account Asset Number (AA) against Existing Assets
      if (rawAssetNumber) {
        if (existingAaMap.has(rawAssetNumber)) {
          const existing = existingAaMap.get(rawAssetNumber)!;
          conflicts.push({
            rowNum,
            conflictType: 'Account Asset Number (AA)',
            conflictValue: rawAssetNumber,
            source: 'Existing System Asset',
            existingAssetInfo: {
              equipmentId: existing.asset.equipmentId,
              peaNumber: existing.asset.peaNumber,
              adsNumber: existing.asset.adsNumber,
              assetNumber: existing.asset.assetNumber,
              substationName: existing.asset.substationName,
              area: existing.source,
              voltageLevel: existing.asset.voltageLevel,
              equipmentType: existing.asset.equipmentType
            },
            rowDetails
          });
        }
      }

      // 4. Internal CSV Duplicate Cross-Checks
      if (rawAdsNumber) {
        if (seenCsvAds.has(rawAdsNumber)) {
          const prevRow = seenCsvAds.get(rawAdsNumber)!;
          conflicts.push({
            rowNum,
            conflictType: 'Equipment Number (ADS)',
            conflictValue: rawAdsNumber,
            source: 'Internal CSV Duplicate',
            conflictingRowIndex: prevRow,
            rowDetails
          });
        } else {
          seenCsvAds.set(rawAdsNumber, rowNum);
        }
      }

      if (rawAssetNumber) {
        if (seenCsvAa.has(rawAssetNumber)) {
          const prevRow = seenCsvAa.get(rawAssetNumber)!;
          conflicts.push({
            rowNum,
            conflictType: 'Account Asset Number (AA)',
            conflictValue: rawAssetNumber,
            source: 'Internal CSV Duplicate',
            conflictingRowIndex: prevRow,
            rowDetails
          });
        } else {
          seenCsvAa.set(rawAssetNumber, rowNum);
        }
      }

      if (peaToCheck) {
        if (seenCsvPea.has(peaToCheck)) {
          const prevRow = seenCsvPea.get(peaToCheck)!;
          conflicts.push({
            rowNum,
            conflictType: 'PEA Number',
            conflictValue: peaToCheck,
            source: 'Internal CSV Duplicate',
            conflictingRowIndex: prevRow,
            rowDetails
          });
        } else {
          seenCsvPea.set(peaToCheck, rowNum);
        }
      }
    }

    return conflicts;
  };

  const parseCsvLine = (line: string, delimiter: string = ','): string[] => {
    const result: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const char = line[i];
      if (char === '"') {
        if (inQuotes && line[i + 1] === '"') {
          // Escaped double quotes "" inside quoted field
          current += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (char === delimiter && !inQuotes) {
        result.push(current.trim().replace(/^"|"$/g, ''));
        current = '';
      } else {
        current += char;
      }
    }
    result.push(current.trim().replace(/^"|"$/g, ''));
    return result;
  };

  const parseCSVFile = async (file: File) => {
    setCsvFileObj(file);
    try {
      const buffer = await file.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      let text = '';

      // Check UTF-16 LE/BE BOMs (Common when exporting "Unicode Text" from Excel)
      if (bytes.length >= 2 && bytes[0] === 0xFF && bytes[1] === 0xFE) {
        text = new TextDecoder('utf-16le').decode(bytes.subarray(2));
      } else if (bytes.length >= 2 && bytes[0] === 0xFE && bytes[1] === 0xFF) {
        text = new TextDecoder('utf-16be').decode(bytes.subarray(2));
      } else if (bytes.length >= 3 && bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF) {
        // UTF-8 with BOM
        text = new TextDecoder('utf-8').decode(bytes.subarray(3));
      } else {
        // Test decoding with both Windows-874 / TIS-620 (standard Thai Windows CSV) and UTF-8
        let utf8Text = '';
        let thaiText = '';

        try {
          const utf8Decoder = new TextDecoder('utf-8', { fatal: true });
          utf8Text = utf8Decoder.decode(bytes);
        } catch (e) {
          // Not strict UTF-8
        }

        try {
          const thaiDecoder = new TextDecoder('windows-874');
          thaiText = thaiDecoder.decode(bytes);
        } catch (e) {
          try {
            const tisDecoder = new TextDecoder('tis-620');
            thaiText = tisDecoder.decode(bytes);
          } catch (e2) {}
        }

        // Count Thai characters \u0E00-\u0E7F in both decoded texts
        const thaiInUtf8 = (utf8Text.match(/[\u0E00-\u0E7F]/g) || []).length;
        const thaiInThai = (thaiText.match(/[\u0E00-\u0E7F]/g) || []).length;
        const badInUtf8 = (utf8Text.match(/[\uFFFD]/g) || []).length;

        if (thaiInThai > thaiInUtf8 || (!utf8Text && thaiText)) {
          text = thaiText;
        } else if (utf8Text && badInUtf8 === 0) {
          text = utf8Text;
        } else if (thaiText) {
          text = thaiText;
        } else {
          text = new TextDecoder('utf-8').decode(bytes);
        }
      }

      // Remove UTF-8 Byte Order Mark (BOM) if present
      if (text.charCodeAt(0) === 0xFEFF) {
        text = text.slice(1);
      }

      if (!text) return;
      const lines = text.split(/\r?\n/).map(l => l.trim()).filter(l => l.length > 0);
      if (lines.length <= 1) {
        setValidationErrors(["CSV file is empty or only contains headers."]);
        return;
      }

      // Auto-detect delimiter (comma vs semicolon vs tab)
      const firstLine = lines[0];
      let delimiter = ',';
      const commaCount = (firstLine.match(/,/g) || []).length;
      const semiCount = (firstLine.match(/;/g) || []).length;
      const tabCount = (firstLine.match(/\t/g) || []).length;
      if (semiCount > commaCount && semiCount > tabCount) {
        delimiter = ';';
      } else if (tabCount > commaCount && tabCount > semiCount) {
        delimiter = '\t';
      }

      const allParsedRows = lines.map(line => parseCsvLine(line, delimiter));
      if (allParsedRows.length <= 1) {
        setValidationErrors(["CSV file is empty or only contains headers."]);
        return;
      }

      const headerRow = allParsedRows[0];
      const rawDataRows = allParsedRows.slice(1);

      // Auto-detect uploaded CSV origin: Legacy ZPMC001 vs Mixed ZMME020 vs Raw Thai ZMME020
      const originDetection = detectCsvTemplateOrigin(headerRow, rawDataRows);
      setDetectedCsvOrigin(originDetection);

      // Canonical 33-column legacy header projection so downstream checks & duplicate scanners stay 100% column-safe
      const canonicalLegacyHeaderRow =
        originDetection.origin === 'ZPMC001'
          ? headerRow
          : [
              'Voltage Level', 'PEA Area', 'City', 'GPS', 'Location Type',
              'Equipment Number ADS', 'Account Asset Number AA', 'Equipment Type', 'Size',
              'PEA Number (ID)', 'Operate ID', 'Serial No', 'Manufacturer', 'Model', 'Country of Origin',
              'Production Month', 'Year of Registration', 'Substation Name', 'Substation ID',
              'Feeder', 'Landmark Location', 'Installation Date', 'WBS', 'Work Order',
              'Business Type', 'Cost Center', 'GISTAG', 'Class', 'Contract Number',
              'Asset Value', 'Equipment ID', 'QR Document', 'Phase'
            ];

      // Asset Amount Checking & Strict Trailing Empty Row Truncation:
      const validDataRows: string[][] = [];
      const extractedSerDataList: Array<{
        registrationMethod: string;
        materialCode: string;
        batch: string;
        poNumber: string;
        poItem: string;
        maintenanceArea: string;
        warrantyUpdateIndicator: string;
        warrantyStartDate: string;
        warrantyEndDate: string;
      }> = [];

      for (let i = 0; i < rawDataRows.length; i++) {
        const rawRow = rawDataRows[i];

        // 1. Check if all cells in the row are empty or whitespace
        const isAllCellsEmpty = rawRow.every(cell => !cell || cell.trim() === '');
        if (isAllCellsEmpty) {
          console.log(`[CSV Asset Count Check] Empty row encountered at row #${i + 2}. Stopping row count.`);
          break;
        }

        // Extract canonical fields header-aware (supports Legacy ZPMC001, Mixed ZMME020, and Raw Thai ZMME020)
        const canon = extractCanonicalCsvRow(rawRow, headerRow, originDetection.origin);

        // 2. Check if essential identifier columns are blank
        const isCoreDataEmpty =
          !canon.voltageLevel && !canon.peaArea && !canon.city && !canon.equipmentType && !canon.materialCode && !canon.peaNumber;
        if (isCoreDataEmpty) {
          console.log(`[CSV Asset Count Check] Empty core row encountered at row #${i + 2}. Stopping row count.`);
          break;
        }

        // Auto-normalize SAP Brand/Model casing if ZMME020 template or active mode
        const isRowZmme = originDetection.origin !== 'ZPMC001' || registrationMode === 'ZMME020';
        const resolvedBrand = isRowZmme ? (resolveSapBrand(canon.manufacturer) || canon.manufacturer) : canon.manufacturer;
        const resolvedModel = isRowZmme
          ? (resolveSapModelForBrand(resolvedBrand, canon.model) || (canon.model === '???????' ? SAP_DEFAULT_MODEL_THAI : canon.model))
          : canon.model;

        // Build canonical 33-column array for unified processing
        const transformedRow: string[] = [
          canon.voltageLevel,
          canon.peaArea,
          canon.city,
          canon.gps,
          canon.locationType,
          canon.ads,
          canon.aa,
          canon.equipmentType,
          canon.size,
          canon.peaNumber,
          canon.operateId,
          canon.serialNumber,
          resolvedBrand,
          resolvedModel,
          canon.country,
          canon.productionMonth,
          canon.yearOfRegistration,
          canon.substationName,
          canon.substationId,
          canon.feeder,
          canon.landmark,
          canon.installationDate,
          canon.wbs,
          canon.workOrder,
          canon.businessType,
          canon.costCenter,
          canon.gistag,
          canon.classVal,
          canon.contractNumber,
          canon.assetValue,
          canon.equipmentId,
          canon.qrDocument,
          canon.phase
        ];

        if (transformedRow[3] !== undefined && transformedRow[3].trim() !== '') {
          const gpsCheck = validateAndTransformCsvGps(transformedRow[3]);
          if (gpsCheck.isValid) {
            transformedRow[3] = gpsCheck.value;
          }
        }
        if (transformedRow[16] !== undefined && transformedRow[16].trim() !== '') {
          const yrCheck = validateAndTransformCsvRegistrationYear(transformedRow[16]);
          if (yrCheck.isValid) {
            transformedRow[16] = yrCheck.value;
          }
        }
        if (transformedRow[21] !== undefined && transformedRow[21].trim() !== '') {
          const dtCheck = validateAndTransformCsvInstallationDate(transformedRow[21]);
          if (dtCheck.isValid) {
            transformedRow[21] = dtCheck.value;
          }
        }

        const resolvedWarranty = resolveZmme020WarrantyDates(
          transformedRow[21],
          canon.warrantyStartDate,
          canon.warrantyEndDate
        );

        validDataRows.push(transformedRow);
        extractedSerDataList.push({
          registrationMethod:
            originDetection.origin !== 'ZPMC001'
              ? REG_METHOD_ZMME020
              : canon.registrationMethod || REG_METHOD_ZPMC001,
          materialCode: canon.materialCode,
          batch: canon.batch || (originDetection.origin !== 'ZPMC001' ? 'N' : ''),
          poNumber: canon.poNumber,
          poItem: canon.poItem,
          maintenanceArea: canon.maintenanceArea,
          warrantyUpdateIndicator: canon.warrantyUpdateIndicator,
          warrantyStartDate: resolvedWarranty.warrantyStartDate,
          warrantyEndDate: resolvedWarranty.warrantyEndDate
        });
      }

      setCsvSerDataRows(extractedSerDataList);

      if (validDataRows.length === 0) {
        setValidationErrors(["No valid asset data rows found below header (first data row is empty or missing required values)."]);
        setCsvParsedRows([]);
        return;
      }

      // =========================================================================
      // PRE-OPTION CROSS-CHECK (PEA Number, ADS Number, AA Number & Other Columns)
      // =========================================================================
      // Checking all three numbers comparison with database before user selects option 1 or 2:
      // 1. If all 3 numbers already in database and found differences in other column(s),
      //    automatically select Option 2 and lock Option 1 button.
      // 2. If all 3 numbers already in database and found no differences in other columns,
      //    pop-up message: "The asset is already registered" and exit uploading process.
      // =========================================================================
      const existingPeaMap = new Map<string, CableAsset>();
      assets.forEach(asset => {
        const p = normalizeIdentifier(asset.peaNumber);
        if (p) existingPeaMap.set(p, asset);
      });

      let recordsWithAllThreeInDb = 0;
      let recordsWithChangesCount = 0;
      let recordsWithoutChangesCount = 0;
      const unchangedRecordsList: any[] = [];
      const changedRecordsList: any[] = [];
      const uniqueRecordsList: any[] = [];

      for (let i = 0; i < validDataRows.length; i++) {
        const row = validDataRows[i];
        const rowNum = i + 2;
        const rawPea = (row[9] || '').trim();
        const normalizedPea = normalizeIdentifier(rawPea);

        // Check if PEA number is found in database
        const matchAsset = normalizedPea ? existingPeaMap.get(normalizedPea) : undefined;
        if (!matchAsset) {
          uniqueRecordsList.push({ rowNum, row, pea: rawPea });
          continue;
        }

        // Database numbers: Col 14 (assetNumber) is ADS, Col 15 (adsNumber) is AA
        const dbAds = (matchAsset.assetNumber || '').trim();
        const dbAa = (matchAsset.adsNumber || '').trim();
        const dbHasAds = Boolean(dbAds && !BLANK_IDENTIFIERS_SET.has(dbAds.toLowerCase()));
        const dbHasAa = Boolean(dbAa && !BLANK_IDENTIFIERS_SET.has(dbAa.toLowerCase()));

        // Check if all 3 numbers (PEA, ADS, AA) already exist in database
        const allThreeInDb = Boolean(matchAsset.peaNumber && dbHasAds && dbHasAa);
        if (!allThreeInDb) {
          // Asset exists in DB, but does not have both ADS and AA numbers yet
          continue;
        }

        recordsWithAllThreeInDb++;

        const columnDiffs: any[] = [];

        // Compare other columns (PEA, ADS, and AA are permanent identifiers and unable to change)
        for (const col of COMPARISON_COLUMNS) {
          const rawCsvVal = (row[col.csvIdx] || '').trim();
          const csvVal = col.dbField === 'country' ? normalizeCountryToFullName(rawCsvVal) : rawCsvVal;
          const dbVal = String(col.getDbVal(matchAsset) || '').trim();
          if (!csvVal || BLANK_IDENTIFIERS_SET.has(csvVal.toLowerCase())) {
            continue;
          }
          if (isDifferentValue(csvVal, dbVal, col.label)) {
            columnDiffs.push({
              label: col.label,
              csvVal,
              dbVal,
              csvIdx: col.csvIdx
            });
          }
        }

        if (columnDiffs.length > 0) {
          recordsWithChangesCount++;
          changedRecordsList.push({ rowNum, row, matchAsset, columnDiffs });
        } else {
          recordsWithoutChangesCount++;
          unchangedRecordsList.push({ rowNum, row, matchAsset });
        }
      }

      // -------------------------------------------------------------------------
      // SCENARIO 2: All 3 numbers already exist in database and NO differences found
      // Pop-up message will tell user that "The asset is already registered" and exit uploading process.
      // -------------------------------------------------------------------------
      if (
        recordsWithAllThreeInDb > 0 &&
        recordsWithChangesCount === 0 &&
        uniqueRecordsList.length === 0
      ) {
        console.log(`[Cross-Check Pre-Option] All 3 numbers exist in database and NO column changes found across all ${recordsWithAllThreeInDb} records. Showing "The asset is already registered" and exiting upload.`);
        const firstMatch = unchangedRecordsList[0];
        setExactMatchConflict({
          existingAsset: firstMatch.matchAsset,
          rowNum: firstMatch.rowNum,
          totalCount: unchangedRecordsList.length,
          allMatches: unchangedRecordsList
        });
        setShowExactMatchModal(true);

        // Exit uploading process immediately
        setCsvFileObj(null);
        setCsvParsedRows([]);
        setSelectedCsvOption(null);
        setOption1ReviewList([]);
        setOption2ReviewList([]);
        setShowImportOptionModal(false);
        setIsOption1Locked(false);
        setOption1LockedReason('');
        const fileInput = document.getElementById('file-upload-input') as HTMLInputElement;
        if (fileInput) fileInput.value = '';
        return;
      }

      // -------------------------------------------------------------------------
      // SCENARIO 1: All 3 numbers already exist in database BUT found difference in other column
      // Automatically select Option 2 and lock the Option 1 button (user cannot select this option).
      // *** This procedure will work only in the case that at least one of all columns
      // in database and upload CSV file has a difference value (not work when found nothing change).
      // -------------------------------------------------------------------------
      const hasAllThreeWithChanges = recordsWithAllThreeInDb > 0 && recordsWithChangesCount > 0;

      // Prepare parsed rows (canonical 33-col projection) and trigger the Import Option selector pop-up modal
      const rows = [canonicalLegacyHeaderRow, ...validDataRows];
      setCsvParsedRows(rows);
      setSavedHeaderRowForAutoResolve(canonicalLegacyHeaderRow);
      setSavedDataRowsForAutoResolve(validDataRows);
      setValidationErrors([]);
      setOption2StatusMsg('');

      if (hasAllThreeWithChanges) {
        console.log(`[Cross-Check Pre-Option] All 3 numbers exist in database with differences in other columns. Auto-selecting Option 2 and locking Option 1.`);
        setIsOption1Locked(true);
        setOption1LockedReason(
          `All 3 numbers (PEA, ADS, AA) already exist in database with changed column values detected (${recordsWithChangesCount} record${recordsWithChangesCount > 1 ? 's' : ''}). Option 1 (New Asset Registration) cannot be selected. Option 2 has been automatically selected.`
        );
        setSelectedCsvOption(2);
      } else {
        setIsOption1Locked(false);
        setOption1LockedReason('');
        setSelectedCsvOption(null);
      }

      // Open pop-up modal asking user to select import option
      setShowImportOptionModal(true);
      return;
    } catch (err) {
      console.error("Error decoding CSV file:", err);
      setValidationErrors(["Failed to read or decode CSV file."]);
    }
  };

  const generateAutoPeaForCsvRow = (
    volt: string, 
    eqType: string, 
    locType: string, 
    sz: string, 
    allCollectedAssets: { pea: string; area: string }[], 
    installationDate?: string,
    regYear?: string,
    usedSeqMap?: Map<string, Set<number>>
  ) => {
    // Distribution Circuit assets do not generate a new PEA number
    const eqLower = (eqType || '').toLowerCase();
    if (eqLower.includes('distribution circuit') || eqLower === 'distribution circuit') {
      return '';
    }

    // New Concept: PEA Number is generated using Column R "Installation Date" year converted to Buddhist Era (BE)
    const dateOrYearStr = (installationDate && installationDate.trim()) ? installationDate : (regYear || '');
    const { patternPrefix } = getPeaProtocolSpec({
      equipmentType: eqType,
      voltage: volt,
      locationType: locType,
      size: sz,
      yearOrDate: dateOrYearStr
    });
    
    // Fast O(1) sequence number resolution if map provided
    let usedSeqNumbers: Set<number>;
    if (usedSeqMap) {
      const existingSet = usedSeqMap.get(patternPrefix.toUpperCase());
      if (existingSet) {
        usedSeqNumbers = existingSet;
      } else {
        usedSeqNumbers = new Set<number>();
        usedSeqMap.set(patternPrefix.toUpperCase(), usedSeqNumbers);
      }
    } else {
      usedSeqNumbers = new Set<number>();
      allCollectedAssets.forEach(item => {
        const peaStr = (item.pea || '').trim().toUpperCase();
        if (peaStr.startsWith(patternPrefix.toUpperCase())) {
          const remainder = peaStr.slice(patternPrefix.length);
          const num = parseInt(remainder, 10);
          if (!isNaN(num) && num >= 0 && num <= 9999 && remainder.length <= 4) {
            usedSeqNumbers.add(num);
          } else if (!isNaN(num) && remainder.length > 4) {
            const last4 = parseInt(remainder.slice(-4), 10);
            if (!isNaN(last4) && last4 >= 0 && last4 <= 9999) {
              usedSeqNumbers.add(last4);
            }
          }
        }
      });
    }

    // Find the first unused sequence number starting from 1 up to 9999
    let nextSeq = 1;
    while (usedSeqNumbers.has(nextSeq) && nextSeq <= 9999) {
      nextSeq++;
    }

    if (nextSeq > 9999) {
      if (!usedSeqNumbers.has(0)) {
        nextSeq = 0;
      } else {
        for (let i = 0; i <= 9999; i++) {
          if (!usedSeqNumbers.has(i)) {
            nextSeq = i;
            break;
          }
        }
        if (nextSeq > 9999) nextSeq = 9999;
      }
    }

    usedSeqNumbers.add(nextSeq);
    const seqStr = String(nextSeq).padStart(4, '0');
    return `${patternPrefix}${seqStr}`;
  };

  const handleCancelCsvUpload = () => {
    setSelectedCsvOption(null);
    setOption1ReviewList([]);
    setOption2ReviewList([]);
    setCsvFileObj(null);
    setCsvParsedRows([]);
    setDetectedCsvOrigin(null);
    setCsvSerDataRows([]);
    setOption2StatusMsg('');
    setShowImportOptionModal(false);
    setShowExactMatchModal(false);
    setExactMatchConflict(null);
    setIsOption1Locked(false);
    setOption1LockedReason('');
    const fileInput = document.getElementById('file-upload-input') as HTMLInputElement;
    if (fileInput) fileInput.value = '';
  };

  const handleSelectOption1 = async (explicitRows?: string[][]) => {
    const sourceRows = explicitRows || csvParsedRows;
    if (sourceRows.length <= 1) return;
    setSelectedCsvOption(1);
    setIsLoadingOption1Review(true);
    setOption1ReviewList([]);

    try {
      const allCollectedAssets: { pea: string; area: string }[] = [];
      
      // High-speed regional asset lookup using fast identifier cache & lightweight General Information rows
      const allCollectedFullAssets: CableAsset[] = await fetchFastRegionalIdentifiers(activeToken, assets);
      const usedSeqMap = new Map<string, Set<number>>();

      // Single-pass indexing of existing PEA numbers and sequence numbers by prefix
      allCollectedFullAssets.forEach(asset => {
        const pea = (asset.peaNumber || '').trim();
        if (pea && pea !== 'N/A') {
          allCollectedAssets.push({ pea, area: asset.city || (asset as any).area || 'Regional' });
          const peaUpper = pea.toUpperCase();
          const dashIdx = peaUpper.indexOf('-');
          if (dashIdx !== -1 && peaUpper.length >= dashIdx + 3) {
            const prefixKey = peaUpper.substring(0, dashIdx + 3);
            const remainder = peaUpper.substring(dashIdx + 3);
            const num = parseInt(remainder, 10);
            if (!isNaN(num) && num >= 0 && num <= 9999) {
              let set = usedSeqMap.get(prefixKey);
              if (!set) {
                set = new Set<number>();
                usedSeqMap.set(prefixKey, set);
              }
              set.add(num);
            }
          }
        }
      });

      const dataRows = sourceRows.slice(1);
      const parsedReview: any[] = [];
      const batchConditionCounters: Record<string, number> = {};

      for (let i = 0; i < dataRows.length; i++) {
        const cols = dataRows[i];
        if (cols.every(cell => !cell || cell.trim() === '') || (!cols[0] || cols[0].trim() === '')) {
          break; // Stop counting if an empty row or empty first column is found
        }
        // Col A (0): Voltage Level
        // Col B (1): PEA Area
        // Col C (2): City
        // Col D (3): GPS
        // Col E (4): Location Type
        // Col F (5): Equipment Number ADS
        // Col G (6): Account Asset Number AA
        // Col H (7): Equipment Type
        // Col I (8): Size
        // Col J (9): PEA Number (Auto generated)
        // Col K (10): Operate ID
        // Col L (11): Serial No
        // Col M (12): Manufacturer
        // Col N (13): Model
        // Col O (14): Country of Origin
        // Col P (15): Production Month
        // Col Q (16): Year of registration
        // Col R (17): Substation Name
        // Col S (18): Substation ID
        // Col T (19): Feeder
        // Col U (20): Landmark Location
        // Col V (21): Installation Date
        // Col W (22): WBS
        // Col X (23): Work Order
        // Col Y (24): Business Type
        // Col Z (25): Cost Center
        // Col AA (26): GISTAG
        // Col AB (27): Class
        // Col AC (28): Contract Number

        const rawVolt = (cols[0] || '').trim();
        const rawArea = (cols[1] || '').trim();
        const rawCity = (cols[2] || '').trim();
        const rawGps = (cols[3] || '').trim();
        const rawLoc = (cols[4] || '').trim();
        const adsNumber = (cols[5] || '').trim(); // Col F
        const assetNumber = (cols[6] || '').trim(); // Col G
        const rawEqType = (cols[7] || 'Underground Cable').trim();
        const size = (cols[8] || '').trim(); // Col I: Leave blank if empty
        const operateId = (cols[10] || '').trim();
        const serialNumber = (cols[11] || '').trim();
        const manufacturer = (cols[12] || '').trim();
        const model = (cols[13] || '').trim();
        const country = normalizeCountryToFullName((cols[14] || '').trim() || getDefaultCountryForManufacturer(manufacturer) || '');
        const rawProdMonth = (cols[15] || '').trim();
        const rawYearOfReg = (cols[16] || '').trim();
        const substationName = (cols[17] || '').trim();
        const substationId = (cols[18] || '').trim();
        const feeder = (cols[19] || '').trim();
        const landmark = (cols[20] || '').trim();
        const rawInstDate = (cols[21] || '').trim();
        const wbs = (cols[22] || '').trim();
        const workOrder = (cols[23] || '').trim();
        const businessType = (cols[24] || '').trim();
        const costCenter = (cols[25] || '').trim();
        const gistag = (cols[26] || '').trim();
        const rawCls = (cols[27] || '').trim();
        const contractNumber = (cols[28] || '').trim();
        const assetValue = (cols[29] || '').trim(); // Col AD
        const inputEqId = (cols[30] || '').trim(); // Col AE (Equipment ID)
        const qrDocument = (cols[31] || '').trim(); // Col AF (QR Document)
        const phaseHeaderIdx1 = sourceRows[0]?.findIndex(h => String(h || '').trim().toLowerCase() === 'phase') ?? -1;
        const rawPhase = ((phaseHeaderIdx1 >= 0 ? cols[phaseHeaderIdx1] : cols[32]) || '').trim();
        const phase = normalizePhaseValue(rawPhase);

        // Data Integrity Checks & Auto-Transformations (8 Rules)
        const areaCheck = validateCsvPeaArea(rawArea);
        const area = areaCheck.value;

        const voltCheck = validateCsvVoltageLevel(rawVolt);
        const volt = voltCheck.value;

        const locCheck = validateCsvLocationType(rawLoc);
        const locationType = locCheck.value;

        const gpsCheck = validateAndTransformCsvGps(rawGps);
        const gps = gpsCheck.isValid ? gpsCheck.value : '';

        const cityCheck = validateCsvCityForArea(rawCity, area);
        const city = cityCheck.value;

        const prodMonthCheck = validateCsvProductionMonth(rawProdMonth);
        const productionMonth = prodMonthCheck.value;

        const yearRegCheck = validateAndTransformCsvRegistrationYear(rawYearOfReg);
        const yearOfRegistration = yearRegCheck.value;

        const instDateCheck = validateAndTransformCsvInstallationDate(rawInstDate);
        const installationDate = instDateCheck.value;

        // Safe fallbacks solely for PEA number & Equipment ID generation when a cell is currently invalid
        const safeVoltForCalc = voltCheck.isValid ? volt : normalizeVoltageLevel(rawVolt || '22', rawEqType);
        const eqType = normalizeEquipmentType(rawEqType, manufacturer, model, safeVoltForCalc);
        const cls = (rawCls === 'Z_RU' || !rawCls) ? getDefaultClassForEquipmentType(eqType) : rawCls;
        const safeLocForCalc = locCheck.isValid ? locationType : normalizeLocationType(rawLoc, safeVoltForCalc);
        const safeAreaForCalc = areaCheck.isValid ? area : 'N1';
        const safeCityForCalc = cityCheck.isValid ? city : (PEA_AREA_CITIES[safeAreaForCalc]?.[0] || 'Chiang Mai');
        const safeInstDateForCalc = instDateCheck.isValid ? installationDate : normalizeInstallationDate(rawInstDate || new Date().toISOString().split('T')[0]);
        const safeYearForCalc = yearRegCheck.isValid ? yearOfRegistration : String(new Date().getFullYear());

        // Automatically assign latest PEA number searching sheet data using Col B, A, H, I and Installation Date (Col R)
        const autoPea = generateAutoPeaForCsvRow(safeVoltForCalc, eqType, safeLocForCalc, size, allCollectedAssets, safeInstDateForCalc, safeYearForCalc, usedSeqMap);
        if (autoPea) {
          allCollectedAssets.push({ pea: autoPea, area: safeAreaForCalc });
        }

        const condParams = {
          area: safeAreaForCalc,
          voltage: safeVoltForCalc,
          year: safeYearForCalc,
          locationType: safeLocForCalc,
          equipmentType: eqType,
          city: safeCityForCalc
        };
        const prefix = getEquipmentConditionPrefix(condParams);
        if (batchConditionCounters[prefix] === undefined) {
          batchConditionCounters[prefix] = getLatestEquipmentRunningNumber(assets, condParams);
        }
        batchConditionCounters[prefix] += 1;
        const runningNum = batchConditionCounters[prefix];

        const autoEqId = generateEquipmentId({
          ...condParams,
          cityIndex: runningNum,
          peaNumber: autoPea
        });

        const serRow = csvSerDataRows[i];
        const rowRegMethod = modeKeyToMethodLabel(registrationMode);
        const resolvedWarranty1 = resolveZmme020WarrantyDates(
          installationDate,
          serRow?.warrantyStartDate,
          serRow?.warrantyEndDate
        );

        parsedReview.push({
          rowNum: i + 2,
          area,
          city,
          gps,
          rawGps,
          voltageLevel: volt,
          equipmentType: eqType,
          manufacturer,
          country,
          locationType,
          substationName,
          substationId,
          size,
          peaNumber: autoPea,
          assetNumber,
          adsNumber,
          equipmentId: inputEqId || autoEqId,
          inputEquipmentId: inputEqId,
          productionMonth,
          installationDate,
          wbs,
          businessType,
          costCenter,
          gistag,
          class: cls,
          contractNumber,
          feeder,
          landmark,
          operateId,
          serialNumber,
          model,
          workOrder,
          yearOfRegistration,
          assetValue,
          qrDocument,
          phase,
          // ZMME020 SerData fields (Cols AJ-AR)
          registrationMethod: rowRegMethod,
          materialCode: isZmme020Active ? (serRow?.materialCode || '') : '',
          batch: isZmme020Active ? (serRow?.batch || 'N') : '',
          poNumber: isZmme020Active ? (serRow?.poNumber || '') : '',
          poItem: isZmme020Active ? (serRow?.poItem || '') : '',
          maintenanceArea: isZmme020Active ? (serRow?.maintenanceArea || '') : '',
          warrantyUpdateIndicator: isZmme020Active ? (serRow?.warrantyUpdateIndicator || '') : '',
          warrantyStartDate: isZmme020Active ? resolvedWarranty1.warrantyStartDate : '',
          warrantyEndDate: isZmme020Active ? resolvedWarranty1.warrantyEndDate : ''
        });
      }

      // Comprehensive duplicate integrity check: Cross check PEA number, ADS equipment number, and AA asset number against all 12 regional sheets
      const generatedPeas = parsedReview.map(r => r.peaNumber);
      const conflicts = findCsvDuplicateConflicts(dataRows, allCollectedFullAssets, generatedPeas);

      if (conflicts.length > 0) {
        setCsvDuplicateConflicts(conflicts);
        setShowDuplicateConflictModal(true);
        setOption1ReviewList([]);
        setCsvParsedRows([]);
        setCsvFileObj(null);
        setSelectedCsvOption(null);
        setIsLoadingOption1Review(false);
        setIsProcessingOption1(false);
        const fileInput = document.getElementById('file-upload-input') as HTMLInputElement;
        if (fileInput) fileInput.value = '';
        return;
      }

      setOption1ReviewList(parsedReview);
    } catch (err: any) {
      alert(`Option 1 parse error: ${err.message}`);
    } finally {
      setIsLoadingOption1Review(false);
      setIsProcessingOption1(false);
    }
  };

  const generateAndDownloadCsv = (
    reviewList: any[],
    originalHeaders?: string[],
    originalRows?: string[][]
  ) => {
    const useZmme020Export =
      isZmme020Active ||
      detectedCsvOrigin?.origin === 'ZMME020' ||
      detectedCsvOrigin?.origin === 'RAW_ZMME020_THAI' ||
      reviewList.some((r) => isZmme020Method(r?.registrationMethod));

    if (useZmme020Export) {
      const csvContent = buildZmme020UpdatedCsvString(
        reviewList.map((rec) => ({
          registrationMethod: REG_METHOD_ZMME020,
          voltageLevel: rec.voltageLevel,
          peaArea: rec.area,
          city: rec.city,
          gps: rec.gps,
          locationType: rec.locationType,
          substationName: rec.substationName,
          substationId: rec.substationId,
          feeder: rec.feeder,
          landmark: rec.landmark,
          phase: rec.phase,
          materialCode: rec.materialCode,
          batch: rec.batch || 'N',
          equipmentType: rec.equipmentType,
          size: rec.size,
          peaNumber: (rec.equipmentType || '').toLowerCase().includes('distribution circuit') ? '' : rec.peaNumber,
          operateId: rec.operateId,
          ads: rec.adsNumber,
          aa: rec.assetNumber,
          manufacturer: rec.manufacturer,
          model: rec.model,
          serialNumber: rec.serialNumber,
          country: normalizeCountryToIso2(rec.country),
          productionMonth: rec.productionMonth,
          yearOfRegistration: rec.yearOfRegistration,
          installationDate: rec.installationDate,
          warrantyUpdateIndicator: rec.warrantyUpdateIndicator,
          warrantyStartDate: rec.warrantyStartDate,
          warrantyEndDate: rec.warrantyEndDate,
          classVal: rec.class,
          contractNumber: rec.contractNumber,
          poNumber: rec.poNumber,
          poItem: rec.poItem,
          maintenanceArea: rec.maintenanceArea,
          assetValue: rec.assetValue,
          wbs: rec.wbs,
          workOrder: rec.workOrder,
          businessType: rec.businessType,
          costCenter: rec.costCenter,
          gistag: rec.gistag,
          equipmentId: rec.equipmentId,
          qrDocument: rec.qrDocument
        }))
      );
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.setAttribute('href', url);
      const dateStr = new Date().toISOString().substring(0, 10);
      link.setAttribute('download', `ZMME020_Registered_Assets_${dateStr}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      return;
    }

    let csvLines: string[] = [];

    if (originalHeaders && originalHeaders.length > 0 && originalRows && originalRows.length === reviewList.length) {
      const headers = [...originalHeaders];
      // Column J corresponds to index 9 (0-indexed: A=0, B=1, C=2, D=3, E=4, F=5, G=6, H=7, I=8, J=9)
      const peaColIdx = 9;

      while (headers.length <= peaColIdx) {
        headers.push('');
      }
      if (!headers[peaColIdx] || headers[peaColIdx].trim() === '') {
        headers[peaColIdx] = 'Assigned PEA Number';
      }
      if (headers.length > 30 && (!headers[30] || headers[30].trim() === '' || headers[30].trim().toLowerCase() === 'individual id')) {
        headers[30] = 'Equipment ID';
      }
      let phaseHeaderIdxOut = headers.findIndex(h => String(h || '').trim().toLowerCase() === 'phase');
      const hasAnyPhaseInReview = reviewList.some(r => Boolean(r?.phase));
      if (phaseHeaderIdxOut === -1 && hasAnyPhaseInReview) {
        while (headers.length <= 31) headers.push('');
        if (!headers[31]) headers[31] = 'QR Document';
        headers[32] = 'Phase';
        phaseHeaderIdxOut = 32;
      }

      csvLines.push(headers.map(h => `"${(h || '').toString().replace(/"/g, '""')}"`).join(','));

      originalRows.forEach((row, idx) => {
        const rec = reviewList[idx];
        const newRow = [...row];
        while (newRow.length <= 29) {
          newRow.push('');
        }
        if (rec) {
          newRow[0] = rec.voltageLevel || newRow[0];
          newRow[1] = rec.area || newRow[1];
          newRow[2] = rec.city || newRow[2];
          newRow[3] = rec.gps || newRow[3];
          newRow[4] = rec.locationType || newRow[4];
          newRow[7] = rec.equipmentType || newRow[7];
          const isDistCircuit = (rec.equipmentType || newRow[7] || '').toLowerCase().includes('distribution circuit');
          newRow[9] = isDistCircuit ? '' : (rec.peaNumber || newRow[9]);
          newRow[15] = rec.productionMonth || newRow[15];
          newRow[16] = rec.yearOfRegistration || newRow[16];
          newRow[21] = rec.installationDate || newRow[21];
          if (rec.equipmentId) {
            while (newRow.length <= 30) newRow.push('');
            newRow[30] = rec.equipmentId; // Column AE (Equipment ID)
          }
          if (phaseHeaderIdxOut >= 0) {
            while (newRow.length <= phaseHeaderIdxOut) newRow.push('');
            newRow[phaseHeaderIdxOut] = rec.phase || newRow[phaseHeaderIdxOut] || '';
          }
        }
        csvLines.push(newRow.map(cell => `"${(cell || '').toString().replace(/"/g, '""')}"`).join(','));
      });
    } else {
      const headers = [
        'Voltage Level', 'PEA Area', 'City', 'GPS', 'Location Type',
        'Equipment Number ADS', 'Account Asset Number AA', 'Equipment Type', 'Size',
        'Assigned PEA Number', // Column J (Index 9)
        'Operate ID', 'Serial No', 'Manufacturer', 'Model', 'Country of Origin',
        'Production Month', 'Year of Registration', 'Substation Name', 'Substation ID',
        'Feeder', 'Landmark Location', 'Installation Date', 'WBS', 'Work Order',
        'Business Type', 'Cost Center', 'GISTAG', 'Class', 'Contract Number',
        'Asset Value', // Column AD (Index 29)
        'Equipment ID', // Column AE (Index 30)
        'QR Document', // Column AF (Index 31)
        'Phase' // Index 32
      ];
      csvLines.push(headers.map(h => `"${h}"`).join(','));

      reviewList.forEach(rec => {
        const row = [
          rec.voltageLevel, rec.area, rec.city, rec.gps, rec.locationType,
          rec.adsNumber, rec.assetNumber, rec.equipmentType, rec.size,
          rec.peaNumber, // Column J (Index 9)
          rec.operateId, rec.serialNumber, rec.manufacturer, rec.model, rec.country,
          rec.productionMonth, rec.yearOfRegistration, rec.substationName, rec.substationId,
          rec.feeder, rec.landmark, rec.installationDate, rec.wbs, rec.workOrder,
          rec.businessType, rec.costCenter, rec.gistag, rec.class, rec.contractNumber,
          rec.assetValue || '', // Column AD (Index 29)
          rec.equipmentId || '', // Column AE (Index 30)
          rec.qrDocument || '', // Column AF (Index 31)
          rec.phase || '' // Index 32
        ];
        csvLines.push(row.map(cell => `"${(cell || '').toString().replace(/"/g, '""')}"`).join(','));
      });
    }

    // Add UTF-8 BOM \uFEFF so Excel correctly handles Thai language characters
    const csvContent = '\uFEFF' + csvLines.join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    const dateStr = new Date().toISOString().substring(0, 10);
    link.setAttribute('download', `PEA_Assets_With_PEA_Number_${dateStr}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const generateAndDownloadSapTxt = (
    reviewList: any[],
    originalRows?: string[][]
  ) => {
    const useZmme020Export =
      isZmme020Active ||
      detectedCsvOrigin?.origin === 'ZMME020' ||
      detectedCsvOrigin?.origin === 'RAW_ZMME020_THAI' ||
      reviewList.some((r) => isZmme020Method(r?.registrationMethod));

    if (useZmme020Export) {
      const { content } = buildZmme020SapTxtContent(
        reviewList.map((rec) => {
          const isDistCircuit = (rec.equipmentType || '').toLowerCase().includes('distribution circuit');
          return {
            peaNumber: isDistCircuit ? '' : (rec.peaNumber || ''),
            materialCode: rec.materialCode || '',
            equipmentType: rec.equipmentType || '',
            batch: rec.batch || 'N',
            voltageLevel: rec.voltageLevel || '',
            installationDate: rec.installationDate || '',
            assetValue: rec.assetValue || '',
            manufacturer: resolveSapBrand(rec.manufacturer) || rec.manufacturer || '',
            model: resolveSapModelForBrand(rec.manufacturer, rec.model) || rec.model || '',
            serialNumber: rec.serialNumber || '',
            country: normalizeCountryToIso2(rec.country || ''),
            yearOfRegistration: rec.yearOfRegistration || '',
            productionMonth: rec.productionMonth || '',
            businessType: rec.businessType || '',
            costCenter: rec.costCenter || '',
            wbs: rec.wbs || '',
            warrantyUpdateIndicator: rec.warrantyUpdateIndicator || '',
            warrantyStartDate: rec.warrantyStartDate || '',
            warrantyEndDate: rec.warrantyEndDate || '',
            maintenanceArea: rec.maintenanceArea || '',
            poNumber: rec.poNumber || '',
            poItem: rec.poItem || '',
            classVal: rec.class || '',
            contractNumber: rec.contractNumber || ''
          };
        })
      );

      const encodedBytes = encodeWindows874Ansi(content);
      const blob = new Blob([encodedBytes], { type: 'text/plain;charset=windows-874;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.setAttribute('href', url);
      const dateStr = new Date().toISOString().substring(0, 10);
      link.setAttribute('download', `ZMME020_SAP_Upload_${dateStr}.txt`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      return;
    }

    const headers = [
      'RM63E-EQUNR', 'RM63E-DATSL', 'RM63E-EQTYP', 'ITOB-SHTXT', 'ITOB-EQART',
      'ITOB-BRGEW', 'ITOB-GEWEI', 'ITOB-GROES', 'ITOB-INVNR', 'ITOB-INBDT',
      'ITOB-ANSWT', 'ITOB-WAERS', 'ITOB-ANSDT', 'ITOB-HERST', 'ITOB-HERLD',
      'ITOB-TYPBZ', 'ITOB-BAUJJ', 'ITOB-BAUMM', 'ITOB-MAPAR', 'ITOB-SERGE',
      'ITOB-BUKRS', 'ITOB-GSBER', 'ITOB-ANLNR', 'ITOB-ANLUN', 'ITOB-KOSTL',
      'ITOB-IWERK', 'ITOB-INGRP', 'ITOBATTR-GEWRK', 'ITOBATTR-WERGW', 'ITOB-RBNR',
      'IEQINSTALL-TPLNR', 'IEQINSTALL-DATUM', 'IEQINSTALL-UZEIT', 'ITOB-SUBMT',
      'WCHECK_V_H-GWLDT_I', 'WCHECK_V_H-GWLEN_I', 'ITOB-ELIEF', 'J_STMAINT-ANWS',
      'ITOB_PROID', 'RMCLF-KLART', 'RMCLF-CLASS(1)', 'Z_CONTRACT'
    ];

    const lines: string[] = [headers.join('\t')];

    const formatDateDDMMYYYY = (dateStr: string) => {
      if (!dateStr) return '';
      const trimmed = String(dateStr).trim();
      if (!trimmed) return '';

      if (/^\d{8}$/.test(trimmed)) {
        return trimmed;
      }

      if (/^\d{7}$/.test(trimmed)) {
        return '0' + trimmed;
      }

      if (trimmed.includes('/') || trimmed.includes('.') || (trimmed.includes('-') && !trimmed.startsWith('20'))) {
        const parts = trimmed.split(/[/.-]/);
        if (parts.length === 3) {
          let [d, m, y] = parts;
          if (y.length === 2) y = '20' + y;
          return `${d.padStart(2, '0')}${m.padStart(2, '0')}${y}`;
        }
      }

      if (trimmed.includes('-')) {
        const parts = trimmed.split('T')[0].split('-');
        if (parts.length === 3 && parts[0].length === 4) {
          const [y, m, d] = parts;
          return `${d.padStart(2, '0')}${m.padStart(2, '0')}${y}`;
        }
      }

      const dObj = new Date(trimmed);
      if (!isNaN(dObj.getTime())) {
        const dd = String(dObj.getDate()).padStart(2, '0');
        const mm = String(dObj.getMonth() + 1).padStart(2, '0');
        const yyyy = String(dObj.getFullYear());
        return `${dd}${mm}${yyyy}`;
      }
      return trimmed.replace(/\D/g, '');
    };

    const formatMonth = (mStr: string) => {
      if (!mStr) return '';
      const num = parseInt(mStr, 10);
      if (!isNaN(num) && num >= 1 && num <= 12) {
        return String(num).padStart(2, '0');
      }
      return mStr;
    };

    const mapCountryToCode = (c: string) => normalizeCountryToIso2(c);

    reviewList.forEach((rec, idx) => {
      const origRow = originalRows && originalRows[idx] ? originalRows[idx] : [];

      // Auto-generate RM63E-EQUNR starting from 1000000001
      const equnr = String(1000000001 + idx);
      const datsl = '';
      const eqtyp = 'M';

      const shtxt = rec.equipmentType || origRow[7] || rec.landmark || origRow[20] || 'Cable Asset';

      // Object category based on voltage & equipment type
      const voltStr = String(rec.voltageLevel || origRow[0] || '').trim();
      const eqTypeStr = String(rec.equipmentType || origRow[7] || '').trim().toLowerCase();
      const landmarkStr = String(rec.landmark || origRow[20] || '').trim().toLowerCase();
      const classStr = String(rec.class || origRow[27] || '').trim().toLowerCase();
      const fullText = `${eqTypeStr} ${landmarkStr} ${classStr}`;

      const isCircuit = fullText.includes('circuit') || fullText.includes('วงจร') || fullText.includes('feeder') || fullText.includes('ฟีดเดอร์') || (fullText.includes('line') && !fullText.includes('termination') && !fullText.includes('joint'));

      let eqart = 'Z4110';
      if (voltStr.includes('22') || voltStr.includes('33')) {
        // Z4200: Distribution Circuit only, Z4210: Equipment in 22kV / 33kV (RMU, Unit Substation, Heat Shrink Termination, etc.)
        eqart = isCircuit ? 'Z4200' : 'Z4210';
      } else if (voltStr.includes('0.4') || voltStr === '240' || voltStr === '400' || voltStr.toLowerCase().includes('lv')) {
        eqart = isCircuit ? 'Z4300' : 'Z4310';
      } else if (voltStr.includes('115')) {
        eqart = isCircuit ? 'Z4100' : 'Z4110';
      } else {
        eqart = isCircuit ? 'Z4200' : 'Z4210';
      }

      const brgew = '';
      const gewei = '';
      const groes = rec.size || origRow[8] || '';
      const isDistCircuit = eqTypeStr.includes('distribution circuit') || (rec.equipmentType || '').toLowerCase().includes('distribution circuit');
      const invnr = isDistCircuit ? '' : (rec.peaNumber || origRow[9] || ''); // UPDATED PEA NUMBER (Blank for Distribution Circuit)
      const inbdt = formatDateDDMMYYYY(rec.installationDate || origRow[21] || '');

      const rawVal = (rec.assetValue || origRow[29] || '').toString().replace(/,/g, '').trim();
      const numVal = parseFloat(rawVal);
      const answt = !isNaN(numVal) && numVal > 0 ? numVal.toFixed(2) : (rawVal || '');
      const waers = answt ? 'THB' : '';
      const ansdt = '';
      const herst = rec.manufacturer || origRow[12] || '';
      const herld = mapCountryToCode(rec.country || origRow[14] || '');
      const typbz = rec.model || origRow[13] || '';
      const baujj = rec.yearOfRegistration || origRow[16] || '';
      const baumm = formatMonth(rec.productionMonth || origRow[15] || '');
      const mapar = '';
      const serge = rec.serialNumber || origRow[11] || '';
      const bukrs = '9000';

      let gsber = rec.businessType || origRow[24] || '';
      if (!gsber && (rec.costCenter || origRow[25])) {
        const cc = rec.costCenter || origRow[25];
        if (cc && cc.length >= 5) {
          gsber = cc[0] + cc.slice(2, 5);
        }
      }
      if (!gsber) gsber = 'F071';

      const anlnr = rec.assetNumber || origRow[6] || '';
      const anlun = '';
      const kostl = rec.costCenter || origRow[25] || '';
      const iwerk = '';
      const ingrp = '';
      const gewrk = '';
      const wergw = '';
      const rbnr = '';
      const tplnr = rec.gistag || origRow[26] || '';
      const datum = '';
      const uzeit = '';
      const submt = '';
      const gwldt = '';
      const gwlen = '';
      const elief = '';
      const anws = '';
      const proid = rec.wbs || origRow[22] || '';
      const klart = '002';
      const rawClass1 = (rec.class || origRow[27] || '').trim();
      const class1 = (rawClass1 === 'Z_RU' || !rawClass1) ? getDefaultClassForEquipmentType(rec.equipmentType || origRow[7] || '') : rawClass1;
      const zcontract = rec.contractNumber || origRow[28] || '';

      const row = [
        equnr, datsl, eqtyp, shtxt, eqart, brgew, gewei, groes,
        invnr, inbdt, answt, waers, ansdt, herst, herld, typbz,
        baujj, baumm, mapar, serge, bukrs, gsber, anlnr, anlun,
        kostl, iwerk, ingrp, gewrk, wergw, rbnr, tplnr, datum,
        uzeit, submt, gwldt, gwlen, elief, anws, proid, klart,
        class1, zcontract
      ];

      lines.push(row.join('\t'));
    });

    const encodeAnsiTis620 = (str: string): Uint8Array => {
      const bytes = new Uint8Array(str.length);
      for (let i = 0; i < str.length; i++) {
        const code = str.charCodeAt(i);
        if (code <= 0x7f) {
          bytes[i] = code;
        } else if (code >= 0x0e01 && code <= 0x0e5b) {
          bytes[i] = code - 0x0e00 + 0xa0;
        } else if (code === 0x20ac) {
          bytes[i] = 0x80;
        } else if (code === 0x2013) {
          bytes[i] = 0x96;
        } else if (code === 0x2014) {
          bytes[i] = 0x97;
        } else if (code === 0x2018 || code === 0x2019) {
          bytes[i] = 0x27;
        } else if (code === 0x201c || code === 0x201d) {
          bytes[i] = 0x22;
        } else {
          bytes[i] = code <= 0xff ? code : 0x3f;
        }
      }
      return bytes;
    };

    const txtContent = lines.join('\r\n');
    const encodedBytes = encodeAnsiTis620(txtContent);
    const blob = new Blob([encodedBytes], { type: 'text/plain;charset=windows-874;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    const dateStr = new Date().toISOString().substring(0, 10);
    link.setAttribute('download', `SAP_Upload_Data_${dateStr}.txt`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  // Requirement Step 3: Data synchronizing (0 - 100%) pop-up box after user acknowledges finish of uploading new assets
  const handleAcknowledgeUploadAndStartSync = async (newlyCreatedAssets: CableAsset[], totalCount: number) => {
    // 1. Close Pop-up Box #1
    setProgressModal(prev => ({ ...prev, isOpen: false }));

    // Small delay for smooth modal transition
    await new Promise(resolve => setTimeout(resolve, 150));

    // 2. Open Pop-up Box #2 (Data Synchronizing)
    setProgressModal({
      isOpen: true,
      title: 'Data Synchronizing (0 - 100%)',
      stepMessage: 'Connecting to Google Drive & Central Database...',
      percent: 0,
      isError: false,
      isComplete: false,
      totalItems: totalCount
    });

    try {
      // Step 2.1: Cache update (20%)
      setProgressModal({
        isOpen: true,
        title: 'Data Synchronizing (0 - 100%)',
        stepMessage: 'Saving newly created asset records and Equipment IDs to central database cache...',
        percent: 20,
        isError: false,
        isComplete: false,
        totalItems: totalCount
      });

      try {
        const updatedList = [...newlyCreatedAssets, ...(assets || [])];
        localStorage.setItem('local_cable_assets', JSON.stringify(updatedList));
        localStorage.setItem('pea_central_assets_backup', JSON.stringify(updatedList));
        await saveCentralAssetsCache(updatedList, true).catch(e => {
          console.warn("Background cache save warning during sync:", e);
        });

        // Explicitly record each newly registered asset as Part 1 New Registration
        for (const newAst of newlyCreatedAssets) {
          try {
            await logAssetActivity({
              type: 'registration',
              source: 'registration_suite',
              equipmentId: newAst.equipmentId,
              equipmentType: newAst.equipmentType || 'Underground Cable',
              voltageLevel: newAst.voltageLevel ? `${newAst.voltageLevel} kV` : '115 kV',
              area: getAssetArea(newAst) || 'N1',
              operatorName: newAst.operatorName || user?.name || user?.email || operatorName || 'PEA Admin',
              userEmail: user?.email,
              timestamp: newAst.timestamp || getBangkokTimestamp(),
              details: `Option 1: New Asset Registration (${newAst.peaNumber || newAst.equipmentId})`,
              gps: newAst.gps,
              substationName: newAst.substationName,
              landmark: newAst.landmark,
              city: newAst.city
            });

            // Send real-time notification to Firestore for Admin notification bar
            await sendAdminNotification({
              type: 'registration',
              title: 'New Asset Registered',
              message: `User ${user?.name || 'Admin'} registered a new asset: ${newAst.equipmentId} (${getAssetArea(newAst) || 'N1'}).`,
              equipmentId: newAst.equipmentId,
              operatorName: user?.name || 'Admin',
              userEmail: user?.email || '',
              timestamp: getBangkokTimestamp(),
              details: `Option 1: Registered a new asset (${newAst.peaNumber || newAst.equipmentId}) via CSV Import/Suite.`,
              area: getAssetArea(newAst) || 'N1'
            });
          } catch (logErr) {
            console.warn("Error recording new registration activity:", logErr);
          }
        }
      } catch (e) {
        console.warn("Error updating local assets cache during sync:", e);
      }

      // Step 2.2: Re-sync telemetry from Google Drive (60%)
      setProgressModal({
        isOpen: true,
        title: 'Data Synchronizing (0 - 100%)',
        stepMessage: 'Synchronizing updated asset records and Equipment IDs from Google Drive...',
        percent: 60,
        isError: false,
        isComplete: false,
        totalItems: totalCount
      });

      // Step 2.3: Reload database from all Google Sheet files
      await onRefresh();

      // Step 2.4: Sync & Update Complete (100%)
      setProgressModal({
        isOpen: true,
        title: 'Data Synchronization Complete',
        stepMessage: `Data synchronizing (100%) complete! ${newlyCreatedAssets.length} new asset record(s) and Equipment IDs successfully synchronized to Google Drive and database updated.`,
        percent: 100,
        isError: false,
        isComplete: true,
        actionButtonText: 'Auto-closing...',
        onAction: () => {
          setOption1ReviewList([]);
          setCsvParsedRows([]);
          setSelectedCsvOption(null);
          setProgressModal(prev => ({ ...prev, isOpen: false }));
        }
      });

      // Reset review list and selection state
      setOption1ReviewList([]);
      setCsvParsedRows([]);
      setSelectedCsvOption(null);

      // Auto close pop-up box after short delay (1 second) so user sees 100% success
      await new Promise(resolve => setTimeout(resolve, 1000));
      setProgressModal(prev => ({ ...prev, isOpen: false }));
    } catch (err: any) {
      setProgressModal({
        isOpen: true,
        title: 'Data Synchronization Failed',
        stepMessage: 'An error occurred during database synchronization with Google Drive.',
        percent: 0,
        isError: true,
        errorMessage: err.message || 'Unknown synchronization error',
        isComplete: false
      });
    }
  };

  const commitOption1Assets = async (downloadMode: 'both' | 'csv' | 'txt' | 'none' | boolean = 'none') => {
    if (option1ReviewList.length === 0) return;
    if (user && !canUserRegisterAssets(user)) {
      setProgressModal({
        isOpen: true,
        title: 'Registration Not Authorized',
        stepMessage: 'Your account does not have asset registration permissions.',
        percent: 0,
        isError: true,
        errorMessage: 'Asset Registration is restricted to active PEA Admin and authorized Manager accounts.',
        isComplete: false
      });
      return;
    }

    const shouldDownloadCsv = downloadMode === true || downloadMode === 'both' || downloadMode === 'csv';
    const shouldDownloadTxt = downloadMode === 'both' || downloadMode === 'txt';

    setIsProcessingOption1(true);
    setProgressModal({
      isOpen: true,
      title: 'Registering New Assets',
      stepMessage: 'Initializing batch registration process and verifying spreadsheets...',
      percent: 5,
      isError: false,
      isComplete: false,
      totalItems: option1ReviewList.length,
      currentItemIndex: 0
    });

    try {
      let spreadsheetsMap: { [area: string]: string } = {};
      try {
        const syncRes = await getMasterSpreadsheetsMap(activeToken, false);
        spreadsheetsMap = syncRes.spreadsheets || {};
      } catch (e) {
        console.warn("Auto sync spreadsheets error:", e);
      }

      // Determine logged-in user name / account email
      const registeredBy = user?.name || user?.email || operatorName || 'PEA Admin';

      // Group records by target spreadsheet ID
      const groupedBySpreadsheet: {
        [spId: string]: {
          records: typeof option1ReviewList;
          area: string;
        }
      } = {};

      const hasMappedRegions = Object.keys(spreadsheetsMap).length > 0;
      for (const rec of option1ReviewList) {
        const targetArea = (rec.area || 'N1').toUpperCase().trim();
        let targetSpreadsheetId = spreadsheetsMap[targetArea] || '';
        if (!targetSpreadsheetId) {
          if (!hasMappedRegions) {
            targetSpreadsheetId = (spreadsheetIds && spreadsheetIds.length > 0 ? spreadsheetIds[0] : spreadsheetId) || 'local_sheet';
          } else if (spreadsheetIds && spreadsheetIds.length === 1) {
            targetSpreadsheetId = spreadsheetIds[0];
          }
        }
        if (!targetSpreadsheetId) {
          throw new Error(`Regional Google Sheet for area "${targetArea}" is not configured in Central Database Config.`);
        }

        if (!groupedBySpreadsheet[targetSpreadsheetId]) {
          groupedBySpreadsheet[targetSpreadsheetId] = { records: [], area: targetArea };
        }
        groupedBySpreadsheet[targetSpreadsheetId].records.push(rec);
      }

      let totalRegisteredCount = 0;
      const newlyCreatedAssets: CableAsset[] = [];
      const totalCount = option1ReviewList.length;

      const spKeys = Object.keys(groupedBySpreadsheet);
      for (let sIdx = 0; sIdx < spKeys.length; sIdx++) {
        const currentSpId = spKeys[sIdx];
        const group = groupedBySpreadsheet[currentSpId];
        const groupRecords = group.records;

        let sheetLastNum = 0;
        if (currentSpId && currentSpId !== 'local_sheet') {
          try {
            sheetLastNum = await fetchLastSheetNumber(activeToken, currentSpId);
          } catch (e) {
            console.warn("Error fetching last sheet number for batch:", e);
          }
        }
        const areaAssets = assets ? assets.filter(a => {
          const aArea = getAssetArea(a);
          return !aArea || aArea === group.area;
        }) : [];
        const areaNums = areaAssets.map(a => Number(a.number) || 0).filter(n => !isNaN(n) && n > 0 && n < 50000);
        const areaMaxNum = areaNums.length > 0 ? Math.max(...areaNums) : 0;
        sheetLastNum = Math.max(sheetLastNum, areaMaxNum);

        const generalRowsBatch: any[][] = [];
        const engineeringRowsBatch: any[][] = [];
        const visualRowsBatch: any[][] = [];
        const batchConditionCounters: Record<string, number> = {};

        for (let rIdx = 0; rIdx < groupRecords.length; rIdx++) {
          const rec = groupRecords[rIdx];
          sheetLastNum += 1;
          const nextIdx = sheetLastNum;
          const timestamp = getBangkokTimestamp();

          const condParams = {
            area: rec.area,
            voltage: rec.voltageLevel,
            year: rec.yearOfRegistration || new Date().getFullYear(),
            locationType: rec.locationType,
            equipmentType: rec.equipmentType,
            city: rec.city
          };
          const prefix = getEquipmentConditionPrefix(condParams);
          if (batchConditionCounters[prefix] === undefined) {
            batchConditionCounters[prefix] = getLatestEquipmentRunningNumber(assets, condParams);
          }
          batchConditionCounters[prefix] += 1;
          const runningNum = batchConditionCounters[prefix];

          // Generate final standardized equipment ID (matching Google Sheets Column AG)
          const finalEqId = generateEquipmentId({
            ...condParams,
            cityIndex: runningNum,
            peaNumber: rec.peaNumber
          });
          rec.equipmentId = finalEqId;

          const genRow = [
            nextIdx,
            timestamp,
            registeredBy,
            rec.voltageLevel,
            rec.city || rec.area,
            rec.equipmentType,
            rec.manufacturer,
            normalizeCountryToFullName(rec.country),
            rec.locationType,
            rec.substationName,
            rec.landmark || 'Primary Feeder Line',
            rec.gps || '13.7563, 100.5018',
            rec.yearOfRegistration || new Date().getFullYear(),
            rec.peaNumber,
            rec.adsNumber || '',
            rec.assetNumber || '',
            rec.productionMonth,
            rec.installationDate,
            rec.wbs,
            rec.businessType,
            rec.costCenter,
            rec.gistag,
            rec.class,
            rec.contractNumber,
            rec.feeder,
            rec.substationId,
            rec.operateId,
            rec.serialNumber,
            rec.model,
            rec.workOrder,
            rec.size,
            rec.assetValue || '',
            rec.equipmentId,
            rec.qrDocument || '',
            rec.phase || '',
            // Columns AJ-AR (Registration Method + 8 ZMME020 SerData fields)
            modeKeyToMethodLabel(registrationMode),
            isZmme020Active ? (rec.materialCode || '') : '',
            isZmme020Active ? (rec.batch || 'N') : '',
            isZmme020Active ? (rec.poNumber || '') : '',
            isZmme020Active ? (rec.poItem || '') : '',
            isZmme020Active ? (rec.maintenanceArea || '') : '',
            isZmme020Active ? (rec.warrantyUpdateIndicator || '') : '',
            isZmme020Active ? (resolveZmme020WarrantyDates(rec.installationDate, rec.warrantyStartDate, rec.warrantyEndDate).warrantyStartDate) : '',
            isZmme020Active ? (resolveZmme020WarrantyDates(rec.installationDate, rec.warrantyStartDate, rec.warrantyEndDate).warrantyEndDate) : ''
          ];
          generalRowsBatch.push(genRow);

          const engRow = [
            nextIdx,
            timestamp,
            registeredBy,
            rec.equipmentId,
            0, 0, 30, 0, 'None', 0, 100, 'No Action Required'
          ];
          engineeringRowsBatch.push(engRow);

          const visRow = [
            nextIdx,
            timestamp,
            registeredBy,
            rec.equipmentId
          ];
          visualRowsBatch.push(visRow);

          const newAssetObj: CableAsset = {
            number: nextIdx,
            timestamp,
            operatorName: registeredBy,
            voltageLevel: rec.voltageLevel || '',
            city: rec.city || rec.area || '',
            equipmentType: rec.equipmentType || 'Underground Cable',
            manufacturer: rec.manufacturer || '',
            country: normalizeCountryToFullName(rec.country) || '',
            locationType: rec.locationType || 'Distribution Line',
            substationName: rec.substationName || '',
            landmark: rec.landmark || 'Primary Feeder Line',
            gps: (() => {
              const parts = String(rec.gps || '').split(',').map((s: string) => parseFloat(s.trim()));
              return parts.length === 2 && !isNaN(parts[0]) && !isNaN(parts[1])
                ? { lat: parts[0], lng: parts[1] }
                : { lat: 13.7563, lng: 100.5018 };
            })(),
            yearOfRegistration: rec.yearOfRegistration || new Date().getFullYear(),
            peaNumber: rec.peaNumber || '',
            assetNumber: rec.adsNumber || '',
            adsNumber: rec.assetNumber || '',
            productionMonth: rec.productionMonth || '',
            installationDate: rec.installationDate || '',
            wbs: rec.wbs || '',
            businessType: rec.businessType || '',
            costCenter: rec.costCenter || '',
            gistag: rec.gistag || '',
            class: rec.class || '',
            contractNumber: rec.contractNumber || '',
            feeder: rec.feeder || '',
            substationId: rec.substationId || '',
            operateId: rec.operateId || '',
            serialNumber: rec.serialNumber || '',
            model: rec.model || '',
            workOrder: rec.workOrder || '',
            size: rec.size || '',
            assetValue: rec.assetValue || '',
            equipmentId: rec.equipmentId || '',
            qrDocument: rec.qrDocument || '',
            phase: rec.phase || '',
            registrationMethod: modeKeyToMethodLabel(registrationMode),
            materialCode: isZmme020Active ? (rec.materialCode || '') : '',
            batch: isZmme020Active ? (rec.batch || 'N') : '',
            poNumber: isZmme020Active ? (rec.poNumber || '') : '',
            poItem: isZmme020Active ? (rec.poItem || '') : '',
            maintenanceArea: isZmme020Active ? (rec.maintenanceArea || '') : '',
            warrantyUpdateIndicator: isZmme020Active ? (rec.warrantyUpdateIndicator || '') : '',
            warrantyStartDate: isZmme020Active ? resolveZmme020WarrantyDates(rec.installationDate, rec.warrantyStartDate, rec.warrantyEndDate).warrantyStartDate : '',
            warrantyEndDate: isZmme020Active ? resolveZmme020WarrantyDates(rec.installationDate, rec.warrantyStartDate, rec.warrantyEndDate).warrantyEndDate : '',
            healthScore: 100,
            healthStatus: 'Green',
            spreadsheetId: currentSpId !== 'local_sheet' ? currentSpId : undefined,
            peaArea: group.area
          } as CableAsset & { peaArea?: string };
          newlyCreatedAssets.push(newAssetObj);
          totalRegisteredCount++;
        }

        // Execute batch API requests per spreadsheet (works with OAuth OR backend delegated/SA proxy)
        if (currentSpId && currentSpId !== 'local_sheet') {
          setProgressModal({
            isOpen: true,
            title: 'Registering New Assets',
            stepMessage: `Writing ${generalRowsBatch.length} General Information rows to Google Sheets in a single batch request...`,
            percent: Math.round(20 + (sIdx / spKeys.length) * 70),
            isError: false,
            isComplete: false,
            totalItems: totalCount,
            currentItemIndex: totalRegisteredCount - 1
          });
          await appendGeneralRowsBatch(activeToken, currentSpId, generalRowsBatch);

          setProgressModal({
            isOpen: true,
            title: 'Registering New Assets',
            stepMessage: `Writing ${engineeringRowsBatch.length} Engineering Parameter rows in a single batch request...`,
            percent: Math.round(25 + (sIdx / spKeys.length) * 70),
            isError: false,
            isComplete: false,
            totalItems: totalCount,
            currentItemIndex: totalRegisteredCount - 1
          });
          await appendEngineeringRowsBatch(activeToken, currentSpId, engineeringRowsBatch);

          setProgressModal({
            isOpen: true,
            title: 'Registering New Assets',
            stepMessage: `Writing ${visualRowsBatch.length} Visual & Thermal image rows in a single batch request...`,
            percent: Math.round(30 + (sIdx / spKeys.length) * 70),
            isError: false,
            isComplete: false,
            totalItems: totalCount,
            currentItemIndex: totalRegisteredCount - 1
          });
          await appendVisualRowsBatch(activeToken, currentSpId, visualRowsBatch);
        }
      }

      setCommitSuccess(`Option 1 Registration Succeeded! Registered ${totalRegisteredCount} new assets (PEA numbers assigned, ADS & AA left for Option 2 update).`);

      if (shouldDownloadCsv) {
        generateAndDownloadCsv(
          option1ReviewList,
          csvParsedRows[0],
          csvParsedRows.slice(1)
        );
      }

      if (shouldDownloadTxt) {
        setTimeout(() => {
          generateAndDownloadSapTxt(
            option1ReviewList,
            csvParsedRows.slice(1)
          );
        }, shouldDownloadCsv ? 350 : 0);
      }

      // Step 2 Requirement: Pop-up box shows registration process (0 to 100%) where new asset data is stored to Google Sheets file & new Equipment ID created.
      // User MUST acknowledge the finish of uploading new asset by clicking "Upload Complete" in the pop-up box.
      setProgressModal({
        isOpen: true,
        title: 'New Asset Registration Complete (100%)',
        stepMessage: `Successfully stored ${totalRegisteredCount} new asset record(s) to Google Sheets with generated Equipment IDs! Please click "Upload Complete" below to acknowledge and start data synchronization.`,
        percent: 100,
        isError: false,
        isComplete: true,
        totalItems: totalCount,
        actionButtonText: 'Upload Complete',
        onAction: () => handleAcknowledgeUploadAndStartSync(newlyCreatedAssets, totalCount)
      });
    } catch (err: any) {
      setProgressModal({
        isOpen: true,
        title: 'Registration Failed',
        stepMessage: 'An error occurred during asset registration.',
        percent: 0,
        isError: true,
        errorMessage: err.message || 'Unknown registration error',
        isComplete: false
      });
    } finally {
      setIsProcessingOption1(false);
    }
  };

  const handleSelectOption2 = async (overrideRows?: string[][]) => {
    const rowsToUse = overrideRows && overrideRows.length > 1 ? overrideRows : csvParsedRows;
    if (rowsToUse.length <= 1) return;
    setSelectedCsvOption(2);
    setIsLoadingOption2Review(true);
    setOption2ReviewList([]);

    try {
      // File Integrity Check: Check if all data rows have a PEA number in column J (index 9) or Equipment ID in Column AE (index 30)
      const dataRows = rowsToUse.slice(1);
      const missingIdentifierRows: number[] = [];
      
      for (let i = 0; i < dataRows.length; i++) {
        const cols = dataRows[i];
        if (cols.every(cell => !cell || cell.trim() === '') || (!cols[0] || cols[0].trim() === '')) {
          break; // Stop counting if an empty row or empty first column is found
        }
        const targetPea = (cols[9] || '').trim();
        const targetEqId = (cols[30] || '').trim();
        if (!targetPea && !targetEqId) {
          missingIdentifierRows.push(i + 2); // 1-based row number including header
        }
      }

      if (dataRows.length === 0 || missingIdentifierRows.length > 0) {
        const errMsg = missingIdentifierRows.length > 0
          ? `File Integrity Check Failed!\n\nThe uploaded CSV file is missing both PEA Number (Column J) and Equipment ID (Column AE) at row(s): ${missingIdentifierRows.slice(0, 5).join(', ')}${missingIdentifierRows.length > 5 ? '...' : ''}.\n\nThe uploaded file is NOT ready for Option 2 update and the upload process is cancelled.`
          : `File Integrity Check Failed!\n\nThe uploaded file contains no data rows. Process cancelled.`;

        alert(errMsg);
        setOption2StatusMsg(`Option 2 Cancelled: File integrity check failed (${missingIdentifierRows.length} rows missing PEA number or Equipment ID).`);
        setSelectedCsvOption(null);
        setOption2ReviewList([]);
        return;
      }

      // Integrity check passed! Show popup message and parse items for Review Panel
      alert(`File Integrity Check Passed!\n\nAll ${dataRows.length} uploaded records have valid PEA numbers or Equipment IDs. Ready for review before updating ADS & AA numbers.`);

      const parsedReview2: any[] = [];
      const batchConditionCounters2: Record<string, number> = {};
      for (let i = 0; i < dataRows.length; i++) {
        const cols = dataRows[i];
        const rawVolt = (cols[0] || '').trim();
        const rawArea = (cols[1] || '').trim();
        const rawCity = (cols[2] || '').trim();
        const rawGps = (cols[3] || '').trim();
        const rawLoc = (cols[4] || '').trim();
        const adsNumber = (cols[5] || '').trim(); // Col F: Equipment Number ADS
        const assetNumber = (cols[6] || '').trim(); // Col G: Account Asset Number AA
        const rawEqType = (cols[7] || 'Underground Cable').trim();
        const size = (cols[8] || '').trim();
        const peaNumber = (cols[9] || '').trim(); // Col J: PEA Number
        const operateId = (cols[10] || '').trim();
        const serialNumber = (cols[11] || '').trim();
        const manufacturer = (cols[12] || '').trim();
        const model = (cols[13] || '').trim();
        const country = normalizeCountryToFullName((cols[14] || '').trim() || getDefaultCountryForManufacturer(manufacturer) || '');
        const rawProdMonth = (cols[15] || '').trim();
        const rawYearOfReg = (cols[16] || '').trim();
        const substationName = (cols[17] || '').trim();
        const substationId = (cols[18] || '').trim();
        const feeder = (cols[19] || '').trim();
        const landmark = (cols[20] || '').trim();
        const rawInstDate = (cols[21] || '').trim();
        const wbs = (cols[22] || '').trim();
        const workOrder = (cols[23] || '').trim();
        const businessType = (cols[24] || '').trim();
        const costCenter = (cols[25] || '').trim();
        const gistag = (cols[26] || '').trim();
        const cls = (cols[27] || '').trim();
        const contractNumber = (cols[28] || '').trim();
        const assetValue = (cols[29] || '').trim(); // Col AD
        const inputEqId = (cols[30] || '').trim(); // Col AE (Equipment ID)
        const qrDocument = (cols[31] || '').trim(); // Col AF (QR Document)
        const phaseHeaderIdx2 = rowsToUse[0]?.findIndex(h => String(h || '').trim().toLowerCase() === 'phase') ?? -1;
        const rawPhase = ((phaseHeaderIdx2 >= 0 ? cols[phaseHeaderIdx2] : cols[32]) || '').trim();
        const phase = normalizePhaseValue(rawPhase);

        // Data Integrity Checks & Auto-Transformations (8 Rules)
        const areaCheck = validateCsvPeaArea(rawArea);
        const area = areaCheck.value;

        const voltCheck = validateCsvVoltageLevel(rawVolt);
        const volt = voltCheck.value;

        const locCheck = validateCsvLocationType(rawLoc);
        const locationType = locCheck.value;

        const gpsCheck = validateAndTransformCsvGps(rawGps);
        const gps = gpsCheck.isValid ? gpsCheck.value : '';

        const cityCheck = validateCsvCityForArea(rawCity, area);
        const city = cityCheck.value;

        const prodMonthCheck = validateCsvProductionMonth(rawProdMonth);
        const productionMonth = prodMonthCheck.value;

        const yearRegCheck = validateAndTransformCsvRegistrationYear(rawYearOfReg);
        const yearOfRegistration = yearRegCheck.value;

        const instDateCheck = validateAndTransformCsvInstallationDate(rawInstDate);
        const installationDate = instDateCheck.value;

        // Safe fallbacks solely for Equipment ID calculation when a cell is currently invalid
        const safeVoltForCalc = voltCheck.isValid ? volt : normalizeVoltageLevel(rawVolt || '22', rawEqType);
        const eqType = normalizeEquipmentType(rawEqType, manufacturer, model, safeVoltForCalc);
        const safeLocForCalc = locCheck.isValid ? locationType : normalizeLocationType(rawLoc, safeVoltForCalc);
        const safeAreaForCalc = areaCheck.isValid ? area : 'N1';
        const safeCityForCalc = cityCheck.isValid ? city : (PEA_AREA_CITIES[safeAreaForCalc]?.[0] || 'Chiang Mai');
        const safeYearForCalc = yearRegCheck.isValid ? yearOfRegistration : String(new Date().getFullYear());

        const condParams = {
          area: safeAreaForCalc,
          voltage: safeVoltForCalc,
          year: safeYearForCalc,
          locationType: safeLocForCalc,
          equipmentType: eqType,
          city: safeCityForCalc
        };
        const prefix = getEquipmentConditionPrefix(condParams);
        if (batchConditionCounters2[prefix] === undefined) {
          batchConditionCounters2[prefix] = getLatestEquipmentRunningNumber(assets, condParams);
        }
        batchConditionCounters2[prefix] += 1;
        const runningNum = batchConditionCounters2[prefix];

        const autoEqId = generateEquipmentId({
          ...condParams,
          cityIndex: runningNum,
          peaNumber
        });

        const serRow2 = csvSerDataRows[i];
        const isZmmeUpload2 = detectedCsvOrigin?.origin === 'ZMME020' || detectedCsvOrigin?.origin === 'RAW_ZMME020_THAI';
        const resolvedWarranty2 = resolveZmme020WarrantyDates(
          installationDate,
          serRow2?.warrantyStartDate,
          serRow2?.warrantyEndDate
        );

        parsedReview2.push({
          rowNum: i + 2,
          area,
          city,
          gps,
          rawGps,
          voltageLevel: volt,
          equipmentType: eqType,
          manufacturer,
          country,
          locationType,
          substationName,
          substationId,
          size,
          peaNumber,
          assetNumber,
          adsNumber,
          equipmentId: inputEqId || autoEqId,
          inputEquipmentId: inputEqId,
          productionMonth,
          installationDate,
          wbs,
          businessType,
          costCenter,
          gistag,
          class: cls,
          contractNumber,
          feeder,
          landmark,
          operateId,
          serialNumber,
          model,
          workOrder,
          yearOfRegistration,
          assetValue,
          qrDocument,
          phase,
          registrationMethod: isZmmeUpload2 ? REG_METHOD_ZMME020 : REG_METHOD_ZPMC001,
          materialCode: isZmmeUpload2 ? (serRow2?.materialCode || '') : '',
          batch: isZmmeUpload2 ? (serRow2?.batch || 'N') : '',
          poNumber: isZmmeUpload2 ? (serRow2?.poNumber || '') : '',
          poItem: isZmmeUpload2 ? (serRow2?.poItem || '') : '',
          maintenanceArea: isZmmeUpload2 ? (serRow2?.maintenanceArea || '') : '',
          warrantyUpdateIndicator: isZmmeUpload2 ? (serRow2?.warrantyUpdateIndicator || '') : '',
          warrantyStartDate: isZmmeUpload2 ? resolvedWarranty2.warrantyStartDate : '',
          warrantyEndDate: isZmmeUpload2 ? resolvedWarranty2.warrantyEndDate : ''
        });
      }

      setOption2ReviewList(parsedReview2);
      setOption2StatusMsg(`File Integrity Check Passed! ${parsedReview2.length} records ready for ADS & AA update review.`);
    } catch (err: any) {
      alert(`Option 2 error: ${err.message || 'Error processing Option 2'}`);
    } finally {
      setIsLoadingOption2Review(false);
    }
  };

  const commitOption2Assets = async (downloadMode: 'both' | 'csv' | 'txt' | 'none' | boolean = 'none') => {
    if (csvParsedRows.length <= 1 && option2ReviewList.length === 0) return;
    if (user && !canUserRegisterAssets(user)) {
      alert('Asset update is restricted to active PEA Admin and authorized Manager accounts.');
      return;
    }

    const shouldDownloadCsv = downloadMode === true || downloadMode === 'both' || downloadMode === 'csv';
    const shouldDownloadTxt = downloadMode === 'both' || downloadMode === 'txt';

    if (shouldDownloadCsv) {
      generateAndDownloadCsv(
        option2ReviewList.length > 0 ? option2ReviewList : [],
        csvParsedRows[0],
        csvParsedRows.slice(1)
      );
    }

    if (shouldDownloadTxt) {
      setTimeout(() => {
        generateAndDownloadSapTxt(
          option2ReviewList.length > 0 ? option2ReviewList : [],
          csvParsedRows.slice(1)
        );
      }, shouldDownloadCsv ? 350 : 0);
    }

    setIsProcessingOption2(true);
    setOption2StatusMsg('Validating & updating asset records across all regional spreadsheets...');
    setOption2TotalToUpdate(0);
    setOption2CurrentIndex(0);
    setOption2CurrentPea('');

    try {
      const batchConditionCounters3: Record<string, number> = {};
      const listToProcess = option2ReviewList.length > 0 ? option2ReviewList : csvParsedRows.slice(1).map((cols, i) => {
        const rawVolt = cols[0] || '';
        const rawArea = cols[1] || '';
        const rawCity = cols[2] || rawArea;
        const rawLoc = cols[4] || '';
        const adsNumber = cols[5] || '';
        const assetNumber = cols[6] || '';
        const rawEqType = cols[7] || '';
        const peaNumber = cols[9] || '';
        const yearOfRegistration = cols[16] || String(new Date().getFullYear());
        const inputEqId = cols[30] || '';
        const qrDocument = cols[31] || '';
        const phaseHeaderIdxFallback = csvParsedRows[0]?.findIndex(h => String(h || '').trim().toLowerCase() === 'phase') ?? -1;
        const phase = normalizePhaseValue(((phaseHeaderIdxFallback >= 0 ? cols[phaseHeaderIdxFallback] : cols[32]) || '').trim());

        const volt = normalizeVoltageLevel(rawVolt, rawEqType);
        const eqType = normalizeEquipmentType(rawEqType, '', '', volt);
        const locationType = normalizeLocationType(rawLoc, volt);
        const { city, area: derivedArea } = normalizeCity(rawCity, rawArea);
        const area = derivedArea || rawArea || 'N1';

        const condParams = {
          area,
          voltage: volt,
          year: yearOfRegistration || new Date().getFullYear(),
          locationType,
          equipmentType: eqType,
          city
        };
        const prefix = getEquipmentConditionPrefix(condParams);
        if (batchConditionCounters3[prefix] === undefined) {
          batchConditionCounters3[prefix] = getLatestEquipmentRunningNumber(assets, condParams);
        }
        batchConditionCounters3[prefix] += 1;
        const runningNum = batchConditionCounters3[prefix];

        const autoEqId = generateEquipmentId({
          ...condParams,
          cityIndex: runningNum,
          peaNumber
        });
        return {
          rowNum: i + 2,
          adsNumber,
          assetNumber,
          peaNumber,
          equipmentId: inputEqId || autoEqId,
          inputEquipmentId: inputEqId,
          voltageLevel: rawVolt,
          equipmentType: rawEqType,
          manufacturer: cols[12] || '',
          qrDocument,
          phase
        };
      });

      setOption2TotalToUpdate(listToProcess.length);

      let updatedCount = 0;

      // Pre-cache all 12 regional spreadsheets in parallel first to avoid redundant sequential API hits inside the loop
      let masterSheets: string[] = [];
      try {
        const masterMap = await getMasterSpreadsheetsMap(activeToken, false);
        masterSheets = Object.values(masterMap.spreadsheets || {}).filter(Boolean);
      } catch (e) {}
      const sheetsToCheck = Array.from(new Set([
        ...(spreadsheetIds || []),
        ...(spreadsheetId ? [spreadsheetId] : []),
        ...masterSheets
      ])).filter(Boolean);
      const cachedSheetsData: { [sId: string]: any[] } = {};

      if (sheetsToCheck.length > 0) {
        await Promise.all(
          sheetsToCheck.map(async (sId) => {
            try {
              const sheetRowsData = await fetchSheetsData(activeToken, sId);
              cachedSheetsData[sId] = sheetRowsData;
            } catch (e) {
              console.error(`Error caching sheet ${sId} for Option 2 update:`, e);
              cachedSheetsData[sId] = [];
            }
          })
        );
      }

      // Phase 1: Validate all items in memory and group them by spreadsheetId
      const batchUpdatesBySheet: { [spreadsheetId: string]: { range: string; values: any[][] }[] } = {};
      const assetsToUpdateInMemory: { targetEqId: string; targetPea: string; newAds: string; newAa: string; newQr: string; newPhase: string }[] = [];

      for (let i = 0; i < listToProcess.length; i++) {
        const item = listToProcess[i];
        const newAds = item.adsNumber || '';
        const newAa = item.assetNumber || '';
        const newQr = item.qrDocument !== undefined ? item.qrDocument : '';
        const newPhase = item.phase !== undefined ? item.phase : '';
        const targetPea = (item.peaNumber || '').trim();
        // Only use explicit inputEquipmentId / Column AE from uploaded CSV when searching by Equipment ID!
        const targetEqId = (item.inputEquipmentId || '').trim();

        setOption2CurrentIndex(i + 1);
        setOption2CurrentPea(`Validating ${targetPea || targetEqId}...`);

        if (!targetPea && !targetEqId) {
          alert(`Row ${item.rowNum || (i + 2)}: Missing both PEA number (Column J) and Equipment ID (Column AE).`);
          setIsProcessingOption2(false);
          return;
        }

        let foundLocations: { spreadsheetId: string; rowIndex: number; rowData: any }[] = [];
        
        for (const sId of sheetsToCheck) {
          const sheetRowsData = cachedSheetsData[sId] || [];
          sheetRowsData.forEach((asset, assetIndex) => {
            let isMatch = false;
            // Condition 1: If uploaded file has a valid PEA number, search by PEA number
            if (targetPea) {
              if (asset.peaNumber && asset.peaNumber.trim().toLowerCase() === targetPea.toLowerCase()) {
                isMatch = true;
              }
            } 
            // Condition 2: If uploaded file has NO PEA number, search by Column AE ("Equipment ID") against Column AG ("Equipment ID") in Google Sheet
            else if (targetEqId) {
              if (asset.equipmentId && asset.equipmentId.trim().toLowerCase() === targetEqId.toLowerCase()) {
                isMatch = true;
              }
            }

            if (isMatch) {
              foundLocations.push({
                spreadsheetId: sId,
                rowIndex: assetIndex + 2, // Row 1 is header, data rows start at row 2
                rowData: asset
              });
            }
          });
        }

        if (foundLocations.length === 0) {
          const localSaved = localStorage.getItem('local_cable_assets');
          if (localSaved) {
            const parsedLocal = JSON.parse(localSaved);
            parsedLocal.forEach((ast: any, idx: number) => {
              let isMatch = false;
              if (targetPea) {
                if (ast.peaNumber && ast.peaNumber.trim().toLowerCase() === targetPea.toLowerCase()) {
                  isMatch = true;
                }
              } else if (targetEqId) {
                if (ast.equipmentId && ast.equipmentId.trim().toLowerCase() === targetEqId.toLowerCase()) {
                  isMatch = true;
                }
              }
              if (isMatch) {
                foundLocations.push({
                  spreadsheetId: 'local',
                  rowIndex: idx + 1,
                  rowData: ast
                });
              }
            });
          }
        }

        if (foundLocations.length === 0) {
          alert(`Record "${targetPea || targetEqId}" (Row ${item.rowNum || (i + 2)}) not found in any regional spreadsheet or database.`);
          setIsProcessingOption2(false);
          return;
        }

        if (foundLocations.length > 1) {
          alert(`Found duplicated asset record ("${targetPea || targetEqId}") across multiple sheets or rows. Please fix this before upload.`);
          setIsProcessingOption2(false);
          return;
        }

        const match = foundLocations[0];
        const existing = match.rowData;

        if (match.spreadsheetId !== 'local') {
          const updatedAds = newAds ? newAds : (existing.assetNumber || '');
          const updatedAa = newAa ? newAa : (existing.adsNumber || '');
          const updatedQr = newQr ? newQr : (existing.qrDocument || '');
          const updatedPhase = newPhase ? newPhase : (existing.phase || '');

          const isZmmeSourceFile =
            detectedCsvOrigin?.origin === 'ZMME020' ||
            detectedCsvOrigin?.origin === 'RAW_ZMME020_THAI' ||
            isZmme020Method(item.registrationMethod);
          const resolvedMethodForRow = isZmmeSourceFile
            ? REG_METHOD_ZMME020
            : normalizeRegistrationMethod(existing.registrationMethod);
          const updatedMatCode = isZmmeSourceFile ? (item.materialCode || existing.materialCode || '') : (existing.materialCode || '');
          const updatedBatch = isZmmeSourceFile ? (item.batch || existing.batch || 'N') : (existing.batch || '');
          const updatedPoNum = isZmmeSourceFile ? (item.poNumber ?? existing.poNumber ?? '') : (existing.poNumber || '');
          const updatedPoItem = isZmmeSourceFile ? (item.poItem ?? existing.poItem ?? '') : (existing.poItem || '');
          const updatedMaintArea = isZmmeSourceFile ? (item.maintenanceArea ?? existing.maintenanceArea ?? '') : (existing.maintenanceArea || '');
          const updatedWInd = isZmmeSourceFile ? (item.warrantyUpdateIndicator ?? existing.warrantyUpdateIndicator ?? '') : (existing.warrantyUpdateIndicator || '');
          const resolvedWCommit = isZmmeSourceFile
            ? resolveZmme020WarrantyDates(item.installationDate || existing.installationDate, item.warrantyStartDate || existing.warrantyStartDate, item.warrantyEndDate || existing.warrantyEndDate)
            : { warrantyStartDate: existing.warrantyStartDate || '', warrantyEndDate: existing.warrantyEndDate || '' };

          const fullRowValues = [
            existing.number,
            existing.timestamp ? getBangkokTimestamp(existing.timestamp) : getBangkokTimestamp(),
            existing.operatorName || 'Option 2 Update',
            item.voltageLevel || existing.voltageLevel,
            item.city || existing.city,
            item.equipmentType || existing.equipmentType,
            item.manufacturer || existing.manufacturer,
            normalizeCountryToFullName(item.country || existing.country),
            item.locationType || existing.locationType,
            item.substationName || existing.substationName,
            item.landmark || existing.landmark || 'Primary Feeder Line',
            item.gps ? item.gps : (existing.gps ? `${existing.gps.lat}, ${existing.gps.lng}` : '13.7563, 100.5018'),
            item.yearOfRegistration || existing.yearOfRegistration,
            existing.peaNumber,
            updatedAds,
            updatedAa,
            item.productionMonth || existing.productionMonth || '',
            item.installationDate || existing.installationDate || '',
            item.wbs || existing.wbs || '',
            item.businessType || existing.businessType || '',
            item.costCenter || existing.costCenter || '',
            item.gistag || existing.gistag || '',
            item.class || existing.class || '',
            item.contractNumber || existing.contractNumber || '',
            item.feeder || existing.feeder || '',
            item.substationId || existing.substationId || '',
            item.operateId || existing.operateId || '',
            item.serialNumber || existing.serialNumber || '',
            item.model || existing.model || '',
            item.workOrder || existing.workOrder || '',
            item.size || existing.size || '',
            item.assetValue || existing.assetValue || '',
            existing.equipmentId || '',
            updatedQr,
            updatedPhase,
            resolvedMethodForRow,
            updatedMatCode,
            updatedBatch,
            updatedPoNum,
            updatedPoItem,
            updatedMaintArea,
            updatedWInd,
            resolvedWCommit.warrantyStartDate,
            resolvedWCommit.warrantyEndDate
          ];

          if (!batchUpdatesBySheet[match.spreadsheetId]) {
            batchUpdatesBySheet[match.spreadsheetId] = [];
          }
          batchUpdatesBySheet[match.spreadsheetId].push({
            range: `'General Information'!A${match.rowIndex}:AR${match.rowIndex}`,
            values: [fullRowValues]
          });
        }

        assetsToUpdateInMemory.push({ targetEqId, targetPea, newAds, newAa, newQr, newPhase });
      }

      // Phase 2: Execute batch updates grouped by spreadsheetId
      const sheetsToUpdateList = Object.keys(batchUpdatesBySheet);
      
      if (sheetsToUpdateList.length > 0) {
        setOption2TotalToUpdate(sheetsToUpdateList.length);
        setOption2CurrentIndex(0);

        for (let sIdx = 0; sIdx < sheetsToUpdateList.length; sIdx++) {
          const sId = sheetsToUpdateList[sIdx];
          const updates = batchUpdatesBySheet[sId];
          setOption2CurrentPea(`Saving ${updates.length} rows to sheet...`);
          
          await batchUpdateSheetRows(activeToken, sId, updates);
          setOption2CurrentIndex(sIdx + 1);
        }
      }

      // Also update assets in memory and central cache
      const bangkokEditTime = getBangkokTimestamp();
      const editorName = user?.name || user?.email || operatorName || 'Option 2 Update';

      assetsToUpdateInMemory.forEach(({ targetEqId, targetPea, newAds, newAa, newQr, newPhase }) => {
        if (assets && assets.length > 0) {
          const targetIndex = assets.findIndex(ast => {
            if (targetPea) {
              return ast.peaNumber && ast.peaNumber.trim().toLowerCase() === targetPea.toLowerCase();
            } else if (targetEqId) {
              return ast.equipmentId && ast.equipmentId.trim().toLowerCase() === targetEqId.toLowerCase();
            }
            return false;
          });
          if (targetIndex !== -1) {
            const targetAsset = assets[targetIndex];
            if (newAds) targetAsset.assetNumber = newAds;
            if (newAa) targetAsset.adsNumber = newAa;
            if (newQr) targetAsset.qrDocument = newQr;
            if (newPhase) targetAsset.phase = newPhase;
            targetAsset.latestUpdatedAt = bangkokEditTime;
            targetAsset.latestUpdatedBy = editorName;
            targetAsset.isEdited = true;
            targetAsset.lastEditSource = 'option2_update';

            const changedList = ['Equipment Number ADS', 'Account Asset Number (AA)'];
            if (newQr) changedList.push('QR Document');
            if (newPhase) changedList.push('Phase');

            // Log activity as Part 2: Asset Change & Edit for existing asset
            logAssetActivity({
              type: 'edit',
              source: 'option2_update',
              equipmentId: targetAsset.equipmentId || targetEqId,
              equipmentType: targetAsset.equipmentType || 'Underground Cable',
              voltageLevel: targetAsset.voltageLevel ? `${targetAsset.voltageLevel} kV` : '115 kV',
              area: getAssetArea(targetAsset) || 'N1',
              operatorName: editorName,
              userEmail: user?.email,
              timestamp: bangkokEditTime,
              details: `Option 2: Updated ADS (${newAds || targetAsset.assetNumber || 'N/A'}) & AA (${newAa || targetAsset.adsNumber || 'N/A'}) for existing asset ${targetAsset.peaNumber || targetAsset.equipmentId}`,
              changedFields: changedList,
              gps: targetAsset.gps,
              substationName: targetAsset.substationName,
              landmark: targetAsset.landmark,
              city: targetAsset.city
            }).catch(e => console.warn("Failed logging Option 2 edit activity:", e));

            // Send real-time notification to Firestore for Admin notification bar
            sendAdminNotification({
              type: 'edit',
              title: 'Asset Record Edited (CSV Update)',
              message: `User ${user?.name || 'Admin'} updated ADS/AA values for asset ${targetAsset.equipmentId || targetEqId}.`,
              equipmentId: targetAsset.equipmentId || targetEqId,
              operatorName: user?.name || 'Admin',
              userEmail: user?.email || '',
              timestamp: bangkokEditTime,
              details: `Option 2: Updated ADS (${newAds || targetAsset.assetNumber || 'N/A'}) & AA (${newAa || targetAsset.adsNumber || 'N/A'}) via CSV updates.`,
              area: getAssetArea(targetAsset) || 'N1'
            }).catch(e => console.warn("Failed sending notification for CSV update:", e));
          }
        }
      });

      updatedCount = assetsToUpdateInMemory.length;

      try {
        if (assets && assets.length > 0) {
          localStorage.setItem('local_cable_assets', JSON.stringify(assets));
          localStorage.setItem('pea_central_assets_backup', JSON.stringify(assets));
          
          // Save to central assets cache in background - DO NOT AWAIT to prevent UI hanging under offline/quota limits
          saveCentralAssetsCache(assets, true).catch(e => {
            console.warn("Background cache save failed in Option 2:", e);
          });
        }
      } catch (e) {
        console.warn("Failed saving updated assets locally in Option 2:", e);
      }

      setOption2StatusMsg(`Option 2 Update Succeeded! Successfully updated ADS & AA for ${updatedCount} assets.`);
      setOption2ReviewList([]);
      setCsvParsedRows([]);
      setSelectedCsvOption(null);
      invalidateFastRegionalIdentifierCache();
      onRefresh();
    } catch (err: any) {
      alert(`Option 2 error: ${err.message}`);
    } finally {
      setIsProcessingOption2(false);
      setOption2TotalToUpdate(0);
      setOption2CurrentIndex(0);
      setOption2CurrentPea('');
    }
  };

  // Duplicate integrity check algorithm
  const duplicateReports = useMemo(() => {
    const peaMap = new Map<string, CableAsset[]>();
    const assetMap = new Map<string, CableAsset[]>();
    const aaMap = new Map<string, CableAsset[]>();

    assets.forEach(asset => {
      const pea = (asset.peaNumber || '').trim();
      const ads = (asset.assetNumber || '').trim();
      const aa = (asset.adsNumber || '').trim();

      if (pea) {
        if (!peaMap.has(pea)) peaMap.set(pea, []);
        peaMap.get(pea)!.push(asset);
      }
      if (ads) {
        if (!assetMap.has(ads)) assetMap.set(ads, []);
        assetMap.get(ads)!.push(asset);
      }
      if (aa) {
        if (!aaMap.has(aa)) aaMap.set(aa, []);
        aaMap.get(aa)!.push(asset);
      }
    });

    const peaDuplicates: any[] = [];
    const sapDuplicates: any[] = [];
    const aaDuplicates: any[] = [];

    peaMap.forEach((items, key) => {
      if (items.length > 1) {
        peaDuplicates.push({ key, items, type: 'PEA Number' });
      }
    });
    assetMap.forEach((items, key) => {
      if (items.length > 1) {
        sapDuplicates.push({ key, items, type: 'Equipment Number ADS' });
      }
    });
    aaMap.forEach((items, key) => {
      if (items.length > 1) {
        aaDuplicates.push({ key, items, type: 'Account Asset Number (AA)' });
      }
    });

    return { peaDuplicates, sapDuplicates, aaDuplicates };
  }, [assets]);

  const allDuplicates = useMemo(() => {
    let result: any[] = [];
    if (integrityFilterType === 'all' || integrityFilterType === 'pea') {
      result = [...result, ...duplicateReports.peaDuplicates];
    }
    if (integrityFilterType === 'all' || integrityFilterType === 'sap') {
      result = [...result, ...duplicateReports.sapDuplicates];
    }
    if (integrityFilterType === 'all' || integrityFilterType === 'aa') {
      result = [...result, ...duplicateReports.aaDuplicates];
    }
    return result;
  }, [duplicateReports, integrityFilterType]);

  const handleResolveDuplicate = async (dup: any, action: 'keep_latest' | 'rename' | 'delete') => {
    setResolvingId(dup.key);
    setResolveAction(action);
    try {
      if (action === 'keep_latest') {
        // Keep the latest record and modify / reset the duplicates on spreadsheet
        const sorted = [...dup.items].sort((a, b) => b.number - a.number);
        const survivor = sorted[0];
        const duplicatesToEliminate = sorted.slice(1);

        let masterMapSheets: { [area: string]: string } = {};
        try {
          const masterMap = await getMasterSpreadsheetsMap(activeToken, false);
          masterMapSheets = masterMap.spreadsheets || {};
        } catch (e) {}

        for (const item of duplicatesToEliminate) {
          const itemArea = (getAssetArea(item) || '').toUpperCase();
          const itemSpreadsheetId = item.spreadsheetId || (itemArea ? masterMapSheets[itemArea] : '') || spreadsheetId;
          if (itemSpreadsheetId) {
            const mappings = await fetchSheetsRowIndices(activeToken, itemSpreadsheetId, item.equipmentId, item.number);
            if (mappings.genRowIndex > 0) {
              // Update field with a custom cleared tag or rename
              const nullifiedRow = [
                item.number,
                getBangkokTimestamp(),
                'Automated Resolve',
                item.voltageLevel,
                item.city,
                item.equipmentType,
                item.manufacturer,
                normalizeCountryToFullName(item.country),
                item.locationType,
                item.substationName,
                item.landmark,
                `${item.gps.lat}, ${item.gps.lng}`,
                item.yearOfRegistration,
                `DELETED-${item.peaNumber}`, // prefix duplicate to clear constraint
                `DEL-${item.assetNumber}`,
                `DEL-${item.adsNumber}`,
                item.productionMonth || '',
                item.installationDate || '',
                item.wbs || '',
                item.businessType || '',
                item.costCenter || '',
                item.gistag || '',
                item.class || '',
                item.contractNumber || '',
                item.feeder || '',
                item.substationId || '',
                item.operateId || '',
                item.serialNumber || '',
                item.model || '',
                item.workOrder || '',
                item.size || '',
                `DEL-${item.equipmentId}`
              ];
              await updateSheetRow(activeToken, itemSpreadsheetId, 'General Information', mappings.genRowIndex, nullifiedRow, 'A:AF');
            }
          } else {
            // Local offline resolution
            const localSaved = localStorage.getItem('local_cable_assets');
            if (localSaved) {
              let parsed = JSON.parse(localSaved);
              parsed = parsed.filter((x: any) => x.number !== item.number);
              localStorage.setItem('local_cable_assets', JSON.stringify(parsed));
            }
          }
        }
        alert(`Duplicate code resolved! Cleared ${duplicatesToEliminate.length} secondary entries.`);
        invalidateFastRegionalIdentifierCache();
        onRefresh();
      } else {
        alert("Action queued for SAP manual override.");
      }
    } catch (err: any) {
      alert(`Conflict resolution failed: ${err.message}`);
    } finally {
      setResolvingId(null);
      setResolveAction('');
    }
  };

  const startEditingAsset = (asset: CableAsset) => {
    setEditingAsset(asset);
    setEditPea(asset.peaNumber || '');
    setEditAds(asset.assetNumber || ''); // Equipment Number ADS mapped to asset.assetNumber
    setEditAa(asset.adsNumber || ''); // Account Asset Number (AA) mapped to asset.adsNumber
  };

  const saveManualEdit = async () => {
    if (!editingAsset) return;
    setSavingAssetId(editingAsset.equipmentId);
    try {
      let targetSheetId = editingAsset.spreadsheetId;
      if (!targetSheetId) {
        try {
          const masterMap = await getMasterSpreadsheetsMap(activeToken, false);
          const assetArea = (getAssetArea(editingAsset) || '').toUpperCase();
          if (assetArea && masterMap.spreadsheets?.[assetArea]) {
            targetSheetId = masterMap.spreadsheets[assetArea];
          }
        } catch (e) {}
      }
      if (!targetSheetId) targetSheetId = spreadsheetId || undefined;
      if (targetSheetId) {
        const mappings = await fetchSheetsRowIndices(activeToken, targetSheetId, editingAsset.equipmentId, editingAsset.number);
        if (mappings.genRowIndex > 0) {
          const finalPeaNumber = editPea.trim();
          const finalAssetNumber = editAds.trim();
          const finalAdsNumber = editAa.trim();
          
          const updatedEquipmentId = editingAsset.equipmentId;

          // Build generalRow with 32 columns
          const generalRow = [
            editingAsset.number,
            getBangkokTimestamp(),
            'Manual Edit',
            editingAsset.voltageLevel,
            editingAsset.city,
            editingAsset.equipmentType,
            editingAsset.manufacturer || 'Prysmian Group',
            normalizeCountryToFullName(editingAsset.country || 'Thailand'),
            editingAsset.locationType,
            editingAsset.substationName || 'Main Station',
            editingAsset.landmark || 'No landmarks',
            `${editingAsset.gps?.lat || '13.7563'}, ${editingAsset.gps?.lng || '100.5018'}`,
            editingAsset.yearOfRegistration,
            finalPeaNumber,
            finalAssetNumber,
            finalAdsNumber,
            editingAsset.productionMonth || 'N/A',
            editingAsset.installationDate || 'N/A',
            editingAsset.wbs || 'N/A',
            editingAsset.businessType || 'N/A',
            editingAsset.costCenter || 'N/A',
            editingAsset.gistag || 'N/A',
            editingAsset.class || 'N/A',
            editingAsset.contractNumber || 'N/A',
            editingAsset.feeder || 'N/A',
            editingAsset.substationId || 'N/A',
            editingAsset.operateId || 'N/A',
            editingAsset.serialNumber || 'N/A',
            editingAsset.model || 'N/A',
            editingAsset.workOrder || 'N/A',
            editingAsset.size || 'N/A',
            editingAsset.assetValue || 'N/A',
            updatedEquipmentId,
            editingAsset.qrDocument || '',
            editingAsset.phase || '',
            normalizeRegistrationMethod(editingAsset.registrationMethod),
            editingAsset.materialCode || '',
            editingAsset.batch || '',
            editingAsset.poNumber || '',
            editingAsset.poItem || '',
            editingAsset.maintenanceArea || '',
            editingAsset.warrantyUpdateIndicator || '',
            editingAsset.warrantyStartDate || '',
            editingAsset.warrantyEndDate || ''
          ];

          await updateSheetRow(activeToken, targetSheetId, 'General Information', mappings.genRowIndex, generalRow, 'A:AR');
          
          // Update engineering row if present
          if (mappings.engRowIndex > 0) {
            const engineeringRow = [
              editingAsset.number,
              editingAsset.timestamp,
              editingAsset.operatorName,
              updatedEquipmentId,
              editingAsset.loadCurrent || 0,
              editingAsset.sheathCurrent || 0,
              editingAsset.surfaceTemperature || 0,
              editingAsset.externalDischarge || 0,
              editingAsset.pdResult || 'None',
              editingAsset.onlinePdAmplitude || 0,
              editingAsset.insulationResistance || 0,
              editingAsset.tanDelta || 'No Action Required'
            ];
            await updateSheetRow(activeToken, targetSheetId, 'Engineering Information', mappings.engRowIndex, engineeringRow, 'A:L');
          }

          // Update visual row if present
          if (mappings.visRowIndex > 0) {
            const visualRow = [
              editingAsset.number,
              editingAsset.timestamp,
              editingAsset.operatorName,
              updatedEquipmentId,
              editingAsset.visualPictureUrl || '',
              editingAsset.thermalImageUrl || ''
            ];
            await updateSheetRow(activeToken, targetSheetId, 'Visual & Thermal Images', mappings.visRowIndex, visualRow, 'A:F');
          }
        }
      } else {
        // Fallback local storage update
        const localSaved = localStorage.getItem('local_cable_assets');
        if (localSaved) {
          const parsed = JSON.parse(localSaved);
          const idx = parsed.findIndex((x: any) => x.equipmentId === editingAsset.equipmentId);
          if (idx !== -1) {
            const finalPeaNumber = editPea.trim();
            const finalAssetNumber = editAds.trim();
            const finalAdsNumber = editAa.trim();
            const updatedEquipmentId = editingAsset.equipmentId;
            
            parsed[idx] = {
              ...parsed[idx],
              peaNumber: finalPeaNumber,
              assetNumber: finalAssetNumber,
              adsNumber: finalAdsNumber,
              equipmentId: updatedEquipmentId
            };
            localStorage.setItem('local_cable_assets', JSON.stringify(parsed));
          }
        }
      }

      alert('Asset updated successfully to resolve duplicate conflict.');
      setEditingAsset(null);
      invalidateFastRegionalIdentifierCache();
      onRefresh();
    } catch (err: any) {
      alert(`Error updating asset: ${err.message}`);
    } finally {
      setSavingAssetId(null);
    }
  };

  const chartData = useMemo(() => {
    return [
      { name: 'PEA Number', count: duplicateReports.peaDuplicates.length, color: '#8B5CF6' },
      { name: 'Equipment Number ADS', count: duplicateReports.sapDuplicates.length, color: '#EC4899' },
      { name: 'Account Asset Number (AA)', count: duplicateReports.aaDuplicates.length, color: '#3B82F6' }
    ];
  }, [duplicateReports]);

  return (
    <div className="space-y-6" id="registration-suite-root">
      {/* Primary Header Card with Info */}
      <div className="bg-purple-900 rounded-3xl p-6 text-white flex flex-col md:flex-row justify-between items-start md:items-center gap-4 relative overflow-hidden">
        <div className="absolute right-0 top-0 bottom-0 w-1/3 bg-radial from-purple-800/20 via-purple-900/10 to-transparent pointer-events-none" />
        <div className="relative">
          <span className="text-[10px] font-extrabold uppercase tracking-widest bg-purple-800 text-purple-200 px-3 py-1 rounded-md">
            Administrative Suite
          </span>
          <h2 className="text-xl font-extrabold mt-1.5 flex items-center gap-2">
            Asset Registration & Integrity Checks
            <Sparkles className="w-5 h-5 text-yellow-400" />
          </h2>
          <p className="text-xs text-purple-200 mt-1 max-w-xl">
            Register new high-voltage grid equipment into PEA cable assets database. Validate records, resolve code conflicts, and synchronize with all 12 regional files.
          </p>
        </div>

        {/* Tab Selection */}
        <div className="flex bg-purple-950/60 p-1 rounded-xl border border-purple-700/30 w-full md:w-auto shrink-0">
          <button
            onClick={() => setActiveSubTab('register')}
            className={`flex-1 md:flex-initial text-xs font-bold px-4 py-2 rounded-lg transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
              activeSubTab === 'register' ? 'bg-purple-700 text-white shadow-md' : 'text-purple-200 hover:text-white'
            }`}
          >
            <PlusCircle className="w-4 h-4" />
            Asset Registration
          </button>
          <button
            onClick={() => setActiveSubTab('integrity')}
            className={`flex-1 md:flex-initial text-xs font-bold px-4 py-2 rounded-lg transition-all cursor-pointer flex items-center justify-center gap-1.5 relative ${
              activeSubTab === 'integrity' ? 'bg-purple-700 text-white shadow-md' : 'text-purple-200 hover:text-white'
            }`}
          >
            <ShieldAlert className="w-4 h-4" />
            Integrity Scanner
            {allDuplicates.length > 0 && (
              <span className="absolute -top-1.5 -right-1.5 bg-red-500 text-white font-extrabold text-[9px] w-5 h-5 rounded-full flex items-center justify-center border-2 border-purple-900">
                {allDuplicates.length}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* Active Registration Mode Bar (ZPMC001 vs ZMME020) */}
      {activeSubTab === 'register' && (
        <div
          className={`rounded-2xl border px-4 py-3 flex flex-col md:flex-row items-start md:items-center justify-between gap-3 transition-colors ${
            isZmme020Active
              ? 'bg-teal-50/80 border-teal-200'
              : 'bg-purple-50/70 border-purple-200'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                isZmme020Active ? 'bg-teal-700 text-white' : 'bg-purple-900 text-white'
              }`}
            >
              <Layers className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[10px] font-black uppercase tracking-wider text-gray-500">
                  Active Registration Mode
                </span>
                <span
                  className={`text-[11px] font-black font-mono px-2 py-0.5 rounded-md ${
                    isZmme020Active
                      ? 'bg-teal-700 text-white'
                      : 'bg-purple-900 text-white'
                  }`}
                >
                  {isZmme020Active ? REG_METHOD_ZMME020 : REG_METHOD_ZPMC001}
                </span>
              </div>
              <p className="text-[11px] text-gray-600 mt-0.5">
                {isZmme020Active
                  ? 'SAP ZMME020 SerData workflow: enforces 538-brand SAP Library, 42-col mixed CSV template, stacked S+C ANSI .txt output, and Google Sheets Cols AJ–AR.'
                  : 'Standard legacy ZPMC001 workflow: 33-col CSV template, UTF-8 SAP .txt output, and tags registered rows as ZPMC001 (No SerData).'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            <button
              type="button"
              onClick={() => setShowRegistrationModeModal(true)}
              className={`px-3 py-1.5 rounded-xl text-[11px] font-bold border transition-colors cursor-pointer flex items-center gap-1.5 ${
                isZmme020Active
                  ? 'bg-white border-teal-300 text-teal-900 hover:bg-teal-100/70'
                  : 'bg-white border-purple-300 text-purple-900 hover:bg-purple-100/70'
              }`}
            >
              <ArrowLeftRight className="w-3.5 h-3.5" />
              Switch Mode
            </button>
            <button
              type="button"
              onClick={handleManualSyncZmme020Schema}
              disabled={isSyncingZmme020Schema}
              className="px-3 py-1.5 rounded-xl text-[11px] font-bold bg-white border border-gray-200 text-gray-700 hover:bg-gray-50 transition-colors cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
              title="Ensure Columns AJ–AR exist across all 12 regional Google Sheets and tag existing rows as ZPMC001 (No SerData)"
            >
              <Database className={`w-3.5 h-3.5 text-teal-700 ${isSyncingZmme020Schema ? 'animate-spin' : ''}`} />
              {isSyncingZmme020Schema ? 'Syncing 12 Sheets...' : 'Sync Schema (AJ–AR)'}
            </button>
          </div>
        </div>
      )}

      {schemaSyncBanner && (() => {
        const isErr = schemaSyncBanner.startsWith('ERROR:');
        return (
          <div
            className={`px-4 py-2.5 rounded-xl border flex items-center justify-between gap-3 text-[11px] font-semibold ${
              isErr
                ? 'bg-red-50 border-red-300 text-red-900'
                : 'bg-teal-50 border-teal-200 text-teal-900'
            }`}
          >
            <div className="flex items-center gap-2">
              {isErr ? (
                <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-teal-700 shrink-0" />
              )}
              <span>{isErr ? schemaSyncBanner.replace(/^ERROR:\s*/, '') : schemaSyncBanner}</span>
            </div>
            <button
              type="button"
              onClick={() => setSchemaSyncBanner(null)}
              className={isErr ? 'text-red-600 hover:text-red-900 cursor-pointer' : 'text-teal-600 hover:text-teal-900 cursor-pointer'}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        );
      })()}

      {commitSuccess && (
        <div className="bg-emerald-50 border border-emerald-100 p-4 rounded-xl flex items-center gap-3 text-emerald-800 text-xs font-semibold shadow-xs">
          <CheckCircle className="w-5 h-5 text-emerald-600 shrink-0" />
          <span>{commitSuccess}</span>
        </div>
      )}

      {/* SUB-VIEW 1: REGISTRATION (Manual Entry & CSV Import) */}
      {activeSubTab === 'register' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Latest PEA Number Panel with 4 Dropdown Filters */}
          <div className="lg:col-span-2 bg-white rounded-3xl border border-gray-100 shadow-xs p-6 space-y-6">
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 border-b border-gray-100 pb-4">
              <div>
                <h3 className="text-sm font-black text-gray-900 uppercase flex items-center gap-2">
                  <Database className="w-4 h-4 text-purple-700" />
                  Latest PEA Number Inspection (Protocol Filters & 12 Google Sheets)
                </h3>
                <p className="text-[11px] text-gray-400 mt-0.5">
                  Select parameters below to audit Column N ("PEA Number") across all 12 regional PEA database spreadsheets
                </p>
              </div>
              <button
                onClick={checkLatestPeaWithFilters}
                disabled={isCheckingPea}
                className="bg-purple-900 hover:bg-purple-800 text-white px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 cursor-pointer disabled:opacity-50 shadow-sm"
              >
                <Search className={`w-4 h-4 text-yellow-400 ${isCheckingPea ? 'animate-spin' : ''}`} />
                Finding Latest PEA Number
              </button>
            </div>

            {/* 5 Dropdown Filters Grid */}
            <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-4 bg-purple-50/50 border border-purple-100 p-4 rounded-2xl">
              {/* 1. Voltage Level */}
              <div className="flex flex-col gap-1.5">
                <label className="text-[10px] font-bold text-purple-900 uppercase">1. Voltage Level</label>
                <select
                  value={filterVoltage}
                  onChange={e => handleVoltageChange(e.target.value)}
                  className="bg-white border border-purple-200 rounded-xl py-2 px-3 text-xs font-medium text-gray-800 focus:outline-hidden focus:border-purple-600"
                >
                  <option value="230">230 kV</option>
                  <option value="115">115 kV</option>
                  <option value="33">33 kV</option>
                  <option value="22">22 kV</option>
                  <option value="0.4">0.4 kV</option>
                </select>
              </div>

              {/* 2. Equipment Type */}
              <div className="flex flex-col gap-1.5">
                <label className="text-[10px] font-bold text-purple-900 uppercase">2. Equipment Type</label>
                <select
                  value={filterEquipmentType}
                  onChange={e => handleEquipmentTypeChange(e.target.value as EquipmentType)}
                  className="bg-white border border-purple-200 rounded-xl py-2 px-3 text-xs font-medium text-gray-800 focus:outline-hidden focus:border-purple-600"
                >
                  {availableEquipmentTypes.map(t => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </select>
              </div>

              {/* 3. Location Type */}
              <div className="flex flex-col gap-1.5">
                <label className="text-[10px] font-bold text-purple-900 uppercase">3. Location Type</label>
                <select
                  value={filterLocationType}
                  onChange={e => handleLocationTypeChange(e.target.value as LocationType)}
                  className="bg-white border border-purple-200 rounded-xl py-2 px-3 text-xs font-medium text-gray-800 focus:outline-hidden focus:border-purple-600"
                >
                  {availableLocationTypes.map(loc => (
                    <option key={loc} value={loc}>{loc}</option>
                  ))}
                </select>
              </div>

              {/* 4. Size */}
              <div className="flex flex-col gap-1.5">
                <label className="text-[10px] font-bold text-purple-900 uppercase">4. Size / Spec</label>
                <select
                  value={filterSize}
                  onChange={e => setFilterSize(e.target.value)}
                  className="bg-white border border-purple-200 rounded-xl py-2 px-3 text-xs font-medium text-gray-800 focus:outline-hidden focus:border-purple-600"
                >
                  {availableSizes.map(sz => (
                    <option key={sz} value={sz}>{sz}</option>
                  ))}
                </select>
              </div>

              {/* 5. Installation Year */}
              <div className="flex flex-col gap-1.5">
                <label className="text-[10px] font-bold text-purple-900 uppercase">5. Installation Year</label>
                <select
                  value={filterYear}
                  onChange={e => setFilterYear(e.target.value)}
                  className="bg-white border border-purple-200 rounded-xl py-2 px-3 text-xs font-medium text-gray-800 focus:outline-hidden focus:border-purple-600"
                >
                  {Array.from({ length: 15 }, (_, i) => {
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

            {scanMessage && (
              <div className="bg-purple-50/60 border border-purple-100 p-3 rounded-xl text-[11px] text-purple-900 font-medium flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-purple-600 shrink-0" />
                <span>{scanMessage}</span>
              </div>
            )}

            {/* Protocol Inspection Result Card */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="bg-gray-50 border border-gray-200 rounded-2xl p-4 flex flex-col justify-between">
                <div>
                  <span className="text-[9px] font-bold text-gray-400 uppercase block">Protocol Prefix Pattern</span>
                  <span className="text-sm font-black font-mono text-purple-900 mt-1 block">
                    {filterScanResult.protocolPrefix || 'Evaluating...'}
                  </span>
                </div>
                <span className="text-[10px] text-gray-500 mt-2 block">
                  Based on Type, Year (2569), Voltage & Size rules
                </span>
              </div>

              <div className="bg-gray-50 border border-gray-200 rounded-2xl p-4 flex flex-col justify-between">
                <div>
                  <span className="text-[9px] font-bold text-gray-400 uppercase block">Latest PEA Number Found</span>
                  <span className="text-sm font-black font-mono text-emerald-700 mt-1 block">
                    {filterScanResult.latestPea}
                  </span>
                </div>
                <div className="flex justify-between items-center mt-2 text-[10px] text-gray-500">
                  <span>Source Area: <strong>{filterScanResult.area}</strong></span>
                  <span>Matches: <strong>{filterScanResult.matchingCount}</strong></span>
                </div>
              </div>

              <div className="bg-purple-900 text-white rounded-2xl p-4 flex flex-col justify-between shadow-sm">
                <div>
                  <span className="text-[9px] font-bold text-purple-300 uppercase block">Suggested Next Running PEA</span>
                  <span className="text-sm font-black font-mono text-yellow-400 mt-1 block flex items-center gap-1.5">
                    {filterScanResult.suggestedNextPea}
                    {filterScanResult.suggestedNextPea && filterScanResult.suggestedNextPea !== 'N/A' && (
                      <Copy 
                        className="w-3.5 h-3.5 text-purple-200 cursor-pointer hover:text-white"
                        onClick={() => {
                          navigator.clipboard.writeText(filterScanResult.suggestedNextPea);
                          alert(`Copied Next PEA Number: ${filterScanResult.suggestedNextPea}`);
                        }}
                      />
                    )}
                  </span>
                </div>
                <span className="text-[10px] text-purple-200 mt-2 block">
                  Next incremental running ID
                </span>
              </div>
            </div>

            {/* Option 1 Review Panel */}
            {selectedCsvOption === 1 && (() => {
              const option1IntegrityList = option1ReviewList.map(rec => evaluateCsvRecordIntegrity(rec));
              const option1ZmmeList = option1ReviewList.map(rec => evaluateZmme020RowValidation(rec));
              const totalOption1Errors = option1IntegrityList.reduce(
                (sum, item, idx) => sum + item.errorCount + (option1ZmmeList[idx]?.errorCount || 0),
                0
              );
              const rowsWithOption1Errors = option1IntegrityList.filter(
                (item, idx) => item.hasErrors || Boolean(option1ZmmeList[idx]?.hasErrors)
              ).length;

              const updateOption1FieldInline = (rIdx: number, fieldKey: string, rawNewVal: string) => {
                setOption1ReviewList(prev => {
                  const updated = [...prev];
                  const target = { ...updated[rIdx] };

                  if (fieldKey === 'gps') {
                    const gpsRes = validateAndTransformCsvGps(rawNewVal);
                    target.gps = gpsRes.isValid ? gpsRes.value : rawNewVal;
                    target.rawGps = rawNewVal;
                  } else if (fieldKey === 'yearOfRegistration') {
                    const yrRes = validateAndTransformCsvRegistrationYear(rawNewVal);
                    target.yearOfRegistration = yrRes.isValid ? yrRes.value : rawNewVal;
                  } else if (fieldKey === 'installationDate') {
                    const dtRes = validateAndTransformCsvInstallationDate(rawNewVal);
                    target.installationDate = dtRes.isValid ? dtRes.value : rawNewVal;
                  } else {
                    target[fieldKey] = rawNewVal;
                  }

                  // Recalculate PEA number & Equipment ID if a core attribute changed and is valid
                  const areaOk = validateCsvPeaArea(target.area).isValid;
                  const voltOk = validateCsvVoltageLevel(target.voltageLevel).isValid;
                  const locOk = validateCsvLocationType(target.locationType).isValid;
                  const cityOk = validateCsvCityForArea(target.city, target.area).isValid;
                  const yearOk = validateAndTransformCsvRegistrationYear(target.yearOfRegistration).isValid;
                  const dateOk = validateAndTransformCsvInstallationDate(target.installationDate).isValid;

                  const safeArea = areaOk ? target.area : 'N1';
                  const safeVolt = voltOk ? target.voltageLevel : '22';
                  const safeLoc = locOk ? target.locationType : 'Distribution Line';
                  const safeCity = cityOk ? target.city : (PEA_AREA_CITIES[safeArea]?.[0] || 'Chiang Mai');
                  const safeYear = yearOk ? target.yearOfRegistration : String(new Date().getFullYear());
                  const safeDate = dateOk ? target.installationDate : normalizeInstallationDate(new Date().toISOString().split('T')[0]);

                  if (['voltageLevel', 'locationType', 'installationDate', 'yearOfRegistration'].includes(fieldKey)) {
                    const existingPool: { pea: string; area: string }[] = [];
                    assets.forEach(a => {
                      if (a.peaNumber) existingPool.push({ pea: a.peaNumber.trim(), area: getAssetArea(a) || 'N1' });
                    });
                    updated.forEach((otherRec, idx) => {
                      if (idx !== rIdx && otherRec.peaNumber) {
                        existingPool.push({ pea: otherRec.peaNumber, area: otherRec.area || 'N1' });
                      }
                    });
                    target.peaNumber = generateAutoPeaForCsvRow(
                      safeVolt,
                      target.equipmentType,
                      safeLoc,
                      target.size,
                      existingPool,
                      safeDate,
                      safeYear
                    );
                  }

                  if (!target.inputEquipmentId) {
                    const condParams = {
                      area: safeArea,
                      voltage: safeVolt,
                      year: safeYear,
                      locationType: safeLoc,
                      equipmentType: target.equipmentType,
                      city: safeCity
                    };
                    const runningNum = getLatestEquipmentRunningNumber(assets, condParams) + 1;
                    target.equipmentId = generateEquipmentId({
                      ...condParams,
                      cityIndex: runningNum,
                      peaNumber: target.peaNumber
                    });
                  }

                  updated[rIdx] = target;
                  return updated;
                });

                // Also sync back to csvParsedRows (row index rIdx + 1 because row 0 is header)
                setCsvParsedRows(prevRows => {
                  if (!prevRows || prevRows.length <= rIdx + 1) return prevRows;
                  const nextRows = [...prevRows];
                  const rowCopy = [...(nextRows[rIdx + 1] || [])];
                  while (rowCopy.length <= 29) rowCopy.push('');
                  if (fieldKey === 'voltageLevel') rowCopy[0] = rawNewVal;
                  if (fieldKey === 'area') rowCopy[1] = rawNewVal;
                  if (fieldKey === 'city') rowCopy[2] = rawNewVal;
                  if (fieldKey === 'gps') {
                    const gpsRes = validateAndTransformCsvGps(rawNewVal);
                    rowCopy[3] = gpsRes.isValid ? gpsRes.value : rawNewVal;
                  }
                  if (fieldKey === 'locationType') rowCopy[4] = rawNewVal;
                  if (fieldKey === 'productionMonth') rowCopy[15] = rawNewVal;
                  if (fieldKey === 'yearOfRegistration') {
                    const yrRes = validateAndTransformCsvRegistrationYear(rawNewVal);
                    rowCopy[16] = yrRes.isValid ? yrRes.value : rawNewVal;
                  }
                  if (fieldKey === 'installationDate') {
                    const dtRes = validateAndTransformCsvInstallationDate(rawNewVal);
                    rowCopy[21] = dtRes.isValid ? dtRes.value : rawNewVal;
                  }
                  nextRows[rIdx + 1] = rowCopy;
                  return nextRows;
                });
              };

              return (
                <div className="mt-6 pt-6 border-t border-gray-100 space-y-4">
                  <div className="flex flex-wrap justify-between items-center gap-2">
                    <div>
                      <h4 className="text-xs font-black text-gray-900 uppercase">Option 1: New Asset Data Review Panel (31 Data Details)</h4>
                      <p className="text-[10px] text-gray-400">Verify extracted attributes & generated PEA numbers from uploaded file. Click "Check & Edit" to adjust any field.</p>
                    </div>
                    <div className="flex items-center gap-2">
                      {!isLoadingOption1Review && totalOption1Errors > 0 && (
                        <span className="text-[10px] bg-red-100 text-red-700 border border-red-300 font-black px-2.5 py-1 rounded-lg flex items-center gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5 text-red-600" />
                          {totalOption1Errors} Integrity {totalOption1Errors === 1 ? 'Error' : 'Errors'} ({rowsWithOption1Errors} {rowsWithOption1Errors === 1 ? 'Row' : 'Rows'})
                        </span>
                      )}
                      {!isLoadingOption1Review && option1ReviewList.length > 0 && totalOption1Errors === 0 && (
                        <span className="text-[10px] bg-emerald-100 text-emerald-800 border border-emerald-200 font-bold px-2.5 py-1 rounded-lg flex items-center gap-1">
                          <CheckCircle className="w-3 h-3 text-emerald-600" />
                          Data Integrity Verified
                        </span>
                      )}
                      <span className="text-[10px] bg-purple-100 text-purple-900 font-bold px-2.5 py-1 rounded-lg flex items-center gap-1.5">
                        {isLoadingOption1Review ? (
                          <>
                            <Loader2 className="w-3 h-3 animate-spin text-purple-800" />
                            Evaluating PEA Rules...
                          </>
                        ) : (
                          `${option1ReviewList.length} assets ready`
                        )}
                      </span>
                    </div>
                  </div>

                  {isLoadingOption1Review ? (
                    <div className="border border-purple-200 rounded-2xl p-10 bg-purple-50/40 flex flex-col items-center justify-center text-center space-y-3">
                      <Loader2 className="w-9 h-9 text-purple-800 animate-spin" />
                      <div>
                        <h5 className="text-xs font-black text-purple-950 uppercase tracking-wider">Scanning Google Sheets & Evaluating PEA Rules</h5>
                        <p className="text-[10px] text-purple-800/80 mt-1">Running background data integrity check and auto-assigning next incremental PEA running numbers...</p>
                      </div>
                    </div>
                  ) : option1ReviewList.length > 0 ? (
                    <>
                      <div className="max-h-[440px] overflow-y-auto space-y-3 border border-purple-100 rounded-2xl p-3 bg-purple-50/20">
                        {option1ReviewList.map((rec, rIdx) => {
                          const integrity = option1IntegrityList[rIdx];
                          const zmmeVal = option1ZmmeList[rIdx];
                          const rowHasErrors = integrity.hasErrors || Boolean(zmmeVal?.hasErrors);
                          const rowErrorCount = integrity.errorCount + (zmmeVal?.errorCount || 0);
                          const showZmmeRow = isZmme020Active || isZmme020Method(rec.registrationMethod);
                          const validCitiesForArea = PEA_AREA_CITIES[rec.area] || [];

                          return (
                            <div
                              key={rIdx}
                              className={`bg-white border p-3.5 rounded-2xl text-[10px] space-y-2.5 shadow-2xs transition-all ${
                                rowHasErrors ? 'border-red-300 ring-1 ring-red-200' : 'border-gray-100'
                              }`}
                            >
                              {/* Top Bar */}
                              <div className="flex justify-between items-center border-b border-gray-100 pb-2">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="font-mono text-purple-900 bg-purple-50 px-2 py-0.5 rounded font-black">Row #{rec.rowNum}</span>
                                  <span className="font-black text-gray-900 text-xs">{rec.equipmentType || 'N/A'}</span>
                                  <span className="bg-purple-100 text-purple-800 px-2 py-0.5 rounded font-bold">{rec.voltageLevel || 'N/A'} kV</span>
                                  <span
                                    className={`px-2 py-0.5 rounded font-mono font-bold text-[9px] ${
                                      showZmmeRow ? 'bg-teal-100 text-teal-900' : 'bg-gray-100 text-gray-700'
                                    }`}
                                  >
                                    {showZmmeRow ? REG_METHOD_ZMME020 : REG_METHOD_ZPMC001}
                                  </span>
                                  {rowHasErrors && (
                                    <span className="bg-red-50 text-red-600 border border-red-200 px-2 py-0.5 rounded font-bold text-[9px] flex items-center gap-1">
                                      <AlertTriangle className="w-3 h-3 text-red-500" />
                                      {rowErrorCount} field{rowErrorCount > 1 ? 's' : ''} require correction
                                    </span>
                                  )}
                                </div>
                                <button
                                  onClick={() => setEditingOption1Item({ index: rIdx, data: { ...rec } })}
                                  className="bg-purple-900 hover:bg-purple-800 text-white px-3 py-1 rounded-lg text-[10px] font-bold transition-all flex items-center gap-1 cursor-pointer shadow-2xs"
                                >
                                  <Edit className="w-3 h-3 text-yellow-400" /> Check & Edit
                                </button>
                              </div>

                              {/* 31 Data Details Grid */}
                              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2 bg-gray-50/70 p-2.5 rounded-xl border border-gray-100 text-[10px]">
                                {/* 1. PEA Area (Rule 1: 12 PEA Areas only) */}
                                <div className={!integrity.areaValid ? 'border-2 border-red-500 bg-red-50/90 rounded-lg p-2 shadow-2xs' : ''}>
                                  <div className="flex items-start justify-between gap-1">
                                    <span className="text-gray-400 font-semibold block">1. PEA Area:</span>
                                    {!integrity.areaValid && (
                                      <span className="text-[9px] font-bold text-red-600 bg-white/95 border border-red-200 px-1.5 py-0.5 rounded text-right leading-tight">
                                        Incorrect data value. Please select the correct value
                                      </span>
                                    )}
                                  </div>
                                  {integrity.areaValid ? (
                                    <span className="font-bold text-gray-800">{rec.area}</span>
                                  ) : (
                                    <select
                                      value=""
                                      onChange={(e) => {
                                        if (e.target.value) updateOption1FieldInline(rIdx, 'area', e.target.value);
                                      }}
                                      className="mt-1 w-full bg-white border border-red-400 text-red-900 font-bold text-[10px] rounded px-2 py-1 focus:outline-none focus:ring-2 focus:ring-red-500 cursor-pointer"
                                    >
                                      <option value="">
                                        {rec.area ? `Invalid: "${rec.area}" — Select 12 PEA Area` : '-- Select 12 PEA Area --'}
                                      </option>
                                      {PEA_AREAS.map((areaCode) => (
                                        <option key={areaCode} value={areaCode}>
                                          {areaCode} ({PEA_AREA_NAMES[areaCode] || areaCode})
                                        </option>
                                      ))}
                                    </select>
                                  )}
                                </div>

                                {/* 2. Voltage Level (Rule 2: 4 Voltage Levels only) */}
                                <div className={!integrity.voltageLevelValid ? 'border-2 border-red-500 bg-red-50/90 rounded-lg p-2 shadow-2xs' : ''}>
                                  <div className="flex items-start justify-between gap-1">
                                    <span className="text-gray-400 font-semibold block">2. Voltage Level:</span>
                                    {!integrity.voltageLevelValid && (
                                      <span className="text-[9px] font-bold text-red-600 bg-white/95 border border-red-200 px-1.5 py-0.5 rounded text-right leading-tight">
                                        Incorrect data value. Please select the correct value
                                      </span>
                                    )}
                                  </div>
                                  {integrity.voltageLevelValid ? (
                                    <span className="font-bold text-gray-800">{rec.voltageLevel} kV</span>
                                  ) : (
                                    <select
                                      value=""
                                      onChange={(e) => {
                                        if (e.target.value) updateOption1FieldInline(rIdx, 'voltageLevel', e.target.value);
                                      }}
                                      className="mt-1 w-full bg-white border border-red-400 text-red-900 font-bold text-[10px] rounded px-2 py-1 focus:outline-none focus:ring-2 focus:ring-red-500 cursor-pointer"
                                    >
                                      <option value="">
                                        {rec.voltageLevel ? `Invalid: "${rec.voltageLevel}" — Select Voltage Level` : '-- Select Voltage Level --'}
                                      </option>
                                      {VOLTAGE_LEVELS.map((v) => (
                                        <option key={v} value={v}>
                                          {v} kV
                                        </option>
                                      ))}
                                    </select>
                                  )}
                                </div>

                                {/* 3. Equipment Type */}
                                <div><span className="text-gray-400 font-semibold block">3. Equipment Type:</span> <span className="font-bold text-gray-800">{rec.equipmentType || 'N/A'}</span></div>
                                {/* 4. Size */}
                                <div><span className="text-gray-400 font-semibold block">4. Size:</span> <span className="font-bold text-gray-800">{rec.size || '[Blank]'}</span></div>
                                {/* 5. Assigned PEA No */}
                                <div><span className="text-gray-400 font-semibold block">5. Assigned PEA No:</span> <span className="font-bold text-purple-900 font-mono">{rec.peaNumber}</span></div>
                                {/* 6. Equip No (ADS) */}
                                <div><span className="text-gray-400 font-semibold block">6. Equip No (ADS):</span> <span className="font-bold text-amber-700">{rec.adsNumber || '[Blank]'}</span></div>
                                {/* 7. Account Asset (AA) */}
                                <div><span className="text-gray-400 font-semibold block">7. Account Asset (AA):</span> <span className="font-bold text-amber-700">{rec.assetNumber || '[Blank]'}</span></div>
                                {/* 8. Manufacturer */}
                                <div><span className="text-gray-400 font-semibold block">8. Manufacturer:</span> <span className="font-bold text-gray-800">{rec.manufacturer || 'N/A'}</span></div>
                                {/* 9. Substation Name */}
                                <div><span className="text-gray-400 font-semibold block">9. Substation Name:</span> <span className="font-bold text-gray-800">{rec.substationName || 'N/A'}</span></div>

                                {/* 10. Location Type (Rule 3: 3 values only) */}
                                <div className={!integrity.locationTypeValid ? 'border-2 border-red-500 bg-red-50/90 rounded-lg p-2 shadow-2xs' : ''}>
                                  <div className="flex items-start justify-between gap-1">
                                    <span className="text-gray-400 font-semibold block">10. Location Type:</span>
                                    {!integrity.locationTypeValid && (
                                      <span className="text-[9px] font-bold text-red-600 bg-white/95 border border-red-200 px-1.5 py-0.5 rounded text-right leading-tight">
                                        Incorrect data value. Please select the correct value
                                      </span>
                                    )}
                                  </div>
                                  {integrity.locationTypeValid ? (
                                    <span className="font-bold text-gray-800">{rec.locationType}</span>
                                  ) : (
                                    <select
                                      value=""
                                      onChange={(e) => {
                                        if (e.target.value) updateOption1FieldInline(rIdx, 'locationType', e.target.value);
                                      }}
                                      className="mt-1 w-full bg-white border border-red-400 text-red-900 font-bold text-[10px] rounded px-2 py-1 focus:outline-none focus:ring-2 focus:ring-red-500 cursor-pointer"
                                    >
                                      <option value="">
                                        {rec.locationType ? `Invalid: "${rec.locationType}" — Select Location Type` : '-- Select Location Type --'}
                                      </option>
                                      {VALID_CSV_LOCATION_TYPES.map((loc) => (
                                        <option key={loc} value={loc}>
                                          {loc}
                                        </option>
                                      ))}
                                    </select>
                                  )}
                                </div>

                                {/* 11. GPS (Rule 4: Auto-converted from DMS/DDM/UTM; if invalid, leave cell empty for manual input) */}
                                <div className={!integrity.gpsValid ? 'border-2 border-red-500 bg-red-50/90 rounded-lg p-2 shadow-2xs' : ''}>
                                  <div className="flex items-start justify-between gap-1">
                                    <span className="text-gray-400 font-semibold block">11. GPS:</span>
                                    {!integrity.gpsValid && (
                                      <span className="text-[9px] font-bold text-red-600 bg-white/95 border border-red-200 px-1.5 py-0.5 rounded text-right leading-tight">
                                        Incorrect data value. Please select the correct value
                                      </span>
                                    )}
                                  </div>
                                  {integrity.gpsValid ? (
                                    <span className="font-mono text-gray-700">{rec.gps}</span>
                                  ) : (
                                    <input
                                      type="text"
                                      value={rec.gps || ''}
                                      placeholder="Enter Lat, Lng (e.g. 13.7563, 100.5018)"
                                      onChange={(e) => updateOption1FieldInline(rIdx, 'gps', e.target.value)}
                                      className="mt-1 w-full bg-white border border-red-400 text-red-900 font-mono font-bold text-[10px] rounded px-2 py-1 focus:outline-none focus:ring-2 focus:ring-red-500"
                                    />
                                  )}
                                </div>

                                {/* 12. City (Rule 5: Dependent on 12 PEA Area) */}
                                <div className={!integrity.cityValid ? 'border-2 border-red-500 bg-red-50/90 rounded-lg p-2 shadow-2xs' : ''}>
                                  <div className="flex items-start justify-between gap-1">
                                    <span className="text-gray-400 font-semibold block">12. City:</span>
                                    {!integrity.cityValid && (
                                      <span className="text-[9px] font-bold text-red-600 bg-white/95 border border-red-200 px-1.5 py-0.5 rounded text-right leading-tight">
                                        Incorrect data value. Please select the correct value
                                      </span>
                                    )}
                                  </div>
                                  {integrity.cityValid ? (
                                    <span className="font-bold text-gray-800">{rec.city}</span>
                                  ) : (
                                    <select
                                      value=""
                                      onChange={(e) => {
                                        if (e.target.value) updateOption1FieldInline(rIdx, 'city', e.target.value);
                                      }}
                                      className="mt-1 w-full bg-white border border-red-400 text-red-900 font-bold text-[10px] rounded px-2 py-1 focus:outline-none focus:ring-2 focus:ring-red-500 cursor-pointer"
                                    >
                                      <option value="">
                                        {rec.city
                                          ? `Invalid: "${rec.city}" — Select City in ${integrity.areaValid ? rec.area : 'PEA Area'}`
                                          : `-- Select City in ${integrity.areaValid ? rec.area : 'PEA Area'} --`}
                                      </option>
                                      {validCitiesForArea.length > 0
                                        ? validCitiesForArea.map((cityName) => (
                                            <option key={cityName} value={cityName}>
                                              {cityName}
                                            </option>
                                          ))
                                        : PEA_AREAS.map((areaCode) => (
                                            <optgroup key={areaCode} label={`Area ${areaCode}`}>
                                              {(PEA_AREA_CITIES[areaCode] || []).map((cityName) => (
                                                <option key={`${areaCode}-${cityName}`} value={cityName}>
                                                  {cityName} ({areaCode})
                                                </option>
                                              ))}
                                            </optgroup>
                                          ))}
                                    </select>
                                  )}
                                </div>

                                {/* 13. Operate ID */}
                                <div><span className="text-gray-400 font-semibold block">13. Operate ID:</span> <span className="font-bold text-gray-800">{rec.operateId || 'N/A'}</span></div>
                                {/* 14. Serial No */}
                                <div><span className="text-gray-400 font-semibold block">14. Serial No:</span> <span className="font-mono text-gray-800">{rec.serialNumber || 'N/A'}</span></div>
                                {/* 15. Model */}
                                <div><span className="text-gray-400 font-semibold block">15. Model:</span> <span className="font-bold text-gray-800">{rec.model || 'N/A'}</span></div>
                                {/* 16. Country of Origin */}
                                <div>
                                  <span className="text-gray-400 font-semibold block">16. Country of Origin:</span>{' '}
                                  <span className="font-bold text-gray-800">
                                    {normalizeCountryToFullName(rec.country) || 'N/A'}
                                  </span>
                                  {normalizeCountryToIso2(rec.country) && (
                                    <span className="ml-1 text-[10px] font-mono text-teal-700">
                                      ({normalizeCountryToIso2(rec.country)})
                                    </span>
                                  )}
                                </div>

                                {/* 17. Production Month (Rule 6: 13 values N/A, 1..12) */}
                                <div className={!integrity.productionMonthValid ? 'border-2 border-red-500 bg-red-50/90 rounded-lg p-2 shadow-2xs' : ''}>
                                  <div className="flex items-start justify-between gap-1">
                                    <span className="text-gray-400 font-semibold block">17. Production Month:</span>
                                    {!integrity.productionMonthValid && (
                                      <span className="text-[9px] font-bold text-red-600 bg-white/95 border border-red-200 px-1.5 py-0.5 rounded text-right leading-tight">
                                        Incorrect data value. Please select the correct value
                                      </span>
                                    )}
                                  </div>
                                  {integrity.productionMonthValid ? (
                                    <span className="font-bold text-gray-800">{rec.productionMonth}</span>
                                  ) : (
                                    <select
                                      value=""
                                      onChange={(e) => {
                                        if (e.target.value) updateOption1FieldInline(rIdx, 'productionMonth', e.target.value);
                                      }}
                                      className="mt-1 w-full bg-white border border-red-400 text-red-900 font-bold text-[10px] rounded px-2 py-1 focus:outline-none focus:ring-2 focus:ring-red-500 cursor-pointer"
                                    >
                                      <option value="">
                                        {rec.productionMonth ? `Invalid: "${rec.productionMonth}" — Select Month` : '-- Select Production Month --'}
                                      </option>
                                      {VALID_CSV_PRODUCTION_MONTHS.map((m) => (
                                        <option key={m} value={m}>
                                          {m}
                                        </option>
                                      ))}
                                    </select>
                                  )}
                                </div>

                                {/* 18. Year of Registration (Rule 7: Gregorian calendar format; Buddhist auto-converted) */}
                                <div className={!integrity.yearOfRegistrationValid ? 'border-2 border-red-500 bg-red-50/90 rounded-lg p-2 shadow-2xs' : ''}>
                                  <div className="flex items-start justify-between gap-1">
                                    <span className="text-gray-400 font-semibold block">18. Year of Registration:</span>
                                    {!integrity.yearOfRegistrationValid && (
                                      <span className="text-[9px] font-bold text-red-600 bg-white/95 border border-red-200 px-1.5 py-0.5 rounded text-right leading-tight">
                                        Incorrect data value. Please select the correct value
                                      </span>
                                    )}
                                  </div>
                                  {integrity.yearOfRegistrationValid ? (
                                    <span className="font-bold text-gray-800">{rec.yearOfRegistration}</span>
                                  ) : (
                                    <select
                                      value=""
                                      onChange={(e) => {
                                        if (e.target.value) updateOption1FieldInline(rIdx, 'yearOfRegistration', e.target.value);
                                      }}
                                      className="mt-1 w-full bg-white border border-red-400 text-red-900 font-bold text-[10px] rounded px-2 py-1 focus:outline-none focus:ring-2 focus:ring-red-500 cursor-pointer"
                                    >
                                      <option value="">
                                        {rec.yearOfRegistration ? `Invalid: "${rec.yearOfRegistration}" — Select Gregorian Year` : '-- Select Gregorian Year --'}
                                      </option>
                                      {VALID_CSV_GREGORIAN_YEARS.map((yr) => (
                                        <option key={yr} value={yr}>
                                          {yr}
                                        </option>
                                      ))}
                                    </select>
                                  )}
                                </div>

                                {/* 19. Substation ID */}
                                <div><span className="text-gray-400 font-semibold block">19. Substation ID:</span> <span className="font-bold text-gray-800">{rec.substationId || 'N/A'}</span></div>
                                {/* 20. Feeder */}
                                <div><span className="text-gray-400 font-semibold block">20. Feeder:</span> <span className="font-bold text-gray-800">{rec.feeder || 'N/A'}</span></div>
                                {/* 21. Landmark Location */}
                                <div><span className="text-gray-400 font-semibold block">21. Landmark Location:</span> <span className="font-bold text-gray-800">{rec.landmark || 'N/A'}</span></div>

                                {/* 22. Installation Date (Rule 8: High-priority DD/MM/YYYY format; text-style e.g. 19082024 auto-converted) */}
                                <div className={!integrity.installationDateValid ? 'border-2 border-red-500 bg-red-50/90 rounded-lg p-2 shadow-2xs' : ''}>
                                  <div className="flex items-start justify-between gap-1">
                                    <span className="text-gray-400 font-semibold block">22. Installation Date:</span>
                                    {!integrity.installationDateValid && (
                                      <span className="text-[9px] font-bold text-red-600 bg-white/95 border border-red-200 px-1.5 py-0.5 rounded text-right leading-tight">
                                        Incorrect data value. Please select the correct value
                                      </span>
                                    )}
                                  </div>
                                  {integrity.installationDateValid ? (
                                    <span className="font-bold text-gray-800">{rec.installationDate}</span>
                                  ) : (
                                    <div className="mt-1 flex items-center gap-1">
                                      <input
                                        type="date"
                                        onChange={(e) => {
                                          if (e.target.value) {
                                            const [y, m, d] = e.target.value.split('-').map(Number);
                                            if (y && m && d) {
                                              updateOption1FieldInline(rIdx, 'installationDate', `${d}/${m}/${y}`);
                                            }
                                          }
                                        }}
                                        className="w-full bg-white border border-red-400 text-red-900 font-bold text-[10px] rounded px-1.5 py-1 focus:outline-none focus:ring-2 focus:ring-red-500 cursor-pointer"
                                      />
                                      <input
                                        type="text"
                                        defaultValue={rec.installationDate || ''}
                                        placeholder="DD/MM/YYYY"
                                        onBlur={(e) => {
                                          if (e.target.value.trim()) {
                                            updateOption1FieldInline(rIdx, 'installationDate', e.target.value.trim());
                                          }
                                        }}
                                        onKeyDown={(e) => {
                                          if (e.key === 'Enter') {
                                            const val = (e.target as HTMLInputElement).value.trim();
                                            if (val) updateOption1FieldInline(rIdx, 'installationDate', val);
                                          }
                                        }}
                                        className="w-24 bg-white border border-red-400 text-red-900 font-bold text-[10px] rounded px-1.5 py-1 focus:outline-none focus:ring-2 focus:ring-red-500"
                                      />
                                    </div>
                                  )}
                                </div>

                                {/* 23. WBS */}
                                <div><span className="text-gray-400 font-semibold block">23. WBS:</span> <span className="font-bold text-gray-800">{rec.wbs || 'N/A'}</span></div>
                                {/* 24. Work Order */}
                                <div><span className="text-gray-400 font-semibold block">24. Work Order:</span> <span className="font-bold text-gray-800">{rec.workOrder || 'N/A'}</span></div>
                                {/* 25. Business Type */}
                                <div><span className="text-gray-400 font-semibold block">25. Business Type:</span> <span className="font-bold text-gray-800">{rec.businessType || 'N/A'}</span></div>
                                {/* 26. Cost Center */}
                                <div><span className="text-gray-400 font-semibold block">26. Cost Center:</span> <span className="font-bold text-gray-800">{rec.costCenter || 'N/A'}</span></div>
                                {/* 27. GISTAG */}
                                <div><span className="text-gray-400 font-semibold block">27. GISTAG:</span> <span className="font-bold text-gray-800">{rec.gistag || 'N/A'}</span></div>
                                {/* 28. Class */}
                                <div><span className="text-gray-400 font-semibold block">28. Class:</span> <span className="font-bold text-gray-800">{rec.class || 'N/A'}</span></div>
                                {/* 29. Contract Number */}
                                <div><span className="text-gray-400 font-semibold block">29. Contract Number:</span> <span className="font-bold text-gray-800">{rec.contractNumber || 'N/A'}</span></div>
                                {/* 30. Asset Value (Col AD) */}
                                <div><span className="text-gray-400 font-semibold block">30. Asset Value (Col AD):</span> <span className="font-bold text-emerald-700 font-mono">{rec.assetValue || '[Blank]'}</span></div>
                                {/* 31. QR Document (Col AF) */}
                                <div className="col-span-1 sm:col-span-2"><span className="text-gray-400 font-semibold block">31. QR Document (Col AF):</span> <span className="font-bold text-blue-700 truncate block">{rec.qrDocument || '[Blank]'}</span></div>
                                {/* 32. Phase (Col AI) */}
                                <div><span className="text-gray-400 font-semibold block">32. Phase (Col AI):</span> <span className="font-bold font-mono text-purple-800">{rec.phase || '[Blank]'}</span></div>
                              </div>

                              {/* ZMME020 SerData & SAP Brand/Model Verification Strip */}
                              {showZmmeRow && (() => {
                                const wDates = resolveZmme020WarrantyDates(rec.installationDate, rec.warrantyStartDate, rec.warrantyEndDate);
                                return (
                                  <div className={`rounded-xl border p-2.5 space-y-2 ${zmmeVal?.hasErrors ? 'bg-red-50/60 border-red-300' : 'bg-teal-50/50 border-teal-200'}`}>
                                    <div className="flex items-center justify-between gap-2 flex-wrap">
                                      <span className="text-[10px] font-black uppercase tracking-wider text-teal-900">
                                        ZMME020 SerData & SAP Library (Cols AJ–AR)
                                      </span>
                                      {zmmeVal?.hasErrors ? (
                                        <button
                                          type="button"
                                          onClick={() => setEditingOption1Item({ index: rIdx, data: { ...rec } })}
                                          className="text-[9px] font-bold bg-red-600 hover:bg-red-700 text-white px-2 py-0.5 rounded cursor-pointer"
                                        >
                                          Fix SAP Brand / SerData
                                        </button>
                                      ) : (
                                        <span className="text-[9px] font-bold text-emerald-800 bg-emerald-100 border border-emerald-200 px-2 py-0.5 rounded flex items-center gap-1">
                                          <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                                          SAP Brand & SerData Valid
                                        </span>
                                      )}
                                    </div>
                                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[10px]">
                                      <div className={zmmeVal?.materialCodeError ? 'border border-red-400 bg-white rounded p-1' : ''}>
                                        <span className="text-teal-700/80 font-semibold block">Material Code (AK):</span>
                                        <span className="font-bold font-mono text-gray-900">{rec.materialCode || '[Missing *]'}</span>
                                      </div>
                                      <div>
                                        <span className="text-teal-700/80 font-semibold block">Batch (AL):</span>
                                        <span className="font-bold font-mono text-gray-800">{rec.batch || '[Blank]'}</span>
                                      </div>
                                      <div>
                                        <span className="text-teal-700/80 font-semibold block">PO / Item (AM–AN):</span>
                                        <span className="font-bold font-mono text-gray-800">
                                          {rec.poNumber ? `${rec.poNumber}${rec.poItem ? ` / ${rec.poItem}` : ''}` : '[Blank]'}
                                        </span>
                                      </div>
                                      <div>
                                        <span className="text-teal-700/80 font-semibold block">Maint. Area (AO):</span>
                                        <span className="font-bold font-mono text-gray-800">{rec.maintenanceArea || rec.area || '[Blank]'}</span>
                                      </div>
                                      <div className={zmmeVal?.brandError || zmmeVal?.modelError ? 'border border-red-400 bg-white rounded p-1 col-span-2' : 'col-span-2'}>
                                        <span className="text-teal-700/80 font-semibold block">SAP Brand / Model:</span>
                                        <span className="font-bold font-mono text-gray-900">
                                          {rec.manufacturer || '[Blank]'} / {rec.model || '[Blank]'}
                                        </span>
                                      </div>
                                      <div>
                                        <span className="text-teal-700/80 font-semibold block">Warranty Start–End (AQ–AR):</span>
                                        <span className="font-bold font-mono tabular-nums text-gray-900">
                                          {wDates.warrantyStartDate || 'N/A'} → {wDates.warrantyEndDate || 'N/A'}
                                        </span>
                                      </div>
                                      <div>
                                        <span className="text-teal-700/80 font-semibold block">Warranty Flag (AP):</span>
                                        <span className="font-bold font-mono text-gray-800">{rec.warrantyUpdateIndicator || '[Blank]'}</span>
                                      </div>
                                    </div>
                                    {zmmeVal?.hasErrors && (
                                      <div className="text-[10px] text-red-700 font-semibold space-y-0.5 border-t border-red-200 pt-1.5">
                                        {zmmeVal.materialCodeError && <div>• {zmmeVal.materialCodeError}</div>}
                                        {zmmeVal.brandError && <div>• {zmmeVal.brandError}</div>}
                                        {zmmeVal.modelError && <div>• {zmmeVal.modelError}</div>}
                                      </div>
                                    )}
                                  </div>
                                );
                              })()}
                            </div>
                          );
                        })}
                      </div>

                      <button
                        onClick={() => {
                          if (totalOption1Errors > 0) {
                            alert(
                              `Data Integrity Check Warning:\n\nThere are ${totalOption1Errors} incorrect data value(s) across ${rowsWithOption1Errors} row(s) highlighted in red.\n\nPlease select or input the correct value in every red-highlighted box before registering new assets.`
                            );
                            return;
                          }
                          setShowCsvModal(true);
                        }}
                        disabled={isProcessingOption1}
                        className="w-full bg-purple-900 hover:bg-purple-800 text-white py-3 rounded-xl text-xs font-bold uppercase tracking-wider transition-colors disabled:bg-purple-300 flex items-center justify-center gap-2 cursor-pointer shadow-sm"
                      >
                        {isProcessingOption1 ? (
                          <>
                            <RefreshCw className="w-4 h-4 animate-spin" />
                            Registering New Assets...
                          </>
                        ) : (
                          <>
                            <CheckCircle className="w-4 h-4 text-yellow-400" />
                            Register New Assets ({option1ReviewList.length} Records)
                          </>
                        )}
                      </button>

                      <button
                        onClick={handleCancelCsvUpload}
                        type="button"
                        className="w-full bg-white hover:bg-red-50 text-red-600 border border-red-200 hover:border-red-300 py-2.5 rounded-xl text-xs font-bold uppercase tracking-wider transition-all flex items-center justify-center gap-2 cursor-pointer shadow-2xs mt-2"
                      >
                        <XCircle className="w-4 h-4 text-red-500" />
                        Cancel Upload & Clear
                      </button>
                    </>
                  ) : null}
                </div>
              );
            })()}

            {/* Option 2 Review Panel */}
            {selectedCsvOption === 2 && (() => {
              const option2IsZmmeOrigin = Boolean(detectedCsvOrigin && detectedCsvOrigin.origin !== 'ZPMC001');
              const option2IntegrityList = option2ReviewList.map(rec => evaluateCsvRecordIntegrity(rec));
              const option2ZmmeList = option2ReviewList.map(rec =>
                option2IsZmmeOrigin || isZmme020Method(rec.registrationMethod)
                  ? evaluateZmme020RowValidation({ ...rec, registrationMethod: REG_METHOD_ZMME020 })
                  : { hasErrors: false, errorCount: 0, materialCodeError: undefined, brandError: undefined, modelError: undefined }
              );
              const totalOption2Errors = option2IntegrityList.reduce(
                (sum, item, idx) => sum + item.errorCount + (option2ZmmeList[idx]?.errorCount || 0),
                0
              );
              const rowsWithOption2Errors = option2IntegrityList.filter(
                (item, idx) => item.hasErrors || Boolean(option2ZmmeList[idx]?.hasErrors)
              ).length;

              const updateOption2FieldInline = (rIdx: number, fieldKey: string, rawNewVal: string) => {
                setOption2ReviewList(prev => {
                  const updated = [...prev];
                  const target = { ...updated[rIdx] };

                  if (fieldKey === 'gps') {
                    const gpsRes = validateAndTransformCsvGps(rawNewVal);
                    target.gps = gpsRes.isValid ? gpsRes.value : rawNewVal;
                    target.rawGps = rawNewVal;
                  } else if (fieldKey === 'yearOfRegistration') {
                    const yrRes = validateAndTransformCsvRegistrationYear(rawNewVal);
                    target.yearOfRegistration = yrRes.isValid ? yrRes.value : rawNewVal;
                  } else if (fieldKey === 'installationDate') {
                    const dtRes = validateAndTransformCsvInstallationDate(rawNewVal);
                    target.installationDate = dtRes.isValid ? dtRes.value : rawNewVal;
                  } else {
                    target[fieldKey] = rawNewVal;
                  }

                  if (!target.inputEquipmentId) {
                    const areaOk = validateCsvPeaArea(target.area).isValid;
                    const voltOk = validateCsvVoltageLevel(target.voltageLevel).isValid;
                    const locOk = validateCsvLocationType(target.locationType).isValid;
                    const cityOk = validateCsvCityForArea(target.city, target.area).isValid;
                    const yearOk = validateAndTransformCsvRegistrationYear(target.yearOfRegistration).isValid;

                    const safeArea = areaOk ? target.area : 'N1';
                    const safeVolt = voltOk ? target.voltageLevel : '22';
                    const safeLoc = locOk ? target.locationType : 'Distribution Line';
                    const safeCity = cityOk ? target.city : (PEA_AREA_CITIES[safeArea]?.[0] || 'Chiang Mai');
                    const safeYear = yearOk ? target.yearOfRegistration : String(new Date().getFullYear());

                    const condParams = {
                      area: safeArea,
                      voltage: safeVolt,
                      year: safeYear,
                      locationType: safeLoc,
                      equipmentType: target.equipmentType,
                      city: safeCity
                    };
                    const runningNum = getLatestEquipmentRunningNumber(assets, condParams) + 1;
                    target.equipmentId = generateEquipmentId({
                      ...condParams,
                      cityIndex: runningNum,
                      peaNumber: target.peaNumber
                    });
                  }

                  updated[rIdx] = target;
                  return updated;
                });

                // Also sync back to csvParsedRows
                setCsvParsedRows(prevRows => {
                  if (!prevRows || prevRows.length <= rIdx + 1) return prevRows;
                  const nextRows = [...prevRows];
                  const rowCopy = [...(nextRows[rIdx + 1] || [])];
                  while (rowCopy.length <= 29) rowCopy.push('');
                  if (fieldKey === 'voltageLevel') rowCopy[0] = rawNewVal;
                  if (fieldKey === 'area') rowCopy[1] = rawNewVal;
                  if (fieldKey === 'city') rowCopy[2] = rawNewVal;
                  if (fieldKey === 'gps') {
                    const gpsRes = validateAndTransformCsvGps(rawNewVal);
                    rowCopy[3] = gpsRes.isValid ? gpsRes.value : rawNewVal;
                  }
                  if (fieldKey === 'locationType') rowCopy[4] = rawNewVal;
                  if (fieldKey === 'productionMonth') rowCopy[15] = rawNewVal;
                  if (fieldKey === 'yearOfRegistration') {
                    const yrRes = validateAndTransformCsvRegistrationYear(rawNewVal);
                    rowCopy[16] = yrRes.isValid ? yrRes.value : rawNewVal;
                  }
                  if (fieldKey === 'installationDate') {
                    const dtRes = validateAndTransformCsvInstallationDate(rawNewVal);
                    rowCopy[21] = dtRes.isValid ? dtRes.value : rawNewVal;
                  }
                  nextRows[rIdx + 1] = rowCopy;
                  return nextRows;
                });
              };

              return (
                <div className="mt-6 pt-6 border-t border-gray-100 space-y-4">
                  <div className="flex flex-wrap justify-between items-center gap-2">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <h4 className="text-xs font-black text-gray-900 uppercase">Option 2: ADS & AA Update Review Panel ({option2ReviewList.length} Records)</h4>
                        {detectedCsvOrigin && (
                          <span
                            className={`text-[9px] font-black font-mono px-2 py-0.5 rounded border ${
                              option2IsZmmeOrigin
                                ? 'bg-teal-50 text-teal-900 border-teal-300'
                                : 'bg-purple-50 text-purple-900 border-purple-200'
                            }`}
                          >
                            Origin: {detectedCsvOrigin.label}
                          </span>
                        )}
                      </div>
                      <p className="text-[10px] text-gray-400">
                        {option2IsZmmeOrigin
                          ? 'Detected ZMME020 template: updates legacy columns (A–AI) and SerData columns (AJ–AR) to their exact database positions.'
                          : 'Detected Legacy ZPMC001 template: updates legacy columns (A–AI) while preserving existing SerData values.'}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {!isLoadingOption2Review && totalOption2Errors > 0 && (
                        <span className="text-[10px] bg-red-100 text-red-700 border border-red-300 font-black px-2.5 py-1 rounded-lg flex items-center gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5 text-red-600" />
                          {totalOption2Errors} Integrity {totalOption2Errors === 1 ? 'Error' : 'Errors'} ({rowsWithOption2Errors} {rowsWithOption2Errors === 1 ? 'Row' : 'Rows'})
                        </span>
                      )}
                      {!isLoadingOption2Review && option2ReviewList.length > 0 && totalOption2Errors === 0 && (
                        <span className="text-[10px] bg-emerald-100 text-emerald-800 border border-emerald-200 font-bold px-2.5 py-1 rounded-lg flex items-center gap-1">
                          <CheckCircle className="w-3 h-3 text-emerald-600" />
                          Data Integrity Verified
                        </span>
                      )}
                      <span className="text-[10px] bg-purple-100 text-purple-900 font-bold px-2.5 py-1 rounded-lg flex items-center gap-1.5">
                        {isLoadingOption2Review ? (
                          <>
                            <Loader2 className="w-3 h-3 animate-spin text-purple-800" />
                            Validating Records...
                          </>
                        ) : (
                          `${option2ReviewList.length} assets ready for update`
                        )}
                      </span>
                    </div>
                  </div>

                  {isLoadingOption2Review ? (
                    <div className="border border-purple-200 rounded-2xl p-10 bg-purple-50/40 flex flex-col items-center justify-center text-center space-y-3">
                      <Loader2 className="w-9 h-9 text-purple-800 animate-spin" />
                      <div>
                        <h5 className="text-xs font-black text-purple-950 uppercase tracking-wider">Validating File Integrity & PEA Records</h5>
                        <p className="text-[10px] text-purple-800/80 mt-1">Running background data integrity check and cross-checking Column J PEA IDs against sector databases...</p>
                      </div>
                    </div>
                  ) : option2ReviewList.length > 0 ? (
                    <>
                      <div className="max-h-[440px] overflow-y-auto space-y-3 border border-purple-100 rounded-2xl p-3 bg-purple-50/20">
                        {option2ReviewList.map((rec, rIdx) => {
                          const integrity = option2IntegrityList[rIdx];
                          const zmmeVal = option2ZmmeList[rIdx];
                          const rowHasErrors = integrity.hasErrors || Boolean(zmmeVal?.hasErrors);
                          const rowErrorCount = integrity.errorCount + (zmmeVal?.errorCount || 0);
                          const showZmmeRow = option2IsZmmeOrigin || isZmme020Method(rec.registrationMethod);
                          const validCitiesForArea = PEA_AREA_CITIES[rec.area] || [];

                          return (
                            <div
                              key={rIdx}
                              className={`bg-white border p-3.5 rounded-2xl text-[10px] space-y-2.5 shadow-2xs transition-all ${
                                rowHasErrors ? 'border-red-300 ring-1 ring-red-200' : 'border-gray-100'
                              }`}
                            >
                              {/* Top Bar */}
                              <div className="flex justify-between items-center border-b border-gray-100 pb-2">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="font-mono text-purple-900 bg-purple-50 px-2 py-0.5 rounded font-black">Row #{rec.rowNum}</span>
                                  <span className="font-black text-gray-900 text-xs">{rec.equipmentType || 'N/A'}</span>
                                  <span className="bg-purple-100 text-purple-800 px-2 py-0.5 rounded font-bold">{rec.voltageLevel || 'N/A'} kV</span>
                                  <span
                                    className={`px-2 py-0.5 rounded font-mono font-bold text-[9px] ${
                                      showZmmeRow ? 'bg-teal-100 text-teal-900' : 'bg-gray-100 text-gray-700'
                                    }`}
                                  >
                                    {showZmmeRow ? REG_METHOD_ZMME020 : REG_METHOD_ZPMC001}
                                  </span>
                                  {rowHasErrors && (
                                    <span className="bg-red-50 text-red-600 border border-red-200 px-2 py-0.5 rounded font-bold text-[9px] flex items-center gap-1">
                                      <AlertTriangle className="w-3 h-3 text-red-500" />
                                      {rowErrorCount} field{rowErrorCount > 1 ? 's' : ''} require correction
                                    </span>
                                  )}
                                </div>
                                <button
                                  onClick={() => setEditingOption2Item({ index: rIdx, data: { ...rec } })}
                                  className="bg-purple-900 hover:bg-purple-800 text-white px-3 py-1 rounded-lg text-[10px] font-bold transition-all flex items-center gap-1 cursor-pointer shadow-2xs"
                                >
                                  <Edit className="w-3 h-3 text-yellow-400" /> Check & Edit
                                </button>
                              </div>

                              {/* 31 Data Details Grid */}
                              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2 bg-gray-50/70 p-2.5 rounded-xl border border-gray-100 text-[10px]">
                                {/* 1. PEA Area (Rule 1: 12 PEA Areas only) */}
                                <div className={!integrity.areaValid ? 'border-2 border-red-500 bg-red-50/90 rounded-lg p-2 shadow-2xs' : ''}>
                                  <div className="flex items-start justify-between gap-1">
                                    <span className="text-gray-400 font-semibold block">1. PEA Area:</span>
                                    {!integrity.areaValid && (
                                      <span className="text-[9px] font-bold text-red-600 bg-white/95 border border-red-200 px-1.5 py-0.5 rounded text-right leading-tight">
                                        Incorrect data value. Please select the correct value
                                      </span>
                                    )}
                                  </div>
                                  {integrity.areaValid ? (
                                    <span className="font-bold text-gray-800">{rec.area}</span>
                                  ) : (
                                    <select
                                      value=""
                                      onChange={(e) => {
                                        if (e.target.value) updateOption2FieldInline(rIdx, 'area', e.target.value);
                                      }}
                                      className="mt-1 w-full bg-white border border-red-400 text-red-900 font-bold text-[10px] rounded px-2 py-1 focus:outline-none focus:ring-2 focus:ring-red-500 cursor-pointer"
                                    >
                                      <option value="">
                                        {rec.area ? `Invalid: "${rec.area}" — Select 12 PEA Area` : '-- Select 12 PEA Area --'}
                                      </option>
                                      {PEA_AREAS.map((areaCode) => (
                                        <option key={areaCode} value={areaCode}>
                                          {areaCode} ({PEA_AREA_NAMES[areaCode] || areaCode})
                                        </option>
                                      ))}
                                    </select>
                                  )}
                                </div>

                                {/* 2. Voltage Level (Rule 2: 4 Voltage Levels only) */}
                                <div className={!integrity.voltageLevelValid ? 'border-2 border-red-500 bg-red-50/90 rounded-lg p-2 shadow-2xs' : ''}>
                                  <div className="flex items-start justify-between gap-1">
                                    <span className="text-gray-400 font-semibold block">2. Voltage Level:</span>
                                    {!integrity.voltageLevelValid && (
                                      <span className="text-[9px] font-bold text-red-600 bg-white/95 border border-red-200 px-1.5 py-0.5 rounded text-right leading-tight">
                                        Incorrect data value. Please select the correct value
                                      </span>
                                    )}
                                  </div>
                                  {integrity.voltageLevelValid ? (
                                    <span className="font-bold text-gray-800">{rec.voltageLevel} kV</span>
                                  ) : (
                                    <select
                                      value=""
                                      onChange={(e) => {
                                        if (e.target.value) updateOption2FieldInline(rIdx, 'voltageLevel', e.target.value);
                                      }}
                                      className="mt-1 w-full bg-white border border-red-400 text-red-900 font-bold text-[10px] rounded px-2 py-1 focus:outline-none focus:ring-2 focus:ring-red-500 cursor-pointer"
                                    >
                                      <option value="">
                                        {rec.voltageLevel ? `Invalid: "${rec.voltageLevel}" — Select Voltage Level` : '-- Select Voltage Level --'}
                                      </option>
                                      {VOLTAGE_LEVELS.map((v) => (
                                        <option key={v} value={v}>
                                          {v} kV
                                        </option>
                                      ))}
                                    </select>
                                  )}
                                </div>

                                {/* 3. Equipment Type */}
                                <div><span className="text-gray-400 font-semibold block">3. Equipment Type:</span> <span className="font-bold text-gray-800">{rec.equipmentType || 'N/A'}</span></div>
                                {/* 4. Size */}
                                <div><span className="text-gray-400 font-semibold block">4. Size:</span> <span className="font-bold text-gray-800">{rec.size || '[Blank]'}</span></div>
                                {/* 5. PEA Number (Col J) */}
                                <div><span className="text-gray-400 font-semibold block">5. PEA Number (Col J):</span> <span className="font-bold text-purple-900 font-mono bg-purple-100 px-1.5 py-0.5 rounded">{rec.peaNumber}</span></div>
                                {/* 6. Equip No (ADS) */}
                                <div><span className="text-gray-400 font-semibold block">6. Equip No (ADS):</span> <span className="font-bold text-amber-700 font-mono bg-amber-50 px-1.5 py-0.5 rounded">{rec.adsNumber || '[Blank]'}</span></div>
                                {/* 7. Account Asset (AA) */}
                                <div><span className="text-gray-400 font-semibold block">7. Account Asset (AA):</span> <span className="font-bold text-amber-700 font-mono bg-amber-50 px-1.5 py-0.5 rounded">{rec.assetNumber || '[Blank]'}</span></div>
                                {/* 8. Manufacturer */}
                                <div><span className="text-gray-400 font-semibold block">8. Manufacturer:</span> <span className="font-bold text-gray-800">{rec.manufacturer || 'N/A'}</span></div>
                                {/* 9. Substation Name */}
                                <div><span className="text-gray-400 font-semibold block">9. Substation Name:</span> <span className="font-bold text-gray-800">{rec.substationName || 'N/A'}</span></div>

                                {/* 10. Location Type (Rule 3: 3 values only) */}
                                <div className={!integrity.locationTypeValid ? 'border-2 border-red-500 bg-red-50/90 rounded-lg p-2 shadow-2xs' : ''}>
                                  <div className="flex items-start justify-between gap-1">
                                    <span className="text-gray-400 font-semibold block">10. Location Type:</span>
                                    {!integrity.locationTypeValid && (
                                      <span className="text-[9px] font-bold text-red-600 bg-white/95 border border-red-200 px-1.5 py-0.5 rounded text-right leading-tight">
                                        Incorrect data value. Please select the correct value
                                      </span>
                                    )}
                                  </div>
                                  {integrity.locationTypeValid ? (
                                    <span className="font-bold text-gray-800">{rec.locationType}</span>
                                  ) : (
                                    <select
                                      value=""
                                      onChange={(e) => {
                                        if (e.target.value) updateOption2FieldInline(rIdx, 'locationType', e.target.value);
                                      }}
                                      className="mt-1 w-full bg-white border border-red-400 text-red-900 font-bold text-[10px] rounded px-2 py-1 focus:outline-none focus:ring-2 focus:ring-red-500 cursor-pointer"
                                    >
                                      <option value="">
                                        {rec.locationType ? `Invalid: "${rec.locationType}" — Select Location Type` : '-- Select Location Type --'}
                                      </option>
                                      {VALID_CSV_LOCATION_TYPES.map((loc) => (
                                        <option key={loc} value={loc}>
                                          {loc}
                                        </option>
                                      ))}
                                    </select>
                                  )}
                                </div>

                                {/* 11. GPS (Rule 4: Auto-converted from DMS/DDM/UTM; if invalid, leave cell empty for manual input) */}
                                <div className={!integrity.gpsValid ? 'border-2 border-red-500 bg-red-50/90 rounded-lg p-2 shadow-2xs' : ''}>
                                  <div className="flex items-start justify-between gap-1">
                                    <span className="text-gray-400 font-semibold block">11. GPS:</span>
                                    {!integrity.gpsValid && (
                                      <span className="text-[9px] font-bold text-red-600 bg-white/95 border border-red-200 px-1.5 py-0.5 rounded text-right leading-tight">
                                        Incorrect data value. Please select the correct value
                                      </span>
                                    )}
                                  </div>
                                  {integrity.gpsValid ? (
                                    <span className="font-mono text-gray-700">{rec.gps}</span>
                                  ) : (
                                    <input
                                      type="text"
                                      value={rec.gps || ''}
                                      placeholder="Enter Lat, Lng (e.g. 13.7563, 100.5018)"
                                      onChange={(e) => updateOption2FieldInline(rIdx, 'gps', e.target.value)}
                                      className="mt-1 w-full bg-white border border-red-400 text-red-900 font-mono font-bold text-[10px] rounded px-2 py-1 focus:outline-none focus:ring-2 focus:ring-red-500"
                                    />
                                  )}
                                </div>

                                {/* 12. City (Rule 5: Dependent on 12 PEA Area) */}
                                <div className={!integrity.cityValid ? 'border-2 border-red-500 bg-red-50/90 rounded-lg p-2 shadow-2xs' : ''}>
                                  <div className="flex items-start justify-between gap-1">
                                    <span className="text-gray-400 font-semibold block">12. City:</span>
                                    {!integrity.cityValid && (
                                      <span className="text-[9px] font-bold text-red-600 bg-white/95 border border-red-200 px-1.5 py-0.5 rounded text-right leading-tight">
                                        Incorrect data value. Please select the correct value
                                      </span>
                                    )}
                                  </div>
                                  {integrity.cityValid ? (
                                    <span className="font-bold text-gray-800">{rec.city}</span>
                                  ) : (
                                    <select
                                      value=""
                                      onChange={(e) => {
                                        if (e.target.value) updateOption2FieldInline(rIdx, 'city', e.target.value);
                                      }}
                                      className="mt-1 w-full bg-white border border-red-400 text-red-900 font-bold text-[10px] rounded px-2 py-1 focus:outline-none focus:ring-2 focus:ring-red-500 cursor-pointer"
                                    >
                                      <option value="">
                                        {rec.city
                                          ? `Invalid: "${rec.city}" — Select City in ${integrity.areaValid ? rec.area : 'PEA Area'}`
                                          : `-- Select City in ${integrity.areaValid ? rec.area : 'PEA Area'} --`}
                                      </option>
                                      {validCitiesForArea.length > 0
                                        ? validCitiesForArea.map((cityName) => (
                                            <option key={cityName} value={cityName}>
                                              {cityName}
                                            </option>
                                          ))
                                        : PEA_AREAS.map((areaCode) => (
                                            <optgroup key={areaCode} label={`Area ${areaCode}`}>
                                              {(PEA_AREA_CITIES[areaCode] || []).map((cityName) => (
                                                <option key={`${areaCode}-${cityName}`} value={cityName}>
                                                  {cityName} ({areaCode})
                                                </option>
                                              ))}
                                            </optgroup>
                                          ))}
                                    </select>
                                  )}
                                </div>

                                {/* 13. Operate ID */}
                                <div><span className="text-gray-400 font-semibold block">13. Operate ID:</span> <span className="font-bold text-gray-800">{rec.operateId || 'N/A'}</span></div>
                                {/* 14. Serial No */}
                                <div><span className="text-gray-400 font-semibold block">14. Serial No:</span> <span className="font-mono text-gray-800">{rec.serialNumber || 'N/A'}</span></div>
                                {/* 15. Model */}
                                <div><span className="text-gray-400 font-semibold block">15. Model:</span> <span className="font-bold text-gray-800">{rec.model || 'N/A'}</span></div>
                                {/* 16. Country of Origin */}
                                <div>
                                  <span className="text-gray-400 font-semibold block">16. Country of Origin:</span>{' '}
                                  <span className="font-bold text-gray-800">
                                    {normalizeCountryToFullName(rec.country) || 'N/A'}
                                  </span>
                                  {normalizeCountryToIso2(rec.country) && (
                                    <span className="ml-1 text-[10px] font-mono text-teal-700">
                                      ({normalizeCountryToIso2(rec.country)})
                                    </span>
                                  )}
                                </div>

                                {/* 17. Production Month (Rule 6: 13 values N/A, 1..12) */}
                                <div className={!integrity.productionMonthValid ? 'border-2 border-red-500 bg-red-50/90 rounded-lg p-2 shadow-2xs' : ''}>
                                  <div className="flex items-start justify-between gap-1">
                                    <span className="text-gray-400 font-semibold block">17. Production Month:</span>
                                    {!integrity.productionMonthValid && (
                                      <span className="text-[9px] font-bold text-red-600 bg-white/95 border border-red-200 px-1.5 py-0.5 rounded text-right leading-tight">
                                        Incorrect data value. Please select the correct value
                                      </span>
                                    )}
                                  </div>
                                  {integrity.productionMonthValid ? (
                                    <span className="font-bold text-gray-800">{rec.productionMonth}</span>
                                  ) : (
                                    <select
                                      value=""
                                      onChange={(e) => {
                                        if (e.target.value) updateOption2FieldInline(rIdx, 'productionMonth', e.target.value);
                                      }}
                                      className="mt-1 w-full bg-white border border-red-400 text-red-900 font-bold text-[10px] rounded px-2 py-1 focus:outline-none focus:ring-2 focus:ring-red-500 cursor-pointer"
                                    >
                                      <option value="">
                                        {rec.productionMonth ? `Invalid: "${rec.productionMonth}" — Select Month` : '-- Select Production Month --'}
                                      </option>
                                      {VALID_CSV_PRODUCTION_MONTHS.map((m) => (
                                        <option key={m} value={m}>
                                          {m}
                                        </option>
                                      ))}
                                    </select>
                                  )}
                                </div>

                                {/* 18. Year of Registration (Rule 7: Gregorian calendar format; Buddhist auto-converted) */}
                                <div className={!integrity.yearOfRegistrationValid ? 'border-2 border-red-500 bg-red-50/90 rounded-lg p-2 shadow-2xs' : ''}>
                                  <div className="flex items-start justify-between gap-1">
                                    <span className="text-gray-400 font-semibold block">18. Year of Registration:</span>
                                    {!integrity.yearOfRegistrationValid && (
                                      <span className="text-[9px] font-bold text-red-600 bg-white/95 border border-red-200 px-1.5 py-0.5 rounded text-right leading-tight">
                                        Incorrect data value. Please select the correct value
                                      </span>
                                    )}
                                  </div>
                                  {integrity.yearOfRegistrationValid ? (
                                    <span className="font-bold text-gray-800">{rec.yearOfRegistration}</span>
                                  ) : (
                                    <select
                                      value=""
                                      onChange={(e) => {
                                        if (e.target.value) updateOption2FieldInline(rIdx, 'yearOfRegistration', e.target.value);
                                      }}
                                      className="mt-1 w-full bg-white border border-red-400 text-red-900 font-bold text-[10px] rounded px-2 py-1 focus:outline-none focus:ring-2 focus:ring-red-500 cursor-pointer"
                                    >
                                      <option value="">
                                        {rec.yearOfRegistration ? `Invalid: "${rec.yearOfRegistration}" — Select Gregorian Year` : '-- Select Gregorian Year --'}
                                      </option>
                                      {VALID_CSV_GREGORIAN_YEARS.map((yr) => (
                                        <option key={yr} value={yr}>
                                          {yr}
                                        </option>
                                      ))}
                                    </select>
                                  )}
                                </div>

                                {/* 19. Substation ID */}
                                <div><span className="text-gray-400 font-semibold block">19. Substation ID:</span> <span className="font-bold text-gray-800">{rec.substationId || 'N/A'}</span></div>
                                {/* 20. Feeder */}
                                <div><span className="text-gray-400 font-semibold block">20. Feeder:</span> <span className="font-bold text-gray-800">{rec.feeder || 'N/A'}</span></div>
                                {/* 21. Landmark Location */}
                                <div><span className="text-gray-400 font-semibold block">21. Landmark Location:</span> <span className="font-bold text-gray-800">{rec.landmark || 'N/A'}</span></div>

                                {/* 22. Installation Date (Rule 8: High-priority DD/MM/YYYY format; text-style e.g. 19082024 auto-converted) */}
                                <div className={!integrity.installationDateValid ? 'border-2 border-red-500 bg-red-50/90 rounded-lg p-2 shadow-2xs' : ''}>
                                  <div className="flex items-start justify-between gap-1">
                                    <span className="text-gray-400 font-semibold block">22. Installation Date:</span>
                                    {!integrity.installationDateValid && (
                                      <span className="text-[9px] font-bold text-red-600 bg-white/95 border border-red-200 px-1.5 py-0.5 rounded text-right leading-tight">
                                        Incorrect data value. Please select the correct value
                                      </span>
                                    )}
                                  </div>
                                  {integrity.installationDateValid ? (
                                    <span className="font-bold text-gray-800">{rec.installationDate}</span>
                                  ) : (
                                    <div className="mt-1 flex items-center gap-1">
                                      <input
                                        type="date"
                                        onChange={(e) => {
                                          if (e.target.value) {
                                            const [y, m, d] = e.target.value.split('-').map(Number);
                                            if (y && m && d) {
                                              updateOption2FieldInline(rIdx, 'installationDate', `${d}/${m}/${y}`);
                                            }
                                          }
                                        }}
                                        className="w-full bg-white border border-red-400 text-red-900 font-bold text-[10px] rounded px-1.5 py-1 focus:outline-none focus:ring-2 focus:ring-red-500 cursor-pointer"
                                      />
                                      <input
                                        type="text"
                                        defaultValue={rec.installationDate || ''}
                                        placeholder="DD/MM/YYYY"
                                        onBlur={(e) => {
                                          if (e.target.value.trim()) {
                                            updateOption2FieldInline(rIdx, 'installationDate', e.target.value.trim());
                                          }
                                        }}
                                        onKeyDown={(e) => {
                                          if (e.key === 'Enter') {
                                            const val = (e.target as HTMLInputElement).value.trim();
                                            if (val) updateOption2FieldInline(rIdx, 'installationDate', val);
                                          }
                                        }}
                                        className="w-24 bg-white border border-red-400 text-red-900 font-bold text-[10px] rounded px-1.5 py-1 focus:outline-none focus:ring-2 focus:ring-red-500"
                                      />
                                    </div>
                                  )}
                                </div>

                                {/* 23. WBS */}
                                <div><span className="text-gray-400 font-semibold block">23. WBS:</span> <span className="font-bold text-gray-800">{rec.wbs || 'N/A'}</span></div>
                                {/* 24. Work Order */}
                                <div><span className="text-gray-400 font-semibold block">24. Work Order:</span> <span className="font-bold text-gray-800">{rec.workOrder || 'N/A'}</span></div>
                                {/* 25. Business Type */}
                                <div><span className="text-gray-400 font-semibold block">25. Business Type:</span> <span className="font-bold text-gray-800">{rec.businessType || 'N/A'}</span></div>
                                {/* 26. Cost Center */}
                                <div><span className="text-gray-400 font-semibold block">26. Cost Center:</span> <span className="font-bold text-gray-800">{rec.costCenter || 'N/A'}</span></div>
                                {/* 27. GISTAG */}
                                <div><span className="text-gray-400 font-semibold block">27. GISTAG:</span> <span className="font-bold text-gray-800">{rec.gistag || 'N/A'}</span></div>
                                {/* 28. Class */}
                                <div><span className="text-gray-400 font-semibold block">28. Class:</span> <span className="font-bold text-gray-800">{rec.class || 'N/A'}</span></div>
                                {/* 29. Contract Number */}
                                <div><span className="text-gray-400 font-semibold block">29. Contract Number:</span> <span className="font-bold text-gray-800">{rec.contractNumber || 'N/A'}</span></div>
                                {/* 30. Asset Value (Col AD) */}
                                <div><span className="text-gray-400 font-semibold block">30. Asset Value (Col AD):</span> <span className="font-bold text-emerald-700 font-mono">{rec.assetValue || '[Blank]'}</span></div>
                                {/* 31. QR Document (Col AF) */}
                                <div className="col-span-1 sm:col-span-2"><span className="text-gray-400 font-semibold block">31. QR Document (Col AF):</span> <span className="font-bold text-blue-700 truncate block">{rec.qrDocument || '[Blank]'}</span></div>
                                {/* 32. Phase (Col AI) */}
                                <div><span className="text-gray-400 font-semibold block">32. Phase (Col AI):</span> <span className="font-bold font-mono text-purple-800">{rec.phase || '[Blank]'}</span></div>
                              </div>

                              {/* ZMME020 SerData Strip for ZMME020-Origin Option 2 Updates */}
                              {showZmmeRow && (() => {
                                const wDates = resolveZmme020WarrantyDates(rec.installationDate, rec.warrantyStartDate, rec.warrantyEndDate);
                                return (
                                  <div className={`rounded-xl border p-2.5 space-y-2 ${zmmeVal?.hasErrors ? 'bg-red-50/60 border-red-300' : 'bg-teal-50/50 border-teal-200'}`}>
                                    <div className="flex items-center justify-between gap-2 flex-wrap">
                                      <span className="text-[10px] font-black uppercase tracking-wider text-teal-900">
                                        ZMME020 SerData Update (Cols AJ–AR)
                                      </span>
                                      {zmmeVal?.hasErrors ? (
                                        <button
                                          type="button"
                                          onClick={() => setEditingOption2Item({ index: rIdx, data: { ...rec } })}
                                          className="text-[9px] font-bold bg-red-600 hover:bg-red-700 text-white px-2 py-0.5 rounded cursor-pointer"
                                        >
                                          Fix SAP Brand / SerData
                                        </button>
                                      ) : (
                                        <span className="text-[9px] font-bold text-emerald-800 bg-emerald-100 border border-emerald-200 px-2 py-0.5 rounded flex items-center gap-1">
                                          <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                                          SAP Brand & SerData Valid
                                        </span>
                                      )}
                                    </div>
                                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[10px]">
                                      <div>
                                        <span className="text-teal-700/80 font-semibold block">Material Code (AK):</span>
                                        <span className="font-bold font-mono text-gray-900">{rec.materialCode || '[Missing *]'}</span>
                                      </div>
                                      <div>
                                        <span className="text-teal-700/80 font-semibold block">Batch (AL):</span>
                                        <span className="font-bold font-mono text-gray-800">{rec.batch || '[Blank]'}</span>
                                      </div>
                                      <div>
                                        <span className="text-teal-700/80 font-semibold block">PO / Item (AM–AN):</span>
                                        <span className="font-bold font-mono text-gray-800">
                                          {rec.poNumber ? `${rec.poNumber}${rec.poItem ? ` / ${rec.poItem}` : ''}` : '[Blank]'}
                                        </span>
                                      </div>
                                      <div>
                                        <span className="text-teal-700/80 font-semibold block">Maint. Area (AO):</span>
                                        <span className="font-bold font-mono text-gray-800">{rec.maintenanceArea || rec.area || '[Blank]'}</span>
                                      </div>
                                      <div className="col-span-2">
                                        <span className="text-teal-700/80 font-semibold block">SAP Brand / Model:</span>
                                        <span className="font-bold font-mono text-gray-900">{rec.manufacturer || '[Blank]'} / {rec.model || '[Blank]'}</span>
                                      </div>
                                      <div>
                                        <span className="text-teal-700/80 font-semibold block">Warranty (AQ–AR):</span>
                                        <span className="font-bold font-mono tabular-nums text-gray-900">{wDates.warrantyStartDate || 'N/A'} → {wDates.warrantyEndDate || 'N/A'}</span>
                                      </div>
                                      <div>
                                        <span className="text-teal-700/80 font-semibold block">Warranty Flag (AP):</span>
                                        <span className="font-bold font-mono text-gray-800">{rec.warrantyUpdateIndicator || '[Blank]'}</span>
                                      </div>
                                    </div>
                                    {zmmeVal?.hasErrors && (
                                      <div className="text-[10px] text-red-700 font-semibold space-y-0.5 border-t border-red-200 pt-1.5">
                                        {zmmeVal.materialCodeError && <div>• {zmmeVal.materialCodeError}</div>}
                                        {zmmeVal.brandError && <div>• {zmmeVal.brandError}</div>}
                                        {zmmeVal.modelError && <div>• {zmmeVal.modelError}</div>}
                                      </div>
                                    )}
                                  </div>
                                );
                              })()}
                            </div>
                          );
                        })}
                      </div>

                      <button
                        onClick={() => {
                          if (totalOption2Errors > 0) {
                            alert(
                              `Data Integrity Check Warning:\n\nThere are ${totalOption2Errors} incorrect data value(s) across ${rowsWithOption2Errors} row(s) highlighted in red.\n\nPlease select or input the correct value in every red-highlighted box before updating ADS & AA numbers.`
                            );
                            return;
                          }
                          setShowCsvModal(true);
                        }}
                        disabled={isProcessingOption2}
                        className="w-full bg-purple-900 hover:bg-purple-800 text-white py-3 rounded-xl text-xs font-bold uppercase tracking-wider transition-colors disabled:bg-purple-300 flex items-center justify-center gap-2 cursor-pointer shadow-sm"
                      >
                        {isProcessingOption2 ? (
                          <>
                            <RefreshCw className="w-4 h-4 animate-spin" />
                            Updating ADS & AA Numbers...
                          </>
                        ) : (
                          <>
                            <CheckCircle className="w-4 h-4 text-yellow-400" />
                            Update ADS & AA Numbers ({option2ReviewList.length} Records)
                          </>
                        )}
                      </button>

                      <button
                        onClick={handleCancelCsvUpload}
                        type="button"
                        className="w-full bg-white hover:bg-red-50 text-red-600 border border-red-200 hover:border-red-300 py-2.5 rounded-xl text-xs font-bold uppercase tracking-wider transition-all flex items-center justify-center gap-2 cursor-pointer shadow-2xs mt-2"
                      >
                        <XCircle className="w-4 h-4 text-red-500" />
                        Cancel Upload & Clear
                      </button>
                    </>
                  ) : null}
                </div>
              );
            })()}
          </div>

            {/* Right Side CSV Bulk Importer */}
          <div className="space-y-6">
            {/* CSV Bulk Importer */}
            <div className="bg-white rounded-3xl border border-gray-100 shadow-xs p-5">
              <div className="border-b border-gray-100 pb-3 mb-4 flex justify-between items-center gap-2">
                <span className="text-xs font-black text-gray-900 uppercase">Bulk CSV File Import</span>
                <span
                  className={`text-[9px] px-2 py-0.5 rounded font-bold uppercase font-mono ${
                    isZmme020Active ? 'bg-teal-100 text-teal-900' : 'bg-purple-50 text-purple-700'
                  }`}
                >
                  {isZmme020Active ? 'ZMME020' : 'ZPMC001'}
                </span>
              </div>

              {/* Download Input CSV Template Action */}
              <div className="mb-3.5 space-y-1.5">
                {isZmme020Active ? (
                  <>
                    <button
                      type="button"
                      onClick={handleDownloadZmme020Template}
                      className="w-full bg-teal-700 hover:bg-teal-800 text-white text-[11px] font-bold py-2.5 px-3 rounded-xl transition-colors flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <Download className="w-4 h-4 text-teal-200 shrink-0" />
                      Download ZMME020 Input Template (.csv)
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadLegacyZpmcTemplate}
                      className="w-full text-[10px] text-gray-500 hover:text-purple-800 font-semibold py-1 transition-colors cursor-pointer"
                    >
                      Need legacy format? Download ZPMC001 Template (.csv)
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={handleDownloadLegacyZpmcTemplate}
                      className="w-full bg-purple-900 hover:bg-purple-800 text-white text-[11px] font-bold py-2.5 px-3 rounded-xl transition-colors flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <Download className="w-4 h-4 text-purple-200 shrink-0" />
                      Download ZPMC001 Legacy Template (.csv)
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadZmme020Template}
                      className="w-full text-[10px] text-gray-500 hover:text-teal-800 font-semibold py-1 transition-colors cursor-pointer"
                    >
                      Need SerData format? Download ZMME020 Template (.csv)
                    </button>
                  </>
                )}
              </div>

              {/* Upload Stage */}
              <div 
                onDragEnter={e => { e.preventDefault(); e.stopPropagation(); }}
                onDragOver={e => { e.preventDefault(); e.stopPropagation(); }}
                onDrop={e => {
                  e.preventDefault();
                  e.stopPropagation();
                  if (e.dataTransfer.files && e.dataTransfer.files[0]) {
                    parseCSVFile(e.dataTransfer.files[0]);
                  }
                }}
                className={`border-2 border-dashed rounded-2xl p-5 flex flex-col items-center justify-center text-center transition-all cursor-pointer ${
                  isZmme020Active
                    ? 'border-teal-200 bg-teal-50/30 hover:bg-teal-50/60'
                    : 'border-gray-200 bg-gray-50 hover:bg-gray-50/50'
                }`}
                onClick={() => document.getElementById('file-upload-input')?.click()}
              >
                <input
                  type="file"
                  id="file-upload-input"
                  className="hidden"
                  accept=".csv"
                  onChange={e => {
                    if (e.target.files && e.target.files[0]) {
                      parseCSVFile(e.target.files[0]);
                    }
                  }}
                />
                <UploadCloud className={`w-10 h-10 mb-2.5 ${isZmme020Active ? 'text-teal-700' : 'text-purple-700'}`} />
                <span className="text-xs font-bold text-gray-700">
                  {csvFileObj ? csvFileObj.name : 'Drag CSV file here or click to select'}
                </span>
                {csvParsedRows.length > 1 && (
                  <span className="mt-1.5 inline-block text-[10px] bg-emerald-100 text-emerald-900 font-extrabold px-2.5 py-0.5 rounded-full border border-emerald-200">
                    {csvParsedRows.length - 1} Valid Assets Detected (Stopped at empty row)
                  </span>
                )}
                <p className="text-[9px] text-gray-400 mt-1">
                  Auto-detects ZPMC001 Legacy vs ZMME020 SerData templates
                </p>
              </div>

              {/* Auto-Detected CSV Template Origin Banner */}
              {detectedCsvOrigin && (
                <div
                  className={`mt-3 rounded-xl border p-3 text-[11px] space-y-1.5 ${
                    detectedCsvOrigin.origin === 'ZPMC001'
                      ? 'bg-purple-50/70 border-purple-200 text-purple-950'
                      : 'bg-teal-50/80 border-teal-300 text-teal-950'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-black uppercase text-[10px] tracking-wider">
                      Template Origin Detected
                    </span>
                    <span className="font-mono font-bold text-[10px] px-1.5 py-0.5 rounded bg-white border border-current/20">
                      {detectedCsvOrigin.origin === 'ZPMC001' ? 'ZPMC001' : 'ZMME020'}
                    </span>
                  </div>
                  <p className="text-[10px] leading-snug opacity-90">
                    {detectedCsvOrigin.label}
                    {detectedCsvOrigin.matchedSerDataHeaders.length > 0 && (
                      <> ({detectedCsvOrigin.matchedSerDataHeaders.length} SerData headers mapped)</>
                    )}
                  </p>
                  {((detectedCsvOrigin.origin === 'ZPMC001' && isZmme020Active) ||
                    (detectedCsvOrigin.origin !== 'ZPMC001' && !isZmme020Active)) && (
                    <div className="pt-1.5 border-t border-amber-300/60 space-y-1.5">
                      <p className="text-[10px] font-bold text-amber-800 flex items-start gap-1">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                        <span>
                          Uploaded file is {detectedCsvOrigin.origin === 'ZPMC001' ? 'Legacy ZPMC001' : 'ZMME020 SerData'}, but active mode is {registrationMode}.
                        </span>
                      </p>
                      <button
                        type="button"
                        onClick={() =>
                          setRegistrationMode(detectedCsvOrigin.origin === 'ZPMC001' ? 'ZPMC001' : 'ZMME020')
                        }
                        className="w-full bg-amber-600 hover:bg-amber-700 text-white text-[10px] font-bold py-1.5 px-2.5 rounded-lg cursor-pointer transition-colors"
                      >
                        Switch Active Mode to {detectedCsvOrigin.origin === 'ZPMC001' ? 'ZPMC001 (No SerData)' : 'ZMME020 (With SerData)'}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Validation Feedback */}
              {validationErrors.length > 0 && (
                <div className="bg-red-50 border border-red-100 p-3 rounded-xl mt-4 space-y-1">
                  <span className="text-[10px] font-bold text-red-800 block">Row Validation Errors ({validationErrors.length})</span>
                  <ul className="text-[9px] text-red-600 list-disc list-inside space-y-0.5 max-h-[100px] overflow-y-auto">
                    {validationErrors.map((err, idx) => (
                      <li key={idx}>{err}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Status and Actions after file loaded */}
              {isCheckingPeaDuplicates && (
                <div className="mt-4 bg-purple-50 border border-purple-200 p-3.5 rounded-2xl text-xs font-bold text-purple-900 flex items-center gap-2.5 animate-pulse">
                  <Loader2 className="w-4 h-4 animate-spin text-purple-700 shrink-0" />
                  <span>Checking PEA numbers & cross-checking attributes across 12 sheets...</span>
                </div>
              )}

              {isProcessingOption2 && (
                <div className="mt-4 bg-purple-50 p-3 rounded-xl text-xs font-bold text-purple-900 flex items-center gap-2">
                  <RefreshCw className="w-4 h-4 animate-spin text-purple-700" />
                  <span>{option2StatusMsg}</span>
                </div>
              )}

              {option2StatusMsg && !isProcessingOption2 && (
                <div className="mt-4 bg-emerald-50 border border-emerald-100 p-3 rounded-xl text-xs font-bold text-emerald-800">
                  {option2StatusMsg}
                </div>
              )}

              {csvParsedRows.length > 1 && !selectedCsvOption && !isCheckingPeaDuplicates && (
                <div className="mt-4 space-y-2 pt-3 border-t border-gray-100">
                  <button
                    type="button"
                    onClick={() => setShowImportOptionModal(true)}
                    className="w-full bg-purple-900 hover:bg-purple-800 text-white text-xs font-black py-3 px-4 rounded-xl transition-all flex items-center justify-center gap-2 cursor-pointer shadow-sm"
                  >
                    <FileSpreadsheet className="w-4 h-4 text-purple-200" />
                    <span>Select Import Option ({csvParsedRows.length - 1} Assets)</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleCancelCsvUpload}
                    className="w-full bg-white hover:bg-red-50 text-red-600 border border-red-200 py-2 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <XCircle className="w-3.5 h-3.5 text-red-500" />
                    <span>Cancel & Clear File</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* SUB-VIEW 2: INTEGRITY CONFLICTS SCANNER */}
      {activeSubTab === 'integrity' && (
        <div className="bg-white rounded-3xl border border-gray-100 shadow-xs p-6">
          <div className="border-b border-gray-100 pb-4 mb-5 flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
            <div>
              <h3 className="text-sm font-black text-gray-900 uppercase">Cross-Spreadsheet Integrity Check Scanner</h3>
              <p className="text-[11px] text-gray-400">Scans all 12 regional files simultaneously for PEA Number, ADS Equipment code, or Asset AA duplicates</p>
            </div>

            {/* Filter buttons */}
            <div className="flex bg-gray-100 p-1 rounded-xl border border-gray-200">
              <button
                onClick={() => setIntegrityFilterType('all')}
                className={`text-[10px] font-bold px-3 py-1.5 rounded-lg transition-all cursor-pointer ${
                  integrityFilterType === 'all' ? 'bg-purple-900 text-white shadow-xs' : 'text-gray-500 hover:text-gray-800'
                }`}
              >
                All Duplicates
              </button>
              <button
                onClick={() => setIntegrityFilterType('pea')}
                className={`text-[10px] font-bold px-3 py-1.5 rounded-lg transition-all cursor-pointer ${
                  integrityFilterType === 'pea' ? 'bg-purple-900 text-white shadow-xs' : 'text-gray-500 hover:text-gray-800'
                }`}
              >
                PEA Number
              </button>
              <button
                onClick={() => setIntegrityFilterType('sap')}
                className={`text-[10px] font-bold px-3 py-1.5 rounded-lg transition-all cursor-pointer ${
                  integrityFilterType === 'sap' ? 'bg-purple-900 text-white shadow-xs' : 'text-gray-500 hover:text-gray-800'
                }`}
              >
                SAP Equipment ADS
              </button>
              <button
                onClick={() => setIntegrityFilterType('aa')}
                className={`text-[10px] font-bold px-3 py-1.5 rounded-lg transition-all cursor-pointer ${
                  integrityFilterType === 'aa' ? 'bg-purple-900 text-white shadow-xs' : 'text-gray-500 hover:text-gray-800'
                }`}
              >
                SAP Asset AA
              </button>
            </div>
          </div>

          {/* Chart of duplicates */}
          {allDuplicates.length > 0 && (
            <div className="mb-6 p-5 border border-purple-100 rounded-2xl bg-purple-50/10 space-y-3">
              <h4 className="text-[11px] font-black text-purple-900 uppercase tracking-wider">Duplicate Asset Code Prevalence Analysis</h4>
              <div className="h-44 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData} layout="vertical" margin={{ left: 10, right: 10, top: 5, bottom: 5 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#F3F4F6" horizontal={false} />
                    <XAxis type="number" stroke="#9CA3AF" fontSize={9} fontWeight="bold" allowDecimals={false} />
                    <YAxis dataKey="name" type="category" stroke="#9CA3AF" fontSize={9} fontWeight="bold" width={120} />
                    <Tooltip 
                      contentStyle={{ background: '#FFF', border: '1px solid #E5E7EB', borderRadius: '12px', fontSize: '10px' }}
                      labelClassName="font-bold text-gray-800"
                    />
                    <Bar dataKey="count" radius={[0, 4, 4, 0]} barSize={14}>
                      {chartData.map((entry, index) => (
                        <Cell key={`cell-${index}`} fill={entry.color} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          {/* Duplicates Listing Grid */}
          <div className="space-y-4">
            {allDuplicates.length === 0 ? (
              <div className="py-12 text-center flex flex-col items-center justify-center">
                <CheckCircle className="w-14 h-14 text-emerald-500 mb-3" />
                <span className="text-sm font-bold text-gray-800">Database Integrity Validated</span>
                <p className="text-xs text-gray-400 max-w-sm mt-1">Excellent! No duplicates or index clashes found across any of the regional spreadsheet indices.</p>
              </div>
            ) : (
              <div className="space-y-4">
                {allDuplicates.map((dup, dIdx) => (
                  <div key={dIdx} className="border border-red-100 rounded-2xl bg-red-50/20 p-5 flex flex-col md:flex-row justify-between items-start md:items-center gap-4 transition-all hover:bg-red-50/40">
                    <div className="space-y-2">
                      <div className="flex items-center gap-2">
                        <span className="text-[10px] bg-red-100 text-red-800 font-black px-2 py-0.5 rounded-md uppercase">
                          {dup.type} Clash
                        </span>
                        <strong className="text-xs font-mono text-gray-900 bg-white border border-gray-100 px-2 py-0.5 rounded shadow-2xs">
                          {dup.key}
                        </strong>
                      </div>
                      <p className="text-[11px] text-gray-500">
                        Clashed across <strong>{dup.items.length} records</strong>. Conflicting registries found:
                      </p>
                      
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                        {dup.items.map((item: CableAsset) => (
                          <div key={item.number} className="bg-white border border-gray-100 rounded-xl p-3 text-[10px] space-y-1 shadow-2xs flex flex-col justify-between">
                            <div>
                              <div className="flex justify-between font-bold">
                                <span className="text-gray-800">{item.equipmentType} ({item.voltageLevel} kV)</span>
                                <span className="text-purple-900 font-mono">Row #{item.number}</span>
                              </div>
                              <div className="text-gray-400 mt-0.5">
                                Spreadsheet ID: <span className="font-mono text-gray-600 block truncate">{spreadsheetId ? spreadsheetId.substring(0, 16) + '...' : 'Local Fallback'}</span>
                              </div>
                              <div className="text-gray-500 mt-0.5">
                                Registered by: <strong>{item.operatorName}</strong> ({item.timestamp})
                              </div>
                            </div>
                            <div className="flex justify-between items-center pt-2 mt-2 border-t border-gray-100">
                              <div className="flex flex-col text-[9px] text-gray-400 leading-tight">
                                <span>PEA: <strong className="text-gray-700">{item.peaNumber}</strong></span>
                                <span>ADS: <strong className="text-gray-700">{item.assetNumber}</strong></span>
                                <span>AA: <strong className="text-gray-700">{item.adsNumber}</strong></span>
                              </div>
                              <button
                                onClick={() => startEditingAsset(item)}
                                className="text-[10px] font-bold text-purple-700 hover:text-purple-900 flex items-center gap-0.5 cursor-pointer bg-purple-50 hover:bg-purple-100/60 px-2 py-1 rounded-md transition-all shrink-0"
                              >
                                <Edit className="w-3 h-3 text-purple-700" /> Edit Manually
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Action Panel to resolve duplicate */}
                    <div className="flex flex-row md:flex-col gap-2 shrink-0 w-full md:w-auto">
                      <button
                        onClick={() => handleResolveDuplicate(dup, 'keep_latest')}
                        disabled={resolvingId === dup.key}
                        className="flex-1 md:flex-initial bg-purple-900 hover:bg-purple-800 text-white text-[11px] font-bold px-3 py-2 rounded-xl transition-all cursor-pointer flex items-center justify-center gap-1.5"
                      >
                        {resolvingId === dup.key && resolveAction === 'keep_latest' ? (
                          <>
                            <RefreshCw className="w-3 h-3 animate-spin" />
                            Resolving...
                          </>
                        ) : (
                          <>
                            <Trash2 className="w-3.5 h-3.5" />
                            Keep Latest (Clear Dups)
                          </>
                        )}
                      </button>
                      <button
                        onClick={() => handleResolveDuplicate(dup, 'rename')}
                        className="flex-1 md:flex-initial bg-white border border-gray-200 hover:bg-gray-50 text-gray-700 text-[11px] font-bold px-3 py-2 rounded-xl transition-all cursor-pointer flex items-center justify-center gap-1.5"
                      >
                        <Edit className="w-3.5 h-3.5 text-purple-700" />
                        Rename Key
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* MANUAL EDIT DIALOG MODAL */}
      {editingAsset && (
        <div className="fixed inset-0 bg-gray-900/40 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-3xl border border-gray-100 shadow-xl max-w-md w-full p-6 space-y-4">
            <div className="flex justify-between items-center border-b border-gray-100 pb-3">
              <div className="flex items-center gap-2">
                <Edit className="w-4 h-4 text-purple-700" />
                <h4 className="text-xs font-black text-gray-900 uppercase tracking-widest">Manual Duplicate Override</h4>
              </div>
              <button 
                onClick={() => setEditingAsset(null)}
                className="text-gray-400 hover:text-gray-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <p className="text-[11px] text-gray-500">
                You are manually overriding index codes for asset: <strong className="font-mono block truncate mt-1 bg-gray-50 border border-gray-100 p-2 rounded-lg text-purple-900 text-[10px]">{editingAsset.equipmentId}</strong>
              </p>

              <div className="space-y-2.5">
                <div className="flex flex-col gap-1">
                  <label className="text-[9px] font-bold text-gray-400 uppercase">PEA Number (ID)</label>
                  <input
                    type="text"
                    value={editPea}
                    onChange={e => setEditPea(e.target.value)}
                    className="w-full bg-gray-50 border border-gray-200 rounded-lg py-2 px-3 text-xs font-semibold text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white animate-transition"
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <label className="text-[9px] font-bold text-gray-400 uppercase">Equipment Number ADS</label>
                  <input
                    type="text"
                    value={editAds}
                    onChange={e => setEditAds(e.target.value)}
                    className="w-full bg-gray-50 border border-gray-200 rounded-lg py-2 px-3 text-xs font-semibold text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white animate-transition"
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <label className="text-[9px] font-bold text-gray-400 uppercase">Account Asset Number (AA)</label>
                  <input
                    type="text"
                    value={editAa}
                    onChange={e => setEditAa(e.target.value)}
                    className="w-full bg-gray-50 border border-gray-200 rounded-lg py-2 px-3 text-xs font-semibold text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white animate-transition"
                  />
                </div>
              </div>
            </div>

            <div className="flex gap-2 pt-2">
              <button
                onClick={() => setEditingAsset(null)}
                className="flex-1 bg-gray-100 hover:bg-gray-200 text-gray-700 text-[11px] font-bold py-2 px-3 rounded-xl transition-all cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={saveManualEdit}
                disabled={savingAssetId !== null}
                className="flex-1 bg-purple-900 hover:bg-purple-800 text-white text-[11px] font-bold py-2 px-3 rounded-xl transition-all cursor-pointer flex items-center justify-center gap-1.5"
              >
                {savingAssetId !== null ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    Saving...
                  </>
                ) : (
                  <>
                    <Save className="w-3.5 h-3.5" />
                    Save Override
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* OPTION 1 ITEM CHECK & EDIT MODAL */}
      {editingOption1Item && (
        <div className="fixed inset-0 bg-gray-900/40 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-3xl border border-gray-100 shadow-xl max-w-2xl w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex justify-between items-center border-b border-gray-100 pb-3">
              <div className="flex items-center gap-2">
                <Edit className="w-4 h-4 text-purple-700" />
                <h4 className="text-xs font-black text-gray-900 uppercase tracking-widest">Check & Edit New Asset Data — 30 Details (Row #{editingOption1Item.data.rowNum})</h4>
              </div>
              <button 
                onClick={() => setEditingOption1Item(null)}
                className="text-gray-400 hover:text-gray-600 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="flex flex-col gap-1">
                <label className="text-[9px] font-bold text-gray-400 uppercase">1. PEA Area (Col B)</label>
                <input
                  type="text"
                  value={editingOption1Item.data.area || ''}
                  onChange={e => setEditingOption1Item({ ...editingOption1Item, data: { ...editingOption1Item.data, area: e.target.value } })}
                  className="w-full bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-3 font-semibold text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-[9px] font-bold text-gray-400 uppercase">2. Voltage Level (Col A)</label>
                <input
                  type="text"
                  value={editingOption1Item.data.voltageLevel || ''}
                  onChange={e => setEditingOption1Item({ ...editingOption1Item, data: { ...editingOption1Item.data, voltageLevel: e.target.value } })}
                  className="w-full bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-3 font-semibold text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-[9px] font-bold text-gray-400 uppercase">3. Equipment Type (Col H)</label>
                <input
                  type="text"
                  value={editingOption1Item.data.equipmentType || ''}
                  onChange={e => setEditingOption1Item({ ...editingOption1Item, data: { ...editingOption1Item.data, equipmentType: e.target.value } })}
                  className="w-full bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-3 font-semibold text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-[9px] font-bold text-gray-400 uppercase">4. Size (Col I)</label>
                <input
                  type="text"
                  value={editingOption1Item.data.size || ''}
                  onChange={e => setEditingOption1Item({ ...editingOption1Item, data: { ...editingOption1Item.data, size: e.target.value } })}
                  placeholder="(Blank if empty)"
                  className="w-full bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-3 font-semibold text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-[9px] font-bold text-purple-700 uppercase">5. Assign PEA Number</label>
                <input
                  type="text"
                  value={editingOption1Item.data.peaNumber || ''}
                  onChange={e => setEditingOption1Item({ ...editingOption1Item, data: { ...editingOption1Item.data, peaNumber: e.target.value } })}
                  className="w-full bg-purple-50 border border-purple-200 rounded-lg py-1.5 px-3 font-bold text-purple-900 focus:outline-hidden focus:border-purple-600 focus:bg-white"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-[9px] font-bold text-amber-600 uppercase">6. Equipment Number ADS (Col F)</label>
                <input
                  type="text"
                  value={editingOption1Item.data.adsNumber || ''}
                  onChange={e => setEditingOption1Item({ ...editingOption1Item, data: { ...editingOption1Item.data, adsNumber: e.target.value } })}
                  placeholder="[Blank for Option 1]"
                  className="w-full bg-amber-50/50 border border-amber-200 rounded-lg py-1.5 px-3 font-semibold text-gray-700 focus:outline-hidden focus:border-amber-600 focus:bg-white"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-[9px] font-bold text-amber-600 uppercase">7. Account Asset Number AA (Col G)</label>
                <input
                  type="text"
                  value={editingOption1Item.data.assetNumber || ''}
                  onChange={e => setEditingOption1Item({ ...editingOption1Item, data: { ...editingOption1Item.data, assetNumber: e.target.value } })}
                  placeholder="[Blank for Option 1]"
                  className="w-full bg-amber-50/50 border border-amber-200 rounded-lg py-1.5 px-3 font-semibold text-gray-700 focus:outline-hidden focus:border-amber-600 focus:bg-white"
                />
              </div>

              {isZmme020Active || isZmme020Method(editingOption1Item.data.registrationMethod) ? (
                <div className="sm:col-span-2 bg-teal-50/50 border border-teal-200 rounded-xl p-2.5">
                  <SapBrandModelPicker
                    brand={editingOption1Item.data.manufacturer || ''}
                    model={editingOption1Item.data.model || ''}
                    brandLabel="8. Product Brand / Manufacturer (SAP Library - Col M)"
                    modelLabel="16. Model (SAP Library - Col N)"
                    brandError={evaluateZmme020RowValidation(editingOption1Item.data).brandError}
                    modelError={evaluateZmme020RowValidation(editingOption1Item.data).modelError}
                    onBrandChange={(newBrand, autoModel) => {
                      const defC = getDefaultCountryForManufacturer(newBrand);
                      setEditingOption1Item({
                        ...editingOption1Item,
                        data: {
                          ...editingOption1Item.data,
                          manufacturer: newBrand,
                          model: autoModel !== undefined ? autoModel : editingOption1Item.data.model,
                          country: editingOption1Item.data.country || defC || ''
                        }
                      });
                    }}
                    onModelChange={(newModel) =>
                      setEditingOption1Item({
                        ...editingOption1Item,
                        data: { ...editingOption1Item.data, model: newModel }
                      })
                    }
                  />
                </div>
              ) : (
                <div className="flex flex-col gap-1">
                  <label className="text-[9px] font-bold text-gray-400 uppercase">8. Manufacturer (Col M)</label>
                  <input
                    type="text"
                    value={editingOption1Item.data.manufacturer || ''}
                    onChange={e => {
                      const newM = e.target.value;
                      const defC = getDefaultCountryForManufacturer(newM);
                      setEditingOption1Item({
                        ...editingOption1Item,
                        data: {
                          ...editingOption1Item.data,
                          manufacturer: newM,
                          country: editingOption1Item.data.country || defC || ''
                        }
                      });
                    }}
                    className="w-full bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-3 font-semibold text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white"
                  />
                </div>
              )}

              <div className="flex flex-col gap-1">
                <label className="text-[9px] font-bold text-gray-400 uppercase">9. Substation Name (Col R)</label>
                <input
                  type="text"
                  value={editingOption1Item.data.substationName || ''}
                  onChange={e => setEditingOption1Item({ ...editingOption1Item, data: { ...editingOption1Item.data, substationName: e.target.value } })}
                  className="w-full bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-3 font-semibold text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-[9px] font-bold text-gray-400 uppercase">10. Location Type (Col E)</label>
                <input
                  type="text"
                  value={editingOption1Item.data.locationType || ''}
                  onChange={e => setEditingOption1Item({ ...editingOption1Item, data: { ...editingOption1Item.data, locationType: e.target.value } })}
                  className="w-full bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-3 font-semibold text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-[9px] font-bold text-gray-400 uppercase">11. GPS Coordinates (Col D)</label>
                <input
                  type="text"
                  value={editingOption1Item.data.gps || ''}
                  onChange={e => setEditingOption1Item({ ...editingOption1Item, data: { ...editingOption1Item.data, gps: e.target.value } })}
                  className="w-full bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-3 font-semibold text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-[9px] font-bold text-gray-400 uppercase">12. City (Col C)</label>
                <input
                  type="text"
                  value={editingOption1Item.data.city || ''}
                  onChange={e => setEditingOption1Item({ ...editingOption1Item, data: { ...editingOption1Item.data, city: e.target.value } })}
                  className="w-full bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-3 font-semibold text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-[9px] font-bold text-gray-400 uppercase">14. Operate ID (Col K)</label>
                <input
                  type="text"
                  value={editingOption1Item.data.operateId || ''}
                  onChange={e => setEditingOption1Item({ ...editingOption1Item, data: { ...editingOption1Item.data, operateId: e.target.value } })}
                  className="w-full bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-3 font-semibold text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-[9px] font-bold text-gray-400 uppercase">15. Serial No (Col L)</label>
                <input
                  type="text"
                  value={editingOption1Item.data.serialNumber || ''}
                  onChange={e => setEditingOption1Item({ ...editingOption1Item, data: { ...editingOption1Item.data, serialNumber: e.target.value } })}
                  className="w-full bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-3 font-semibold text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white"
                />
              </div>

              {!(isZmme020Active || isZmme020Method(editingOption1Item.data.registrationMethod)) && (
                <div className="flex flex-col gap-1">
                  <label className="text-[9px] font-bold text-gray-400 uppercase">16. Model (Col N)</label>
                  <input
                    type="text"
                    value={editingOption1Item.data.model || ''}
                    onChange={e => setEditingOption1Item({ ...editingOption1Item, data: { ...editingOption1Item.data, model: e.target.value } })}
                    className="w-full bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-3 font-semibold text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white"
                  />
                </div>
              )}

              <div className="flex flex-col gap-1">
                <label className="text-[9px] font-bold text-gray-400 uppercase">17. Country of Origin (Col O — Stored as Full Name, Exported as ISO-2)</label>
                <select
                  value={normalizeCountryToFullName(editingOption1Item.data.country || '')}
                  onChange={e => setEditingOption1Item({ ...editingOption1Item, data: { ...editingOption1Item.data, country: normalizeCountryToFullName(e.target.value) } })}
                  className="w-full bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-3 font-semibold text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white"
                >
                  <option value="">-- Select Country --</option>
                  {editingOption1Item.data.country &&
                    !COUNTRIES_OF_ORIGIN.includes(normalizeCountryToFullName(editingOption1Item.data.country)) && (
                      <option value={normalizeCountryToFullName(editingOption1Item.data.country)}>
                        {normalizeCountryToFullName(editingOption1Item.data.country)}
                      </option>
                    )}
                  {COUNTRIES_OF_ORIGIN.map((c) => {
                    const iso = normalizeCountryToIso2(c);
                    return (
                      <option key={c} value={c}>
                        {iso ? `${c} (${iso})` : c}
                      </option>
                    );
                  })}
                </select>
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-[9px] font-bold text-gray-400 uppercase">18. Production Month (Col P)</label>
                <input
                  type="text"
                  value={editingOption1Item.data.productionMonth || ''}
                  onChange={e => setEditingOption1Item({ ...editingOption1Item, data: { ...editingOption1Item.data, productionMonth: e.target.value } })}
                  className="w-full bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-3 font-semibold text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-[9px] font-bold text-gray-400 uppercase">19. Year of Registration (Col Q)</label>
                <input
                  type="text"
                  value={editingOption1Item.data.yearOfRegistration || ''}
                  onChange={e => setEditingOption1Item({ ...editingOption1Item, data: { ...editingOption1Item.data, yearOfRegistration: e.target.value } })}
                  className="w-full bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-3 font-semibold text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-[9px] font-bold text-gray-400 uppercase">20. Substation ID (Col S)</label>
                <input
                  type="text"
                  value={editingOption1Item.data.substationId || ''}
                  onChange={e => setEditingOption1Item({ ...editingOption1Item, data: { ...editingOption1Item.data, substationId: e.target.value } })}
                  className="w-full bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-3 font-semibold text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-[9px] font-bold text-gray-400 uppercase">21. Feeder (Col T)</label>
                <input
                  type="text"
                  value={editingOption1Item.data.feeder || ''}
                  onChange={e => setEditingOption1Item({ ...editingOption1Item, data: { ...editingOption1Item.data, feeder: e.target.value } })}
                  className="w-full bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-3 font-semibold text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-[9px] font-bold text-gray-400 uppercase">22. Landmark Location (Col U)</label>
                <input
                  type="text"
                  value={editingOption1Item.data.landmark || ''}
                  onChange={e => setEditingOption1Item({ ...editingOption1Item, data: { ...editingOption1Item.data, landmark: e.target.value } })}
                  className="w-full bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-3 font-semibold text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-[9px] font-bold text-gray-400 uppercase">23. Installation Date (Col V)</label>
                <input
                  type="text"
                  value={editingOption1Item.data.installationDate || ''}
                  onChange={e => {
                    const nextDate = e.target.value;
                    const nextW = resolveZmme020WarrantyDates(nextDate);
                    setEditingOption1Item({
                      ...editingOption1Item,
                      data: {
                        ...editingOption1Item.data,
                        installationDate: nextDate,
                        ...(isZmme020Active && !editingOption1Item.data.warrantyStartDate
                          ? { warrantyStartDate: nextW.warrantyStartDate, warrantyEndDate: nextW.warrantyEndDate }
                          : {})
                      }
                    });
                  }}
                  className="w-full bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-3 font-semibold text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-[9px] font-bold text-gray-400 uppercase">24. WBS (Col W)</label>
                <input
                  type="text"
                  value={editingOption1Item.data.wbs || ''}
                  onChange={e => setEditingOption1Item({ ...editingOption1Item, data: { ...editingOption1Item.data, wbs: e.target.value } })}
                  className="w-full bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-3 font-semibold text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-[9px] font-bold text-gray-400 uppercase">25. Work Order (Col X)</label>
                <input
                  type="text"
                  value={editingOption1Item.data.workOrder || ''}
                  onChange={e => setEditingOption1Item({ ...editingOption1Item, data: { ...editingOption1Item.data, workOrder: e.target.value } })}
                  className="w-full bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-3 font-semibold text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-[9px] font-bold text-gray-400 uppercase">26. Business Type (Col Y)</label>
                <input
                  type="text"
                  value={editingOption1Item.data.businessType || ''}
                  onChange={e => setEditingOption1Item({ ...editingOption1Item, data: { ...editingOption1Item.data, businessType: e.target.value } })}
                  className="w-full bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-3 font-semibold text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-[9px] font-bold text-gray-400 uppercase">27. Cost Center (Col Z)</label>
                <input
                  type="text"
                  value={editingOption1Item.data.costCenter || ''}
                  onChange={e => setEditingOption1Item({ ...editingOption1Item, data: { ...editingOption1Item.data, costCenter: e.target.value } })}
                  className="w-full bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-3 font-semibold text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-[9px] font-bold text-gray-400 uppercase">28. GISTAG (Col AA)</label>
                <input
                  type="text"
                  value={editingOption1Item.data.gistag || ''}
                  onChange={e => setEditingOption1Item({ ...editingOption1Item, data: { ...editingOption1Item.data, gistag: e.target.value } })}
                  className="w-full bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-3 font-semibold text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-[9px] font-bold text-gray-400 uppercase">29. Class (Col AB)</label>
                <input
                  type="text"
                  value={editingOption1Item.data.class || ''}
                  onChange={e => setEditingOption1Item({ ...editingOption1Item, data: { ...editingOption1Item.data, class: e.target.value } })}
                  className="w-full bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-3 font-semibold text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-[9px] font-bold text-gray-400 uppercase">30. Contract Number (Col AC)</label>
                <input
                  type="text"
                  value={editingOption1Item.data.contractNumber || ''}
                  onChange={e => setEditingOption1Item({ ...editingOption1Item, data: { ...editingOption1Item.data, contractNumber: e.target.value } })}
                  className="w-full bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-3 font-semibold text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-[9px] font-bold text-emerald-600 uppercase">31. Asset Value (Col AD)</label>
                <input
                  type="text"
                  value={editingOption1Item.data.assetValue || ''}
                  onChange={e => setEditingOption1Item({ ...editingOption1Item, data: { ...editingOption1Item.data, assetValue: e.target.value } })}
                  placeholder="e.g. 2,500,000 THB"
                  className="w-full bg-emerald-50/50 border border-emerald-200 rounded-lg py-1.5 px-3 font-semibold text-gray-700 focus:outline-hidden focus:border-emerald-600 focus:bg-white"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-[9px] font-bold text-blue-600 uppercase">32. QR Document URL (Col AF)</label>
                <input
                  type="text"
                  value={editingOption1Item.data.qrDocument || ''}
                  onChange={e => setEditingOption1Item({ ...editingOption1Item, data: { ...editingOption1Item.data, qrDocument: e.target.value } })}
                  placeholder="e.g. https://drive.google.com/..."
                  className="w-full bg-blue-50/50 border border-blue-200 rounded-lg py-1.5 px-3 font-semibold text-gray-700 focus:outline-hidden focus:border-blue-600 focus:bg-white"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-[9px] font-bold text-purple-700 uppercase">33. Phase (Col AI)</label>
                <select
                  value={editingOption1Item.data.phase || ''}
                  onChange={e => setEditingOption1Item({ ...editingOption1Item, data: { ...editingOption1Item.data, phase: e.target.value } })}
                  className="w-full bg-purple-50/50 border border-purple-200 rounded-lg py-1.5 px-3 font-semibold text-purple-900 focus:outline-hidden focus:border-purple-600 focus:bg-white"
                >
                  <option value="">-- Select Phase --</option>
                  {PHASE_OPTIONS.map(p => (
                    <option key={p} value={p}>{p}</option>
                  ))}
                </select>
              </div>

              {(isZmme020Active || isZmme020Method(editingOption1Item.data.registrationMethod)) && (
                <div className="sm:col-span-2 mt-2 bg-teal-50/60 border border-teal-200 rounded-2xl p-3.5 space-y-3">
                  <div className="flex items-center justify-between border-b border-teal-200/80 pb-2">
                    <span className="text-[10px] font-black uppercase tracking-wider text-teal-900">
                      ZMME020 SerData & Warranty Fields (Cols AJ–AR)
                    </span>
                    <span className="text-[9px] font-mono font-bold bg-teal-700 text-white px-2 py-0.5 rounded">
                      {REG_METHOD_ZMME020}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div className="flex flex-col gap-1">
                      <label className="text-[9px] font-bold text-teal-800 uppercase">Material Code (Col AK) *</label>
                      <input
                        type="text"
                        value={editingOption1Item.data.materialCode || ''}
                        onChange={e => setEditingOption1Item({ ...editingOption1Item, data: { ...editingOption1Item.data, materialCode: e.target.value } })}
                        placeholder="e.g. 1020150215"
                        className="w-full bg-white border border-teal-300 rounded-lg py-1.5 px-3 font-mono font-semibold text-gray-800 focus:outline-hidden focus:border-teal-600"
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-[9px] font-bold text-teal-800 uppercase">Batch (Col AL)</label>
                      <input
                        type="text"
                        value={editingOption1Item.data.batch || ''}
                        onChange={e => setEditingOption1Item({ ...editingOption1Item, data: { ...editingOption1Item.data, batch: e.target.value } })}
                        placeholder="Optional batch code"
                        className="w-full bg-white border border-teal-200 rounded-lg py-1.5 px-3 font-mono font-semibold text-gray-800 focus:outline-hidden focus:border-teal-600"
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-[9px] font-bold text-teal-800 uppercase">PO Number (Col AM)</label>
                      <input
                        type="text"
                        value={editingOption1Item.data.poNumber || ''}
                        onChange={e => setEditingOption1Item({ ...editingOption1Item, data: { ...editingOption1Item.data, poNumber: e.target.value } })}
                        placeholder="e.g. 3003373712"
                        className="w-full bg-white border border-teal-200 rounded-lg py-1.5 px-3 font-mono font-semibold text-gray-800 focus:outline-hidden focus:border-teal-600"
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-[9px] font-bold text-teal-800 uppercase">PO Item (Col AN)</label>
                      <input
                        type="text"
                        value={editingOption1Item.data.poItem || ''}
                        onChange={e => setEditingOption1Item({ ...editingOption1Item, data: { ...editingOption1Item.data, poItem: e.target.value } })}
                        placeholder="e.g. 10"
                        className="w-full bg-white border border-teal-200 rounded-lg py-1.5 px-3 font-mono font-semibold text-gray-800 focus:outline-hidden focus:border-teal-600"
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-[9px] font-bold text-teal-800 uppercase">Maintenance Area (Col AO)</label>
                      <input
                        type="text"
                        value={editingOption1Item.data.maintenanceArea || ''}
                        onChange={e => setEditingOption1Item({ ...editingOption1Item, data: { ...editingOption1Item.data, maintenanceArea: e.target.value } })}
                        placeholder="e.g. C2 (defaults to PEA Area)"
                        className="w-full bg-white border border-teal-200 rounded-lg py-1.5 px-3 font-mono font-semibold text-gray-800 focus:outline-hidden focus:border-teal-600"
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-[9px] font-bold text-teal-800 uppercase">Warranty Update Indicator (Col AP)</label>
                      <select
                        value={editingOption1Item.data.warrantyUpdateIndicator || ''}
                        onChange={e => setEditingOption1Item({ ...editingOption1Item, data: { ...editingOption1Item.data, warrantyUpdateIndicator: e.target.value } })}
                        className="w-full bg-white border border-teal-200 rounded-lg py-1.5 px-3 font-mono font-semibold text-gray-800 focus:outline-hidden focus:border-teal-600"
                      >
                        <option value="">Blank (Standard New Record)</option>
                        <option value="X">X (Update Warranty)</option>
                      </select>
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-[9px] font-bold text-teal-800 uppercase">Warranty Start Date (Col AQ)</label>
                      <input
                        type="text"
                        value={editingOption1Item.data.warrantyStartDate || ''}
                        onChange={e => setEditingOption1Item({ ...editingOption1Item, data: { ...editingOption1Item.data, warrantyStartDate: e.target.value } })}
                        placeholder="YYYYMMDD (auto from Install Date)"
                        className="w-full bg-white border border-teal-200 rounded-lg py-1.5 px-3 font-mono tabular-nums font-semibold text-gray-800 focus:outline-hidden focus:border-teal-600"
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-[9px] font-bold text-teal-800 uppercase">Warranty End Date (Col AR)</label>
                      <input
                        type="text"
                        value={editingOption1Item.data.warrantyEndDate || ''}
                        onChange={e => setEditingOption1Item({ ...editingOption1Item, data: { ...editingOption1Item.data, warrantyEndDate: e.target.value } })}
                        placeholder="YYYYMMDD (auto +1yr - 1d)"
                        className="w-full bg-white border border-teal-200 rounded-lg py-1.5 px-3 font-mono tabular-nums font-semibold text-gray-800 focus:outline-hidden focus:border-teal-600"
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="flex gap-2 pt-2 border-t border-gray-100">
              <button
                onClick={() => setEditingOption1Item(null)}
                className="flex-1 bg-gray-100 hover:bg-gray-200 text-gray-700 text-[11px] font-bold py-2.5 px-3 rounded-xl transition-all cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  const updated = [...option1ReviewList];
                  updated[editingOption1Item.index] = {
                    ...editingOption1Item.data,
                    country: normalizeCountryToFullName(editingOption1Item.data.country)
                  };
                  setOption1ReviewList(updated);
                  setEditingOption1Item(null);
                }}
                className="flex-1 bg-purple-900 hover:bg-purple-800 text-white text-[11px] font-bold py-2.5 px-3 rounded-xl transition-all cursor-pointer flex items-center justify-center gap-1.5 shadow-sm"
              >
                <Save className="w-3.5 h-3.5 text-yellow-400" />
                Save All Fields
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Check & Edit Modal for Option 2 Item */}
      {editingOption2Item && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-50 p-4 animate-in fade-in duration-200">
          <div className="bg-white rounded-3xl p-6 max-w-2xl w-full border border-purple-100 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto relative">
            <button 
              onClick={() => setEditingOption2Item(null)} 
              className="absolute top-4 right-4 text-gray-400 hover:text-gray-600 p-1.5 rounded-full hover:bg-gray-100 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-3 border-b border-gray-100 pb-3">
              <div className="p-2.5 bg-purple-50 text-purple-900 rounded-xl">
                <FileSpreadsheet className="w-6 h-6" />
              </div>
              <div>
                <span className="text-[10px] font-mono text-purple-900 bg-purple-50 px-2 py-0.5 rounded font-black">Row #{editingOption2Item.data.rowNum}</span>
                <h3 className="text-sm font-black text-gray-900">Check & Edit Option 2 Asset Details</h3>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="flex flex-col gap-1">
                <label className="text-[9px] font-bold text-gray-400 uppercase">1. PEA Area (Col B)</label>
                <input
                  type="text"
                  value={editingOption2Item.data.area || ''}
                  onChange={e => setEditingOption2Item({ ...editingOption2Item, data: { ...editingOption2Item.data, area: e.target.value } })}
                  className="w-full bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-3 font-semibold text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-[9px] font-bold text-gray-400 uppercase">2. Voltage Level (Col A)</label>
                <input
                  type="text"
                  value={editingOption2Item.data.voltageLevel || ''}
                  onChange={e => setEditingOption2Item({ ...editingOption2Item, data: { ...editingOption2Item.data, voltageLevel: e.target.value } })}
                  className="w-full bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-3 font-semibold text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-[9px] font-bold text-gray-400 uppercase">3. Equipment Type (Col H)</label>
                <input
                  type="text"
                  value={editingOption2Item.data.equipmentType || ''}
                  onChange={e => setEditingOption2Item({ ...editingOption2Item, data: { ...editingOption2Item.data, equipmentType: e.target.value } })}
                  className="w-full bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-3 font-semibold text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-[9px] font-bold text-gray-400 uppercase">4. Size (Col I)</label>
                <input
                  type="text"
                  value={editingOption2Item.data.size || ''}
                  onChange={e => setEditingOption2Item({ ...editingOption2Item, data: { ...editingOption2Item.data, size: e.target.value } })}
                  className="w-full bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-3 font-semibold text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-[9px] font-bold text-purple-900 uppercase">5. Assigned PEA Number (Col J)</label>
                <input
                  type="text"
                  value={editingOption2Item.data.peaNumber || ''}
                  onChange={e => setEditingOption2Item({ ...editingOption2Item, data: { ...editingOption2Item.data, peaNumber: e.target.value } })}
                  className="w-full bg-purple-50 border border-purple-300 rounded-lg py-1.5 px-3 font-bold text-purple-900 font-mono focus:outline-hidden focus:border-purple-600 focus:bg-white"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-[9px] font-bold text-amber-700 uppercase">6. Equipment Number ADS (Col F)</label>
                <input
                  type="text"
                  value={editingOption2Item.data.adsNumber || ''}
                  onChange={e => setEditingOption2Item({ ...editingOption2Item, data: { ...editingOption2Item.data, adsNumber: e.target.value } })}
                  className="w-full bg-amber-50 border border-amber-200 rounded-lg py-1.5 px-3 font-bold text-amber-900 font-mono focus:outline-hidden focus:border-amber-600 focus:bg-white"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-[9px] font-bold text-amber-700 uppercase">7. Account Asset AA (Col G)</label>
                <input
                  type="text"
                  value={editingOption2Item.data.assetNumber || ''}
                  onChange={e => setEditingOption2Item({ ...editingOption2Item, data: { ...editingOption2Item.data, assetNumber: e.target.value } })}
                  className="w-full bg-amber-50 border border-amber-200 rounded-lg py-1.5 px-3 font-bold text-amber-900 font-mono focus:outline-hidden focus:border-amber-600 focus:bg-white"
                />
              </div>

              {((detectedCsvOrigin && detectedCsvOrigin.origin !== 'ZPMC001') ||
                isZmme020Method(editingOption2Item.data.registrationMethod)) ? (
                <div className="sm:col-span-2 bg-teal-50/50 border border-teal-200 rounded-xl p-2.5">
                  <SapBrandModelPicker
                    brand={editingOption2Item.data.manufacturer || ''}
                    model={editingOption2Item.data.model || ''}
                    brandLabel="8. Product Brand / Manufacturer (SAP Library - Col M)"
                    modelLabel="Model (SAP Library - Col N)"
                    brandError={evaluateZmme020RowValidation({ ...editingOption2Item.data, registrationMethod: REG_METHOD_ZMME020 }).brandError}
                    modelError={evaluateZmme020RowValidation({ ...editingOption2Item.data, registrationMethod: REG_METHOD_ZMME020 }).modelError}
                    onBrandChange={(newBrand, autoModel) =>
                      setEditingOption2Item({
                        ...editingOption2Item,
                        data: {
                          ...editingOption2Item.data,
                          manufacturer: newBrand,
                          model: autoModel !== undefined ? autoModel : editingOption2Item.data.model
                        }
                      })
                    }
                    onModelChange={(newModel) =>
                      setEditingOption2Item({
                        ...editingOption2Item,
                        data: { ...editingOption2Item.data, model: newModel }
                      })
                    }
                  />
                </div>
              ) : (
                <div className="flex flex-col gap-1">
                  <label className="text-[9px] font-bold text-gray-400 uppercase">8. Manufacturer (Col M)</label>
                  <input
                    type="text"
                    value={editingOption2Item.data.manufacturer || ''}
                    onChange={e => setEditingOption2Item({ ...editingOption2Item, data: { ...editingOption2Item.data, manufacturer: e.target.value } })}
                    className="w-full bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-3 font-semibold text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white"
                  />
                </div>
              )}

              <div className="flex flex-col gap-1">
                <label className="text-[9px] font-bold text-gray-400 uppercase">9. Substation Name (Col R)</label>
                <input
                  type="text"
                  value={editingOption2Item.data.substationName || ''}
                  onChange={e => setEditingOption2Item({ ...editingOption2Item, data: { ...editingOption2Item.data, substationName: e.target.value } })}
                  className="w-full bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-3 font-semibold text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-[9px] font-bold text-gray-400 uppercase">10. Location Type (Col E)</label>
                <input
                  type="text"
                  value={editingOption2Item.data.locationType || ''}
                  onChange={e => setEditingOption2Item({ ...editingOption2Item, data: { ...editingOption2Item.data, locationType: e.target.value } })}
                  className="w-full bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-3 font-semibold text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-[9px] font-bold text-emerald-600 uppercase">11. Asset Value (Col AD)</label>
                <input
                  type="text"
                  value={editingOption2Item.data.assetValue || ''}
                  onChange={e => setEditingOption2Item({ ...editingOption2Item, data: { ...editingOption2Item.data, assetValue: e.target.value } })}
                  placeholder="e.g. 2,500,000 THB"
                  className="w-full bg-emerald-50/50 border border-emerald-200 rounded-lg py-1.5 px-3 font-semibold text-gray-700 focus:outline-hidden focus:border-emerald-600 focus:bg-white"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-[9px] font-bold text-blue-600 uppercase">12. QR Document URL (Col AF)</label>
                <input
                  type="text"
                  value={editingOption2Item.data.qrDocument || ''}
                  onChange={e => setEditingOption2Item({ ...editingOption2Item, data: { ...editingOption2Item.data, qrDocument: e.target.value } })}
                  placeholder="e.g. https://drive.google.com/..."
                  className="w-full bg-blue-50/50 border border-blue-200 rounded-lg py-1.5 px-3 font-semibold text-gray-700 focus:outline-hidden focus:border-blue-600 focus:bg-white"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-[9px] font-bold text-purple-700 uppercase">13. Phase (Col AI)</label>
                <select
                  value={editingOption2Item.data.phase || ''}
                  onChange={e => setEditingOption2Item({ ...editingOption2Item, data: { ...editingOption2Item.data, phase: e.target.value } })}
                  className="w-full bg-purple-50/50 border border-purple-200 rounded-lg py-1.5 px-3 font-semibold text-purple-900 focus:outline-hidden focus:border-purple-600 focus:bg-white"
                >
                  <option value="">-- Select Phase --</option>
                  {PHASE_OPTIONS.map(p => (
                    <option key={p} value={p}>{p}</option>
                  ))}
                </select>
              </div>

              {((detectedCsvOrigin && detectedCsvOrigin.origin !== 'ZPMC001') ||
                isZmme020Method(editingOption2Item.data.registrationMethod)) && (
                <div className="sm:col-span-2 mt-2 bg-teal-50/60 border border-teal-200 rounded-2xl p-3.5 space-y-3">
                  <div className="flex items-center justify-between border-b border-teal-200/80 pb-2">
                    <span className="text-[10px] font-black uppercase tracking-wider text-teal-900">
                      ZMME020 SerData & Warranty Fields (Cols AJ–AR)
                    </span>
                    <span className="text-[9px] font-mono font-bold bg-teal-700 text-white px-2 py-0.5 rounded">
                      {REG_METHOD_ZMME020}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div className="flex flex-col gap-1">
                      <label className="text-[9px] font-bold text-teal-800 uppercase">Material Code (Col AK) *</label>
                      <input
                        type="text"
                        value={editingOption2Item.data.materialCode || ''}
                        onChange={e => setEditingOption2Item({ ...editingOption2Item, data: { ...editingOption2Item.data, materialCode: e.target.value } })}
                        className="w-full bg-white border border-teal-300 rounded-lg py-1.5 px-3 font-mono font-semibold text-gray-800 focus:outline-hidden focus:border-teal-600"
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-[9px] font-bold text-teal-800 uppercase">Batch (Col AL)</label>
                      <input
                        type="text"
                        value={editingOption2Item.data.batch || ''}
                        onChange={e => setEditingOption2Item({ ...editingOption2Item, data: { ...editingOption2Item.data, batch: e.target.value } })}
                        className="w-full bg-white border border-teal-200 rounded-lg py-1.5 px-3 font-mono font-semibold text-gray-800 focus:outline-hidden focus:border-teal-600"
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-[9px] font-bold text-teal-800 uppercase">PO Number (Col AM)</label>
                      <input
                        type="text"
                        value={editingOption2Item.data.poNumber || ''}
                        onChange={e => setEditingOption2Item({ ...editingOption2Item, data: { ...editingOption2Item.data, poNumber: e.target.value } })}
                        className="w-full bg-white border border-teal-200 rounded-lg py-1.5 px-3 font-mono font-semibold text-gray-800 focus:outline-hidden focus:border-teal-600"
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-[9px] font-bold text-teal-800 uppercase">PO Item (Col AN)</label>
                      <input
                        type="text"
                        value={editingOption2Item.data.poItem || ''}
                        onChange={e => setEditingOption2Item({ ...editingOption2Item, data: { ...editingOption2Item.data, poItem: e.target.value } })}
                        className="w-full bg-white border border-teal-200 rounded-lg py-1.5 px-3 font-mono font-semibold text-gray-800 focus:outline-hidden focus:border-teal-600"
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-[9px] font-bold text-teal-800 uppercase">Maintenance Area (Col AO)</label>
                      <input
                        type="text"
                        value={editingOption2Item.data.maintenanceArea || ''}
                        onChange={e => setEditingOption2Item({ ...editingOption2Item, data: { ...editingOption2Item.data, maintenanceArea: e.target.value } })}
                        className="w-full bg-white border border-teal-200 rounded-lg py-1.5 px-3 font-mono font-semibold text-gray-800 focus:outline-hidden focus:border-teal-600"
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-[9px] font-bold text-teal-800 uppercase">Warranty Update Indicator (Col AP)</label>
                      <select
                        value={editingOption2Item.data.warrantyUpdateIndicator || ''}
                        onChange={e => setEditingOption2Item({ ...editingOption2Item, data: { ...editingOption2Item.data, warrantyUpdateIndicator: e.target.value } })}
                        className="w-full bg-white border border-teal-200 rounded-lg py-1.5 px-3 font-mono font-semibold text-gray-800 focus:outline-hidden focus:border-teal-600"
                      >
                        <option value="">Blank (Standard)</option>
                        <option value="X">X (Update Warranty)</option>
                      </select>
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-[9px] font-bold text-teal-800 uppercase">Warranty Start Date (Col AQ)</label>
                      <input
                        type="text"
                        value={editingOption2Item.data.warrantyStartDate || ''}
                        onChange={e => setEditingOption2Item({ ...editingOption2Item, data: { ...editingOption2Item.data, warrantyStartDate: e.target.value } })}
                        className="w-full bg-white border border-teal-200 rounded-lg py-1.5 px-3 font-mono tabular-nums font-semibold text-gray-800 focus:outline-hidden focus:border-teal-600"
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-[9px] font-bold text-teal-800 uppercase">Warranty End Date (Col AR)</label>
                      <input
                        type="text"
                        value={editingOption2Item.data.warrantyEndDate || ''}
                        onChange={e => setEditingOption2Item({ ...editingOption2Item, data: { ...editingOption2Item.data, warrantyEndDate: e.target.value } })}
                        className="w-full bg-white border border-teal-200 rounded-lg py-1.5 px-3 font-mono tabular-nums font-semibold text-gray-800 focus:outline-hidden focus:border-teal-600"
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="flex gap-2 pt-2 border-t border-gray-100">
              <button
                onClick={() => setEditingOption2Item(null)}
                className="flex-1 bg-gray-100 hover:bg-gray-200 text-gray-700 text-[11px] font-bold py-2.5 px-3 rounded-xl transition-all cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  const updated = [...option2ReviewList];
                  updated[editingOption2Item.index] = {
                    ...editingOption2Item.data,
                    country: normalizeCountryToFullName(editingOption2Item.data.country)
                  };
                  setOption2ReviewList(updated);
                  setEditingOption2Item(null);
                }}
                className="flex-1 bg-purple-900 hover:bg-purple-800 text-white text-[11px] font-bold py-2.5 px-3 rounded-xl transition-all cursor-pointer flex items-center justify-center gap-1.5 shadow-sm"
              >
                <Save className="w-3.5 h-3.5 text-yellow-400" />
                Save Changes
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Popup Modal for CSV & SAP Text Document Download Confirmation */}
      {showCsvModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-50 p-4 animate-in fade-in duration-200">
          <div className="bg-white rounded-3xl p-6 max-w-lg w-full border border-purple-100 shadow-2xl space-y-5 relative">
            <button 
              onClick={() => setShowCsvModal(false)} 
              className="absolute top-4 right-4 text-gray-400 hover:text-gray-600 p-1.5 rounded-full hover:bg-gray-100 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>

            {(() => {
              const exportZmmeMode =
                isZmme020Active ||
                (selectedCsvOption === 2 && Boolean(detectedCsvOrigin && detectedCsvOrigin.origin !== 'ZPMC001'));
              return (
                <>
                  <div className="flex items-center gap-3.5 border-b border-gray-100 pb-4">
                    <div className={`p-3 rounded-2xl shrink-0 ${exportZmmeMode ? 'bg-teal-50 text-teal-700' : 'bg-purple-50 text-purple-700'}`}>
                      <FileSpreadsheet className={`w-7 h-7 ${exportZmmeMode ? 'text-teal-700' : 'text-purple-700'}`} />
                    </div>
                    <div>
                      <span className={`text-[10px] font-black uppercase tracking-wider block ${exportZmmeMode ? 'text-teal-700' : 'text-purple-700'}`}>
                        {exportZmmeMode ? 'ZMME020 (With SerData) Export' : 'ZPMC001 (No SerData) Export'}{' '}
                        {selectedCsvOption === 2 ? '• Option 2 Update' : '• Option 1 Registration'}
                      </span>
                      <h3 className="text-base font-black text-gray-900 leading-tight">
                        Download Export Files (CSV & SAP .txt)?
                      </h3>
                    </div>
                  </div>

                  <p className="text-xs text-gray-600 leading-relaxed">
                    {exportZmmeMode
                      ? 'Generates the updated 42-column ZMME020 CSV and headerless Windows-874 ANSI SAP upload .txt (all 39-col S rows stacked before all C rows, YYYYMMDD dates, 1-year warranty) before saving Columns A–AR to Google Sheets.'
                      : 'You can download the updated PEA numbers in both Excel CSV format and UTF-8 encoded text document (.txt) for direct SAP ZPMC001 import before committing to the database.'}
                  </p>
                </>
              );
            })()}

            <div className="bg-purple-50/70 p-3 rounded-2xl border border-purple-100 text-xs text-purple-900 font-semibold flex items-center justify-between">
              <span>{selectedCsvOption === 2 ? 'Assets ready for update:' : 'Assets ready for registration:'}</span>
              <span className="bg-purple-900 text-white font-black text-xs px-2.5 py-0.5 rounded-full">
                {selectedCsvOption === 2 
                  ? `${option2ReviewList.length > 0 ? option2ReviewList.length : (csvParsedRows.length > 1 ? csvParsedRows.length - 1 : 0)} Records`
                  : `${option1ReviewList.length} Records`}
              </span>
            </div>

            <div className="space-y-2 pt-1">
              <button
                onClick={() => {
                  setShowCsvModal(false);
                  if (selectedCsvOption === 2) {
                    commitOption2Assets('both');
                  } else {
                    commitOption1Assets('both');
                  }
                }}
                className="w-full bg-purple-900 hover:bg-purple-800 text-white py-3 px-4 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-2 cursor-pointer shadow-md hover:shadow-lg"
              >
                <Download className="w-4 h-4 text-yellow-400" />
                Download Both (CSV + SAP .txt) & {selectedCsvOption === 2 ? 'Update' : 'Register'}
              </button>

              <div className="grid grid-cols-2 gap-2">
                <button
                  onClick={() => {
                    setShowCsvModal(false);
                    if (selectedCsvOption === 2) {
                      commitOption2Assets('csv');
                    } else {
                      commitOption1Assets('csv');
                    }
                  }}
                  className="bg-purple-50 hover:bg-purple-100 text-purple-900 border border-purple-200 py-2.5 px-3 rounded-xl text-[11px] font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-purple-700 shrink-0" />
                  CSV Only
                </button>

                <button
                  onClick={() => {
                    setShowCsvModal(false);
                    if (selectedCsvOption === 2) {
                      commitOption2Assets('txt');
                    } else {
                      commitOption1Assets('txt');
                    }
                  }}
                  className="bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-200 py-2.5 px-3 rounded-xl text-[11px] font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                  SAP .txt Only
                </button>
              </div>

              <button
                onClick={() => {
                  setShowCsvModal(false);
                  if (selectedCsvOption === 2) {
                    commitOption2Assets('none');
                  } else {
                    commitOption1Assets('none');
                  }
                }}
                className="w-full bg-gray-100 hover:bg-gray-200 text-gray-800 py-2.5 px-4 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-2 cursor-pointer"
              >
                <CheckCircle className="w-4 h-4 text-gray-600" />
                No Download, Just {selectedCsvOption === 2 ? 'Update' : 'Register'}
              </button>

              <button
                onClick={() => setShowCsvModal(false)}
                className="w-full text-gray-400 hover:text-gray-600 text-xs font-bold py-1 transition-colors cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Loading Modal overlay during Option 2 (ADS/AA update) processing */}
      {isProcessingOption2 && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-md flex items-center justify-center z-[100] p-4 animate-in fade-in duration-200">
          <div className="bg-white rounded-3xl p-6 max-w-sm w-full border border-purple-100 shadow-2xl space-y-5 text-center relative overflow-hidden">
            {/* Top decorative gradient or accent */}
            <div className="absolute top-0 left-0 right-0 h-1.5 bg-gradient-to-r from-purple-500 to-indigo-600" />
            
            <div className="flex flex-col items-center justify-center space-y-4 pt-2">
              <div className="relative flex items-center justify-center">
                {/* Outer spinning ring */}
                <div className="absolute w-16 h-16 rounded-full border-4 border-purple-100 border-t-purple-600 animate-spin" />
                {/* Inner pulsing indicator */}
                <div className="w-10 h-10 rounded-full bg-purple-50 flex items-center justify-center text-purple-600 animate-pulse">
                  <Loader2 className="w-6 h-6 animate-spin duration-3000" />
                </div>
              </div>
              
              <div>
                <h3 className="text-base font-black text-gray-900 leading-tight">
                  Updating ADS & AA Numbers
                </h3>
                <p className="text-xs text-gray-500 mt-1">
                  Please wait while the regional spreadsheets are updated.
                </p>
              </div>
            </div>

            {/* Custom Progress Bar */}
            {option2TotalToUpdate > 0 && (
              <div className="space-y-2">
                <div className="w-full bg-gray-100 rounded-full h-2 overflow-hidden">
                  <div 
                    className="bg-purple-600 h-full transition-all duration-300 rounded-full"
                    style={{ width: `${(option2CurrentIndex / option2TotalToUpdate) * 100}%` }}
                  />
                </div>
                
                <div className="flex justify-between items-center text-[10px] font-bold text-gray-500">
                  <span>Progress</span>
                  <span className="text-purple-700">
                    {option2CurrentIndex} / {option2TotalToUpdate} ({Math.round((option2CurrentIndex / option2TotalToUpdate) * 100)}%)
                  </span>
                </div>
              </div>
            )}

            {/* Current item and notice */}
            <div className="bg-purple-50/70 p-3.5 rounded-2xl border border-purple-100 text-xs space-y-1.5">
              {option2CurrentPea ? (
                <div className="flex justify-between items-center text-purple-950 font-medium">
                  <span>Processing PEA:</span>
                  <span className="font-mono bg-white px-2 py-0.5 rounded-md border border-purple-100 font-bold text-[11px]">
                    {option2CurrentPea}
                  </span>
                </div>
              ) : (
                <div className="text-purple-900 font-semibold text-center">
                  Initializing Connection...
                </div>
              )}
            </div>

            <div className="text-[10px] leading-relaxed text-amber-600 bg-amber-50 rounded-xl p-2.5 border border-amber-100 font-medium flex items-start gap-1.5 text-left">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>
                <strong>Warning:</strong> Do not close this browser window or refresh the page. Google Sheets requests must finish completely to avoid data mismatch.
              </span>
            </div>
          </div>
        </div>
      )}

      {/* CSV Upload Duplicate Conflict Modal */}
      <CsvDuplicateConflictModal
        isOpen={showDuplicateConflictModal}
        conflicts={csvDuplicateConflicts}
        onClose={() => {
          setShowDuplicateConflictModal(false);
          setCsvDuplicateConflicts([]);
        }}
      />

      {/* Registration Progress Percent Modal */}
      <RegistrationProgressModal
        isOpen={progressModal.isOpen}
        title={progressModal.title}
        currentStepMessage={progressModal.stepMessage}
        progressPercent={progressModal.percent}
        isError={progressModal.isError}
        errorMessage={progressModal.errorMessage}
        isComplete={progressModal.isComplete}
        totalItems={progressModal.totalItems}
        currentItemIndex={progressModal.currentItemIndex}
        currentItemName={progressModal.currentItemName}
        actionButtonText={progressModal.actionButtonText}
        onAction={progressModal.onAction}
        onClose={() => {
          if (progressModal.onAction) {
            progressModal.onAction();
          } else {
            setProgressModal(prev => ({ ...prev, isOpen: false }));
          }
        }}
      />

      {/* IMPORT OPTION SELECTOR POP-UP MODAL (Triggers immediately after file upload) */}
      {showImportOptionModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center z-55 p-4 animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl p-6 max-w-lg w-full border border-purple-100 shadow-2xl space-y-5 animate-in zoom-in-95 duration-150 relative">
            {/* Modal Header */}
            <div className="flex items-start justify-between border-b border-gray-100 pb-3">
              <div>
                <span className="text-xs font-black text-purple-900 uppercase tracking-wider block">
                  Select Import Option:
                </span>
                <p className="text-xs text-gray-500 mt-0.5">
                  Choose how you want to process the uploaded CSV file
                </p>
              </div>
              <button
                type="button"
                onClick={handleExitScenarioUpload}
                className="text-gray-400 hover:text-gray-600 p-1.5 rounded-xl hover:bg-gray-100 transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* File Info Chip */}
            {csvFileObj && (
              <div className="flex items-center justify-between bg-purple-50/70 border border-purple-100 rounded-2xl px-3.5 py-2 text-xs">
                <div className="flex items-center gap-2 text-purple-950 font-bold truncate max-w-[280px]">
                  <FileSpreadsheet className="w-4 h-4 text-purple-700 shrink-0" />
                  <span className="truncate">{csvFileObj.name}</span>
                </div>
                <span className="bg-emerald-100 text-emerald-900 font-black text-[11px] px-2.5 py-0.5 rounded-full shrink-0 border border-emerald-200">
                  {savedDataRowsForAutoResolve.length} Assets Detected
                </span>
              </div>
            )}

            {/* Alert banner if Option 1 is locked due to cross-check */}
            {isOption1Locked && (
              <div className="bg-amber-50 border border-amber-300 rounded-2xl p-3 text-xs text-amber-950 flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <span className="font-extrabold text-amber-950 block">Registered Asset with Column Differences Detected</span>
                  <p className="text-amber-900 text-[11px] leading-relaxed font-medium">
                    All 3 numbers (PEA, ADS, AA) already exist in the database, but differences were found in other column(s).
                    <strong> Option 2 has been automatically selected</strong>. Option 1 is locked.
                  </p>
                </div>
              </div>
            )}

            {/* Option Cards */}
            <div className="grid grid-cols-1 gap-3">
              {/* Option 1 */}
              <button
                type="button"
                onClick={handleChooseOption1FromModal}
                disabled={isOption1Locked}
                className={`p-4 rounded-2xl text-left border-2 transition-all ${
                  isOption1Locked
                    ? 'border-dashed border-gray-300 bg-gray-100/90 text-gray-400 cursor-not-allowed opacity-80'
                    : 'border-purple-200 bg-white hover:bg-purple-50/60 hover:border-purple-400 text-purple-950 cursor-pointer group shadow-xs'
                }`}
              >
                <div className="text-sm font-black flex items-center justify-between">
                  <span className={isOption1Locked ? 'text-gray-400 font-bold' : 'text-purple-950 group-hover:text-purple-900'}>
                    Option 1: New Asset Registration
                  </span>
                  {isOption1Locked ? (
                    <span className="bg-red-100 text-red-700 text-[10px] font-black uppercase px-2 py-0.5 rounded-md flex items-center gap-1 border border-red-200">
                      <Lock className="w-3 h-3 text-red-600" /> Locked
                    </span>
                  ) : (
                    <div className="p-1 rounded-full border border-purple-300 text-purple-700 group-hover:bg-purple-200 transition-colors">
                      <PlusCircle className="w-4 h-4" />
                    </div>
                  )}
                </div>
                <p className={`text-xs mt-1 font-medium ${isOption1Locked ? 'text-gray-400' : 'text-purple-900/80'}`}>
                  {isOption1Locked
                    ? 'Option 1 locked: All 3 numbers (PEA, ADS, AA) already exist in database with changes detected in other column(s). User cannot select this option.'
                    : 'Generates PEA numbers, leaves ADS & AA blank for review'}
                </p>
              </button>

              {/* Option 2 */}
              <button
                type="button"
                onClick={handleChooseOption2FromModal}
                className={`p-4 rounded-2xl text-left transition-all cursor-pointer group shadow-md ${
                  isOption1Locked
                    ? 'bg-purple-900 hover:bg-purple-800 text-white ring-4 ring-purple-300 border-2 border-purple-400'
                    : 'bg-purple-900 hover:bg-purple-800 text-white'
                }`}
              >
                <div className="text-sm font-black flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span>Option 2: Update ADS & AA</span>
                    {isOption1Locked && (
                      <span className="bg-emerald-400 text-emerald-950 text-[10px] font-black uppercase px-2 py-0.5 rounded-md flex items-center gap-1 shadow-xs">
                        <CheckCircle className="w-3 h-3 text-emerald-950" /> Automatically Selected
                      </span>
                    )}
                  </div>
                  <div className="p-1 rounded-full border border-purple-700 bg-purple-800 text-purple-100 group-hover:text-white transition-colors">
                    <Edit className="w-4 h-4" />
                  </div>
                </div>
                <p className="text-xs text-purple-200 mt-1 font-medium">
                  Updates Equipment Number ADS & Account Asset (AA) and changed column attributes via Column J PEA check
                </p>
              </button>
            </div>

            {/* Bottom action buttons */}
            <div className="pt-2 border-t border-gray-100 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={handleExitScenarioUpload}
                className="px-4 py-2 text-xs font-bold text-gray-500 hover:text-gray-800 hover:bg-gray-100 rounded-xl transition-all cursor-pointer"
              >
                Cancel & Clear File
              </button>
              {isOption1Locked && (
                <button
                  type="button"
                  onClick={handleChooseOption2FromModal}
                  className="px-4 py-2 text-xs font-bold text-white bg-purple-700 hover:bg-purple-800 rounded-xl transition-all cursor-pointer flex items-center gap-1.5 shadow-sm"
                >
                  <Edit className="w-3.5 h-3.5" />
                  <span>Proceed with Option 2</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* SCENARIO 2 EXIT MODAL */}
      {showScenario2ExitModal && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center z-55 p-4 animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl p-6 max-w-lg w-full border border-amber-200 shadow-2xl space-y-5 animate-in zoom-in-95 duration-150">
            <div className="flex items-start gap-3.5">
              <div className="p-3 bg-amber-50 text-amber-600 rounded-2xl shrink-0">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span className="bg-amber-100 text-amber-800 text-xs font-black uppercase px-2 py-0.5 rounded-md">
                    Upload Exited
                  </span>
                  <h3 className="text-base md:text-lg font-black text-gray-900">Upload Process Exited</h3>
                </div>
                <p className="text-xs md:text-sm text-gray-600">
                  Duplicated PEA number found with existing ADS/AA numbers and no column differences.
                </p>
              </div>
            </div>

            <div className="bg-amber-50/60 border border-amber-200/80 rounded-2xl p-4 space-y-3 text-xs md:text-sm">
              <p className="text-amber-950 leading-relaxed font-medium">
                The PEA number(s) in your uploaded CSV file already exist in the database (across all 12 regional Google Sheets):
              </p>
              <ul className="list-disc pl-5 space-y-1.5 text-amber-900 text-xs">
                <li>
                  Both the uploaded CSV and the database have <strong>existing ADS & AA numbers</strong> (matching values).
                </li>
                <li>
                  The cross-check between the uploaded CSV file and database <strong>found no change across all columns</strong>.
                </li>
              </ul>
              <p className="text-xs font-semibold text-amber-950 pt-1">
                Using the original data from database. The uploading process has exited automatically.
              </p>

              {scenario2ExitRows.length > 0 && (
                <div className="mt-2 pt-2 border-t border-amber-200 max-h-48 overflow-y-auto space-y-1.5">
                  <span className="text-[11px] font-bold text-amber-800 uppercase tracking-wider block">
                    Existing Matched Records ({scenario2ExitRows.length}):
                  </span>
                  {scenario2ExitRows.map((r, i) => (
                    <div key={i} className="flex justify-between items-center text-xs bg-white/80 p-2.5 rounded-xl border border-amber-100">
                      <div className="flex flex-col">
                        <span className="font-mono font-bold text-amber-950">PEA: {r.peaNumber}</span>
                        <span className="text-[11px] text-amber-800 font-medium">
                          {r.exitReason || (r.csvAds ? `ADS: ${r.csvAds} • AA: ${r.csvAa}` : 'Empty ADS/AA on both')}
                        </span>
                      </div>
                      <span className="text-gray-600 text-[11px] font-medium text-right">
                        {r.existingAsset?.city || 'Regional'} • {r.existingAsset?.substationName || 'Substation'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <button
              onClick={() => {
                setShowScenario2ExitModal(false);
                setScenario2ExitRows([]);
              }}
              className="w-full bg-gray-900 hover:bg-gray-800 text-white text-sm font-bold py-3 px-4 rounded-xl transition-all cursor-pointer shadow-md"
            >
              OK / Close
            </button>
          </div>
        </div>
      )}

      {/* SCENARIO 1 & 3 RESOLUTION MODAL */}
      {showScenarioResolutionModal && scenarioAnalysisData && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center z-55 p-3 md:p-6 animate-in fade-in duration-150 overflow-y-auto">
          <div className="bg-white rounded-3xl p-5 md:p-6 max-w-4xl w-full border border-purple-100 shadow-2xl space-y-4 animate-in zoom-in-95 duration-150 my-auto">
            {/* Header */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-gray-100 pb-3.5">
              <div className="flex items-start gap-3">
                <div className="p-2.5 bg-purple-100 text-purple-800 rounded-xl shrink-0">
                  <Database className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-base md:text-lg font-black text-gray-900">
                      Asset Registration & Cross-Check Review
                    </h3>
                  </div>
                  <p className="text-xs md:text-sm text-gray-500">
                    Review PEA duplicate records & ADS/AA cross-check results across regional Google Sheets
                  </p>
                </div>
              </div>

              {/* Status Badges */}
              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                {scenarioAnalysisData.scenarioDiffAdsAaRows.length > 0 && (
                  <span className="bg-amber-100 text-amber-900 border border-amber-300 text-xs font-black px-2.5 py-1 rounded-lg flex items-center gap-1 shadow-xs">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                    Different ADS/AA: {scenarioAnalysisData.scenarioDiffAdsAaRows.length}
                  </span>
                )}
                {scenarioAnalysisData.scenario1Rows.length > 0 && (
                  <span className="bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-extrabold px-2.5 py-1 rounded-lg flex items-center gap-1">
                    <CheckCircle className="w-3.5 h-3.5 text-emerald-600" />
                    New SAP ADS/AA: {scenarioAnalysisData.scenario1Rows.length}
                  </span>
                )}
                {scenarioAnalysisData.scenario3Rows.some(r => !r.hasAdsAaConflict) && (
                  <span className="bg-blue-100 text-blue-800 border border-blue-200 text-xs font-extrabold px-2.5 py-1 rounded-lg flex items-center gap-1">
                    <Sparkles className="w-3.5 h-3.5 text-blue-600" />
                    Attribute Changes: {scenarioAnalysisData.scenario3Rows.filter(r => !r.hasAdsAaConflict).length}
                  </span>
                )}
                {scenarioAnalysisData.scenario2Rows.length > 0 && (
                  <span className="bg-gray-100 text-gray-700 border border-gray-200 text-xs font-bold px-2 py-1 rounded-lg">
                    {scenarioAnalysisData.scenario2Rows.length} Identical (Skipped)
                  </span>
                )}
                {scenarioAnalysisData.uniquePeaRows.length > 0 && (
                  <span className="bg-purple-100 text-purple-800 border border-purple-200 text-xs font-extrabold px-2.5 py-1 rounded-lg">
                    {scenarioAnalysisData.uniquePeaRows.length} Unique PEA (New)
                  </span>
                )}
              </div>
            </div>

            {/* Scenario Description & Global Choice Banner */}
            <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 md:p-4 space-y-3">
              <div className="text-xs md:text-sm text-slate-800 space-y-2 leading-relaxed">
                <div className="bg-slate-100 border border-slate-300 rounded-xl p-3 text-xs text-slate-900 flex items-start gap-2.5">
                  <ShieldCheck className="w-5 h-5 text-slate-700 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <div className="font-extrabold text-sm text-slate-950">
                      Permanent Identifiers Retained (PEA, ADS & AA)
                    </div>
                    <p className="text-slate-700 leading-relaxed text-xs">
                      PEA Number, Equipment Number (ADS), and Account Asset Number (AA) are fixed identifiers and <strong>cannot be changed</strong>. Only differences in the other data column(s) below can be updated.
                    </p>
                  </div>
                </div>

                {scenarioAnalysisData.scenario1Rows.length > 0 && (
                  <p className="flex items-center gap-1.5 text-emerald-900 font-semibold">
                    <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>
                      <strong>New SAP Identifiers:</strong> Uploaded CSV contains SAP Equipment Number (ADS) & Account Asset Number (AA) for database records that are currently empty.
                    </span>
                  </p>
                )}

                {(scenarioAnalysisData.scenario1Rows.some(r => r.otherColumnsChanged) || scenarioAnalysisData.scenario3Rows.length > 0) && (
                  <p className="flex items-center gap-1.5 text-blue-900 font-semibold">
                    <Sparkles className="w-4 h-4 text-blue-600 shrink-0" />
                    <span>
                      Choose your preferred values for changed fields below (individually or using the quick action buttons):
                    </span>
                  </p>
                )}
              </div>

              {/* Global Decision Buttons */}
              {(scenarioAnalysisData.scenario1Rows.some(r => r.otherColumnsChanged) || scenarioAnalysisData.scenario3Rows.length > 0) && (
                <div className="flex flex-col sm:flex-row gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => handleSetAllScenarioChoices('new_values')}
                    className={`flex-1 text-xs md:text-sm font-bold py-2.5 px-3 rounded-xl border transition-all cursor-pointer flex items-center justify-center gap-2 ${
                      scenarioGlobalChoice === 'new_values'
                        ? 'bg-blue-700 text-white border-blue-800 shadow-sm'
                        : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-100'
                    }`}
                  >
                    <CheckCircle className="w-4 h-4" />
                    Change to New Values (from CSV)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSetAllScenarioChoices('keep_existing')}
                    className={`flex-1 text-xs md:text-sm font-bold py-2.5 px-3 rounded-xl border transition-all cursor-pointer flex items-center justify-center gap-2 ${
                      scenarioGlobalChoice === 'keep_existing'
                        ? 'bg-slate-700 text-white border-slate-800 shadow-sm'
                        : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-100'
                    }`}
                  >
                    <ShieldCheck className="w-4 h-4" />
                    Use Original Numbers & Values (from Database)
                  </button>
                </div>
              )}
            </div>

            {/* List of Affected Assets */}
            <div className="max-h-[380px] overflow-y-auto space-y-3 pr-1">
              {[...scenarioAnalysisData.scenario1Rows, ...scenarioAnalysisData.scenario3Rows].map((item, itemIdx) => {
                const isScenario1 = item.scenario === 1;

                return (
                  <div
                    key={itemIdx}
                    className={`border rounded-2xl p-3.5 space-y-2.5 bg-white shadow-xs ${
                      isScenario1
                        ? 'border-emerald-200'
                        : 'border-gray-200'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 pb-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        {isScenario1 ? (
                          <span className="bg-emerald-100 text-emerald-800 border border-emerald-300 text-xs font-black uppercase px-2 py-0.5 rounded-md flex items-center gap-1">
                            <CheckCircle className="w-3.5 h-3.5 text-emerald-600" />
                            New SAP ADS & AA
                          </span>
                        ) : (
                          <span className="bg-blue-100 text-blue-800 border border-blue-200 text-xs font-black uppercase px-2 py-0.5 rounded-md flex items-center gap-1">
                            <Sparkles className="w-3.5 h-3.5 text-blue-600" />
                            Column Differences
                          </span>
                        )}
                        <span className="font-mono font-bold text-gray-900 text-sm">
                          PEA: {item.peaNumber}
                        </span>
                        <span className="text-xs text-gray-500 font-medium">
                          (CSV Row #{item.rowNum})
                        </span>
                        <span className="font-mono text-xs text-gray-600 bg-gray-100 border border-gray-200 px-2 py-0.5 rounded-md">
                          ADS: {item.existingAsset?.assetNumber || '-'} • AA: {item.existingAsset?.adsNumber || '-'}
                        </span>
                        <span className="text-[10px] font-bold text-slate-500 bg-slate-100 border border-slate-200 px-1.5 py-0.5 rounded uppercase">
                          PEA/ADS/AA Locked
                        </span>
                      </div>
                      <div className="text-xs text-gray-600 font-medium">
                        {item.existingAsset?.city || 'Regional'} • {item.existingAsset?.substationName || 'Unknown Substation'}
                      </div>
                    </div>

                    {/* Scenario 1 SAP ADS/AA display */}
                    {isScenario1 && (
                      <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-2.5 flex flex-wrap items-center gap-3 text-xs">
                        <span className="font-bold text-emerald-950">SAP Identifiers to Copy:</span>
                        <span className="bg-white font-mono font-bold px-2 py-0.5 rounded border border-emerald-300 text-emerald-900">
                          ADS: {item.csvAds}
                        </span>
                        <span className="bg-white font-mono font-bold px-2 py-0.5 rounded border border-emerald-300 text-emerald-900">
                          AA: {item.csvAa}
                        </span>
                        <span className="text-emerald-700 text-[11px] font-medium ml-auto">
                          (Database ADS/AA is currently empty and will be updated)
                        </span>
                      </div>
                    )}

                    {/* Column Diffs Table */}
                    {item.columnDiffs.length > 0 ? (
                      <div className="space-y-1.5">
                        <span className="text-[11px] font-bold text-gray-500 uppercase tracking-wider block">
                          Differences ({item.columnDiffs.length} field{item.columnDiffs.length > 1 ? 's' : ''}):
                        </span>
                        <div className="overflow-x-auto border border-gray-200 rounded-xl">
                          <table className="w-full text-xs text-left">
                            <thead className="bg-gray-50 text-gray-600 border-b border-gray-200 font-bold">
                              <tr>
                                <th className="py-1.5 px-2.5">Field</th>
                                <th className="py-1.5 px-2.5">Database Value (Original)</th>
                                <th className="py-1.5 px-2.5">Uploaded CSV Value (New)</th>
                                <th className="py-1.5 px-2.5 text-center">Update Choice</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-100">
                              {item.columnDiffs.map((diff: any, dIdx: number) => (
                                <tr key={dIdx} className="hover:bg-slate-50/60">
                                  <td className="py-1.5 px-2.5 font-bold text-gray-800">
                                    <div className="flex items-center gap-1.5">
                                      {diff.isAdsAaField && (
                                        <span className="px-1.5 py-0.2 bg-amber-100 text-amber-800 text-[9.5px] font-black rounded uppercase">
                                          SAP ID
                                        </span>
                                      )}
                                      <span>{diff.label}</span>
                                    </div>
                                  </td>
                                  <td className="py-1.5 px-2.5 text-gray-500 line-through decoration-gray-400">
                                    {diff.dbVal || '<empty>'}
                                  </td>
                                  <td className="py-1.5 px-2.5 font-semibold text-blue-700 bg-blue-50/40">
                                    {diff.csvVal}
                                  </td>
                                  <td className="py-1.5 px-2.5 text-center">
                                    <div className="inline-flex rounded-lg p-0.5 bg-gray-100 border border-gray-200">
                                      <button
                                        type="button"
                                        onClick={() => handleToggleScenarioColumnDiffByRow(item.rowNum, dIdx, true)}
                                        className={`px-2.5 py-1 text-[10px] font-bold rounded-md transition-all cursor-pointer ${
                                          diff.useNewValue
                                            ? 'bg-blue-600 text-white shadow-xs'
                                            : 'text-gray-600 hover:text-gray-900'
                                        }`}
                                      >
                                        Change to New
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleToggleScenarioColumnDiffByRow(item.rowNum, dIdx, false)}
                                        className={`px-2.5 py-1 text-[10px] font-bold rounded-md transition-all cursor-pointer ${
                                          !diff.useNewValue
                                            ? 'bg-slate-700 text-white shadow-xs'
                                            : 'text-gray-600 hover:text-gray-900'
                                        }`}
                                      >
                                        Use Original
                                      </button>
                                    </div>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    ) : (
                      <div className="text-xs text-gray-500 bg-gray-50 p-2 rounded-xl">
                        ✓ All other columns match the database. Database values will be retained.
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Unique PEA note if present */}
            {scenarioAnalysisData.uniquePeaRows.length > 0 && (
              <div className="bg-purple-50 border border-purple-200 rounded-xl p-2.5 flex items-center gap-2 text-xs text-purple-900">
                <PlusCircle className="w-4 h-4 text-purple-600 shrink-0" />
                <span>
                  <strong>{scenarioAnalysisData.uniquePeaRows.length} Unique PEA records:</strong> After saving updates to existing records, you will automatically enter the normal New Asset Registration flow for the new assets.
                </span>
              </div>
            )}

            {/* Status message while saving */}
            {scenarioSaveStatusMsg && (
              <div className="text-xs font-semibold text-purple-800 bg-purple-50 p-2 rounded-xl flex items-center gap-2 animate-pulse">
                <Loader2 className="w-4 h-4 animate-spin text-purple-600" />
                {scenarioSaveStatusMsg}
              </div>
            )}

            {/* Action Buttons */}
            <div className="flex flex-col sm:flex-row items-center justify-between gap-2.5 pt-2 border-t border-gray-100">
              <button
                type="button"
                onClick={handleExitScenarioUpload}
                disabled={isSavingScenarioUpdates}
                className="w-full sm:w-auto px-4 py-2.5 text-xs md:text-sm font-bold text-gray-700 bg-gray-100 hover:bg-gray-200 border border-gray-300 hover:text-gray-900 rounded-xl transition-all cursor-pointer flex items-center justify-center gap-1.5"
              >
                <XCircle className="w-4 h-4 text-gray-500" />
                Exit Uploading Process (Use Original Data)
              </button>

              <button
                type="button"
                onClick={handleExecuteScenarioUpdates}
                disabled={isSavingScenarioUpdates}
                className="w-full sm:w-auto px-5 py-2.5 text-xs md:text-sm font-bold text-white bg-emerald-700 hover:bg-emerald-800 rounded-xl transition-all cursor-pointer shadow-md flex items-center justify-center gap-2"
              >
                {isSavingScenarioUpdates ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin text-white" />
                    Saving Updates to Database...
                  </>
                ) : (
                  <>
                    <CheckCircle className="w-4 h-4 text-emerald-200" />
                    Do Update on Changed Column(s)
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 1. EXACT REGISTERED MATCH MODAL */}
      {showExactMatchModal && exactMatchConflict && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center z-55 p-4 animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl p-6 max-w-lg w-full border border-red-100 shadow-2xl space-y-6 animate-in zoom-in-95 duration-150">
            <div className="flex items-start gap-4">
              <div className="p-3 bg-red-50 text-red-600 rounded-2xl shrink-0">
                <XCircle className="w-6 h-6" />
              </div>
              <div className="space-y-1.5">
                <h3 className="text-lg font-extrabold text-gray-900">The asset is already registered</h3>
                <p className="text-xs text-gray-500">
                  All 3 numbers (PEA Number, Equipment Number ADS, Account Asset Number AA) already exist in the database and comparison found no differences in any other columns.
                </p>
              </div>
            </div>

            <div className="bg-red-50/50 border border-red-100 rounded-2xl p-4.5 space-y-3.5 text-xs">
              <div className="grid grid-cols-2 gap-y-3 gap-x-4">
                <div>
                  <span className="block text-[10px] font-bold text-red-700 uppercase tracking-wider">Duplicate PEA Number</span>
                  <span className="font-mono font-bold text-gray-800">{exactMatchConflict.existingAsset?.peaNumber || 'N/A'}</span>
                </div>
                <div>
                  <span className="block text-[10px] font-bold text-red-700 uppercase tracking-wider">Equipment ID</span>
                  <span className="font-mono font-bold text-gray-800">{exactMatchConflict.existingAsset?.equipmentId || 'N/A'}</span>
                </div>
                <div>
                  <span className="block text-[10px] font-bold text-red-700 uppercase tracking-wider">Equipment Number (ADS)</span>
                  <span className="font-mono font-bold text-gray-800">{exactMatchConflict.existingAsset?.assetNumber || exactMatchConflict.existingAsset?.adsNumber || 'N/A'}</span>
                </div>
                <div>
                  <span className="block text-[10px] font-bold text-red-700 uppercase tracking-wider">Account Asset Number (AA)</span>
                  <span className="font-mono font-bold text-gray-800">{exactMatchConflict.existingAsset?.adsNumber || exactMatchConflict.existingAsset?.assetNumber || 'N/A'}</span>
                </div>
              </div>

              <div className="border-t border-red-100 pt-3 flex flex-col gap-1.5">
                <span className="text-[10px] font-bold text-red-700 uppercase tracking-wider">Current Database Location</span>
                <p className="font-semibold text-gray-700 leading-relaxed">
                  Located in <strong className="text-red-900 font-extrabold">{exactMatchConflict.existingAsset?.city || 'Regional'} ({getAssetArea(exactMatchConflict.existingAsset)})</strong> at <strong className="text-gray-900">{exactMatchConflict.existingAsset?.substationName || 'Unknown Substation'}</strong> (Row #{exactMatchConflict.rowNum} in CSV).
                </p>
                {exactMatchConflict.totalCount > 1 && (
                  <span className="text-[11px] font-bold text-red-800 bg-red-100/80 px-2.5 py-1 rounded-lg mt-1 w-fit">
                    Total identical records matching database: {exactMatchConflict.totalCount}
                  </span>
                )}
              </div>
            </div>

            <button
              onClick={() => {
                setShowExactMatchModal(false);
                setExactMatchConflict(null);
                handleExitScenarioUpload();
              }}
              className="w-full bg-gray-900 hover:bg-gray-800 text-white text-xs font-bold py-3 px-4 rounded-xl transition-all cursor-pointer shadow-md shadow-gray-900/10"
            >
              Close and Exit Uploading Process
            </button>
          </div>
        </div>
      )}

      {/* 2. PEA DUPLICATE OPTIONS CHOICE MODAL */}
      {showPeaDuplicateModal && peaDuplicateConflicts.length > 0 && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center z-55 p-4 animate-in fade-in duration-150">
          <div className={`bg-white rounded-3xl p-6 ${canUpdateAdsAaFromCsv ? 'max-w-2xl' : 'max-w-xl'} w-full border border-amber-100 shadow-2xl space-y-5 animate-in zoom-in-95 duration-150`}>
            <div className="flex items-start gap-4">
              <div className="p-3 bg-amber-50 text-amber-600 rounded-2xl shrink-0">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <div className="space-y-1.5">
                <h3 className="text-lg font-extrabold text-gray-900">Duplicate PEA Number Detected</h3>
                <p className="text-xs text-gray-500">
                  The system found {peaDuplicateConflicts.length} {peaDuplicateConflicts.length === 1 ? 'row' : 'rows'} with a PEA Number that already exists in the system database. Please select how to resolve this conflict.
                </p>
              </div>
            </div>

            <div className="max-h-48 overflow-y-auto border border-gray-100 rounded-2xl p-4 space-y-3 bg-slate-50/50">
              <span className="block text-[10px] font-bold text-slate-500 uppercase tracking-wider pb-1.5 border-b border-gray-100">Conflict Details</span>
              {peaDuplicateConflicts.slice(0, 5).map((conflict, idx) => (
                <div key={idx} className="flex justify-between items-start text-xs border-b border-gray-100/70 pb-2 last:border-b-0 last:pb-0">
                  <div className="space-y-1">
                    <div className="flex items-center gap-1.5">
                      <span className="font-semibold text-gray-700">CSV Row #{conflict.rowNum}:</span>{' '}
                      <span className="font-mono font-bold text-amber-600 bg-amber-50 border border-amber-100 px-1.5 py-0.5 rounded-md">{conflict.value}</span>
                    </div>
                    {(conflict.csvAds || conflict.csvAa) && (
                      <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                        {conflict.csvAds && (
                          <span className="bg-amber-100/90 text-amber-900 font-mono px-1.5 py-0.5 rounded border border-amber-200 font-bold">
                            SAP ADS: {conflict.csvAds}
                          </span>
                        )}
                        {conflict.csvAa && (
                          <span className="bg-blue-100/90 text-blue-900 font-mono px-1.5 py-0.5 rounded border border-blue-200 font-bold">
                            SAP AA: {conflict.csvAa}
                          </span>
                        )}
                        {conflict.existingHasNoAdsAa && (
                          <span className="bg-emerald-100 text-emerald-800 font-bold px-1.5 py-0.5 rounded border border-emerald-200">
                            Missing ADS/AA in Database
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                  {conflict.existingAsset && (
                    <span className="text-[10px] text-gray-500 italic text-right max-w-[180px] truncate block shrink-0 ml-2">
                      {conflict.existingAsset.city || 'Regional'} ({conflict.existingAsset.substationName})
                    </span>
                  )}
                </div>
              ))}
              {peaDuplicateConflicts.length > 5 && (
                <p className="text-[11px] text-gray-400 italic text-center pt-1">
                  ...and {peaDuplicateConflicts.length - 5} other rows
                </p>
              )}
            </div>

            {canUpdateAdsAaFromCsv && (
              <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-3.5 flex items-start gap-2.5 text-xs text-emerald-900">
                <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <span className="font-bold block text-emerald-950">SAP ADS & AA Numbers Detected</span>
                  <p className="text-[11px] text-emerald-800 leading-relaxed">
                    The uploaded CSV contains valid SAP Equipment (ADS) and Asset (AA) numbers for existing PEA records. Select <strong>"Update ADS & AA number"</strong> to update these records in the database.
                  </p>
                </div>
              </div>
            )}

            <div className={`grid grid-cols-1 ${canUpdateAdsAaFromCsv ? 'sm:grid-cols-3' : 'sm:grid-cols-2'} gap-3 pt-2`}>
              <button
                onClick={handleResolvePeaStop}
                className="w-full border-2 border-gray-200 hover:bg-gray-50 text-gray-700 text-xs font-bold py-3 px-3 rounded-xl transition-all cursor-pointer flex flex-col items-center justify-center gap-1 text-center"
              >
                <span className="font-extrabold">Stop Uploading</span>
                <span className="text-[10px] font-normal text-gray-500">Change PEA number manually</span>
              </button>

              <button
                onClick={handleResolvePeaAutoGenerate}
                className="w-full bg-purple-900 hover:bg-purple-800 text-white text-xs font-bold py-3 px-3 rounded-xl transition-all cursor-pointer flex flex-col items-center justify-center gap-1 shadow-md shadow-purple-900/10 border-2 border-purple-900 hover:border-purple-800 text-center"
              >
                <span className="font-extrabold text-yellow-400">Automated PEA Number</span>
                <span className="text-[10px] font-normal text-purple-200">Automatically generate unique PEAs</span>
              </button>

              {canUpdateAdsAaFromCsv && (
                <button
                  onClick={handleResolvePeaUpdateAdsAa}
                  className="w-full bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold py-3 px-3 rounded-xl transition-all cursor-pointer flex flex-col items-center justify-center gap-1 shadow-md shadow-emerald-700/20 border-2 border-emerald-700 hover:border-emerald-800 text-center"
                >
                  <span className="font-extrabold text-white flex items-center justify-center gap-1">
                    <CheckCircle className="w-3.5 h-3.5 text-yellow-300 shrink-0" />
                    Update ADS & AA number
                  </span>
                  <span className="text-[10px] font-normal text-emerald-100">
                    Apply SAP ADS & AA to existing PEA
                  </span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 3. OTHER DUPLICATES STOPPED MODAL */}
      {showOtherDuplicateModal && otherDuplicateConflicts.length > 0 && (
        <div className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center z-55 p-4 animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl p-6 max-w-lg w-full border border-red-100 shadow-2xl space-y-6 animate-in zoom-in-95 duration-150">
            <div className="flex items-start gap-4">
              <div className="p-3 bg-red-50 text-red-600 rounded-2xl shrink-0">
                <XCircle className="w-6 h-6" />
              </div>
              <div className="space-y-1.5">
                <h3 className="text-lg font-extrabold text-gray-900">Duplicate Registered Identifiers Found</h3>
                <p className="text-xs text-gray-500">
                  The uploaded file contains duplicate Equipment Number (ADS) or Account Asset Number (AA) values. To maintain database integrity, uploading has been stopped.
                </p>
              </div>
            </div>

            <div className="bg-red-50/50 border border-red-100 rounded-2xl p-4.5 space-y-3 text-xs">
              <span className="block text-[10px] font-bold text-red-700 uppercase tracking-wider border-b border-red-100 pb-1.5">Duplicate Identifier Details</span>
              {otherDuplicateConflicts.slice(0, 5).map((conflict, idx) => (
                <div key={idx} className="space-y-1 leading-relaxed">
                  <p className="font-semibold text-gray-800">
                    Row #{conflict.rowNum} in CSV:
                  </p>
                  <p className="text-[11px] text-gray-600">
                    Value <strong className="font-mono font-extrabold text-red-700">{conflict.value}</strong> matches an existing{' '}
                    <strong className="text-gray-900">{conflict.type === 'ADS_DUPLICATE' ? 'Equipment Number (ADS)' : 'Account Asset Number (AA)'}</strong>.
                  </p>
                  {conflict.existingAsset && (
                    <p className="text-[10px] text-gray-500 italic pl-3 border-l-2 border-red-200">
                      Matches asset at: {conflict.existingAsset.city || 'Regional'} ({conflict.existingAsset.substationName || 'Unknown Substation'})
                    </p>
                  )}
                </div>
              ))}
              {otherDuplicateConflicts.length > 5 && (
                <p className="text-[11px] text-red-600 italic text-center pt-1">
                  ...and {otherDuplicateConflicts.length - 5} other duplicate identifiers
                </p>
              )}
            </div>

            <button
              onClick={() => {
                setShowOtherDuplicateModal(false);
                setOtherDuplicateConflicts([]);
              }}
              className="w-full bg-gray-900 hover:bg-gray-800 text-white text-xs font-bold py-3 px-4 rounded-xl transition-all cursor-pointer shadow-md"
            >
              Close and Stop Uploading
            </button>
          </div>
        </div>
      )}

      {/* Entry Popup Modal: Choose Registration Mode (ZPMC001 vs ZMME020-SerData) */}
      {showRegistrationModeModal && (
        <div className="fixed inset-0 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center z-[90] p-4 animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl max-w-2xl w-full border border-slate-200 shadow-2xl overflow-hidden">
            <div className="px-6 py-5 border-b border-slate-100 flex items-start justify-between gap-4 bg-slate-50/70">
              <div>
                <span className="text-[10px] font-black uppercase tracking-widest text-purple-800 block">
                  PEA Asset Registration Workflow
                </span>
                <h3 className="text-lg font-black text-slate-900 mt-0.5">
                  Select SAP Registration Method
                </h3>
                <p className="text-xs text-slate-500 mt-1">
                  Choose the SAP registration procedure for this session. Both modes write to the 12 regional Google Sheets databases and tag each asset with its registration method.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowRegistrationModeModal(false)}
                className="text-slate-400 hover:text-slate-700 p-1.5 rounded-lg hover:bg-slate-200/60 transition-colors cursor-pointer"
                aria-label="Close registration mode selector"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Option 1: ZPMC001 (Without SerData) */}
              <button
                type="button"
                onClick={() => {
                  setRegistrationMode('ZPMC001');
                  setShowRegistrationModeModal(false);
                }}
                className={`text-left rounded-2xl border-2 p-5 transition-all cursor-pointer flex flex-col justify-between gap-4 ${
                  registrationMode === 'ZPMC001'
                    ? 'border-purple-700 bg-purple-50/40'
                    : 'border-slate-200 bg-white hover:border-purple-400 hover:bg-purple-50/20'
                }`}
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-black uppercase tracking-wider px-2.5 py-1 rounded-md bg-purple-900 text-white">
                      Option 1
                    </span>
                    <span className="text-[10px] font-mono font-bold text-purple-800">
                      Legacy Standard
                    </span>
                  </div>
                  <div>
                    <h4 className="text-base font-black text-slate-900">
                      ZPMC001 (Without SerData)
                    </h4>
                    <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                      Uses the existing PEA legacy asset registration procedure and standard 33-column CSV template.
                    </p>
                  </div>
                  <ul className="space-y-1.5 text-[11px] text-slate-700">
                    <li className="flex items-start gap-2">
                      <CheckCircle2 className="w-3.5 h-3.5 text-purple-700 shrink-0 mt-0.5" />
                      <span>Standard 33-column ZPMC001 CSV template</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <CheckCircle2 className="w-3.5 h-3.5 text-purple-700 shrink-0 mt-0.5" />
                      <span>Legacy UTF-8 SAP .txt & CSV output</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <CheckCircle2 className="w-3.5 h-3.5 text-purple-700 shrink-0 mt-0.5" />
                      <span>Stores as <span className="font-mono font-semibold">ZPMC001 (No SerData)</span></span>
                    </li>
                  </ul>
                </div>
                <div className="w-full py-2.5 rounded-xl bg-purple-900 text-white text-xs font-bold text-center">
                  Use ZPMC001 (No SerData)
                </div>
              </button>

              {/* Option 2: ZMME020 (SerData) */}
              <button
                type="button"
                onClick={() => {
                  setRegistrationMode('ZMME020');
                  setShowRegistrationModeModal(false);
                }}
                className={`text-left rounded-2xl border-2 p-5 transition-all cursor-pointer flex flex-col justify-between gap-4 ${
                  registrationMode === 'ZMME020'
                    ? 'border-teal-600 bg-teal-50/40'
                    : 'border-slate-200 bg-white hover:border-teal-500 hover:bg-teal-50/20'
                }`}
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-black uppercase tracking-wider px-2.5 py-1 rounded-md bg-teal-700 text-white">
                      Option 2
                    </span>
                    <span className="text-[10px] font-mono font-bold text-teal-800">
                      SAP SerData + Library
                    </span>
                  </div>
                  <div>
                    <h4 className="text-base font-black text-slate-900">
                      ZMME020 (With SerData)
                    </h4>
                    <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                      Full SAP ZMME020 registration with Material Code, PO, Warranty dates, and enforced SAP Brand & Model Library.
                    </p>
                  </div>
                  <ul className="space-y-1.5 text-[11px] text-slate-700">
                    <li className="flex items-start gap-2">
                      <CheckCircle2 className="w-3.5 h-3.5 text-teal-700 shrink-0 mt-0.5" />
                      <span>Unified 42-col mixed legacy + SerData CSV template</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <CheckCircle2 className="w-3.5 h-3.5 text-teal-700 shrink-0 mt-0.5" />
                      <span>Enforces 538-brand / 1,845-model SAP Library</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <CheckCircle2 className="w-3.5 h-3.5 text-teal-700 shrink-0 mt-0.5" />
                      <span>Generates stacked S+C Windows-874 ANSI .txt for SAP</span>
                    </li>
                  </ul>
                </div>
                <div className="w-full py-2.5 rounded-xl bg-teal-700 text-white text-xs font-bold text-center">
                  Use ZMME020 (With SerData)
                </div>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
