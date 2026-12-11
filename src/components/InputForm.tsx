import { useState, useEffect, useMemo, ChangeEvent, FormEvent } from 'react';
import { logAssetActivity } from '../utils/auditLogger';
import { 
  EquipmentType, 
  LocationType, 
  PDResultType, 
  TanDeltaResult, 
  PEAUser,
  CableAsset,
  PDDiagnosticInformation,
  CableTopologyNode,
  OfflineIndividualDefect
} from '../types';
import { OfflineMeasurementStep } from './diagnostics/OfflineMeasurementStep';
import {
  ResponsiveContainer,
  ComposedChart,
  Line,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine
} from 'recharts';
import { 
  PEA_AREAS, 
  PEA_AREA_NAMES, 
  PEA_AREA_CITIES, 
  EQUIPMENT_TYPES, 
  COUNTRIES_OF_ORIGIN, 
  MANUFACTURERS, 
  VOLTAGE_LEVELS,
  generateEquipmentId,
  getEquipmentConditionPrefix,
  getLatestEquipmentRunningNumber,
  getAvailableEquipmentTypes,
  getManufacturersForEquipmentType,
  getDefaultCountryForManufacturer,
  getAreaFromCity,
  parseEquipmentIdDetails,
  CITY_ABBREVIATION_TO_NAME,
  PHASE_OPTIONS
} from '../utils/peaData';
import { getBangkokTimestamp, formatSubmissionFolderName, getLatestAssetsByEquipmentId } from '../utils/dateUtils';
import { 
  uploadImageToDrive,
  uploadFileToDrive,
  formatToDDMMYYYY,
  appendGeneralRow, 
  appendEngineeringRow, 
  appendVisualRow,
  upsertPdDiagnosticRow,
  fetchSheetsData,
  fetchLastSheetNumber,
  getMasterSpreadsheetsMap,
  getEffectiveGoogleToken,
  fetchFastRegionalIdentifiers
} from '../utils/googleSheets';
import { RegistrationProgressModal } from './RegistrationProgressModal';
import { getSectorSpreadsheet, saveSectorSpreadsheet, saveCentralAssetsCache, sendAdminNotification } from '../utils/firestore';
import { 
  analyzePrpdImage, 
  analyzeOfflinePdPdf, 
  generateDiagnosticSummary,
  AnalyzedPrpdResult,
  AnalyzedOfflinePdResult 
} from '../utils/pdAnalyzer';
import { 
  downloadPrpdCsvTemplate, 
  downloadPrpdJsonTemplate 
} from '../utils/prpdTemplates';
import { processUploadedImageFile } from '../utils/imagePreview';
import { 
  Check, 
  ArrowRight, 
  ArrowLeft, 
  MapPin, 
  Camera, 
  AlertTriangle, 
  Loader2, 
  ShieldCheck, 
  Sparkles,
  User,
  Activity,
  FileText,
  FileSpreadsheet,
  FileCode,
  Download,
  Upload,
  Radio,
  Layers,
  CheckCircle2,
  HelpCircle,
  TrendingUp,
  Flame,
  ShieldAlert,
  Lock,
  Unlock,
  Search
} from 'lucide-react';

interface InputFormProps {
  user: PEAUser;
  spreadsheetId: string | null;
  googleToken: string | null;
  folderId: string | null;
  onSuccess: () => void;
  assets?: CableAsset[];
}

export default function InputForm({ user, spreadsheetId, googleToken, folderId, onSuccess, assets }: InputFormProps) {
  const [step, setStep] = useState<number>(1);
  const [loading, setLoading] = useState<boolean>(false);
  const [statusMessage, setStatusMessage] = useState<string>('');
  const latestUniqueAssets = useMemo(() => getLatestAssetsByEquipmentId(assets || [], true), [assets]);

  // --- Search Gatekeeper State ---
  const [searchPeaNumber, setSearchPeaNumber] = useState<string>('');
  const [searchEquipmentId, setSearchEquipmentId] = useState<string>('');
  const [searchAdsNumber, setSearchAdsNumber] = useState<string>('');
  const [searchAssetNumber, setSearchAssetNumber] = useState<string>('');
  const [searchError, setSearchError] = useState<string>('');
  const [isSearchingGatekeeper, setIsSearchingGatekeeper] = useState<boolean>(false);
  const [isAssetIdentified, setIsAssetIdentified] = useState<boolean>(false);
  const [selectedAsset, setSelectedAsset] = useState<CableAsset | null>(null);
  const [adminUnlockIdentity, setAdminUnlockIdentity] = useState<boolean>(false);

  // --- Form State ---

  // Page 1: General Info
  const [selectedArea, setSelectedArea] = useState<string>(
    user.interestArea === 'ALL' ? 'N1' : user.interestArea
  );
  const [voltage, setVoltage] = useState<string>('115');
  const [city, setCity] = useState<string>('');
  const [eqType, setEqType] = useState<EquipmentType>('Underground Cable');
  const [brand, setBrand] = useState<string>('');
  const [country, setCountry] = useState<string>('');
  const [locationType, setLocationType] = useState<LocationType>('Substation');
  const [substation, setSubstation] = useState<string>('');
  const [landmark, setLandmark] = useState<string>('');
  const [gpsLat, setGpsLat] = useState<string>('');
  const [gpsLng, setGpsLng] = useState<string>('');
  const [regYear, setRegYear] = useState<number>(new Date().getFullYear());
  const [peaNumber, setPeaNumber] = useState<string>('');
  const [assetNumber, setAssetNumber] = useState<string>('');
  const [adsNumber, setAdsNumber] = useState<string>('');

  // 15 New General Info columns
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
  const [size, setSize] = useState<string>('');
  const [assetValue, setAssetValue] = useState<string>('');
  const [qrDocument, setQrDocument] = useState<string>('');
  const [phase, setPhase] = useState<string>('');
  const [showAdvanced, setShowAdvanced] = useState<boolean>(false);

  // Page 2: Engineering Info
  const [loadCurrent, setLoadCurrent] = useState<string>('');
  const [sheathCurrent, setSheathCurrent] = useState<string>('');
  const [surfaceTemp, setSurfaceTemp] = useState<string>('');
  const [discharge, setDischarge] = useState<string>('');
  const [pdResult, setPdResult] = useState<PDResultType>('None');
  const [onlinePdAmplitude, setOnlinePdAmplitude] = useState<string>('');
  const [insulationRes, setInsulationRes] = useState<string>('');
  const [tanDelta, setTanDelta] = useState<TanDeltaResult>('No Action Required');

  // Page 3: Visual & Thermogram Images
  const [visualFile, setVisualFile] = useState<File | null>(null);
  const [thermalFile, setThermalFile] = useState<File | null>(null);
  const [visualPreview, setVisualPreview] = useState<string>('');
  const [thermalPreview, setThermalPreview] = useState<string>('');
  const [isProcessingVisual, setIsProcessingVisual] = useState<boolean>(false);
  const [isProcessingThermal, setIsProcessingThermal] = useState<boolean>(false);
  const [visualPreviewNotice, setVisualPreviewNotice] = useState<string>('');
  const [thermalPreviewNotice, setThermalPreviewNotice] = useState<string>('');

  // Step 4: Online Measurement (Columns K to Q in Google Sheet Tab 4)
  const [onlinePrpdFile, setOnlinePrpdFile] = useState<File | null>(null);
  const [onlinePrpdPreview, setOnlinePrpdPreview] = useState<string>('');
  const [analyzedPrpd, setAnalyzedPrpd] = useState<AnalyzedPrpdResult | null>(null);
  const [isAnalyzingPrpd, setIsAnalyzingPrpd] = useState<boolean>(false);
  const [prpdChannel, setPrpdChannel] = useState<string>('Channel 1');
  const [prpdPhase, setPrpdPhase] = useState<'Phase A' | 'Phase B' | 'Phase C' | '3-Phase'>('Phase A');
  const [prpdPeakCharge, setPrpdPeakCharge] = useState<string>('812.8');
  const [prpdPulseRate, setPrpdPulseRate] = useState<string>('263.7');
  const [prpdPhaseRange, setPrpdPhaseRange] = useState<string>('85°-145° & 265°-325°');
  const [prpdAvgAmplitude, setPrpdAvgAmplitude] = useState<string>('35.8');
  const [prpdDefectType, setPrpdDefectType] = useState<string>('Surface Tracking / Bad Contacts');
  const [prpdSeverity, setPrpdSeverity] = useState<'Normal' | 'Advisory' | 'Moderate' | 'Critical' | 'None'>('Critical');

  // Step 5: Offline Measurement (Columns R to AQ in Google Sheet Tab 4)
  // Section 1: General Info
  const [offlineTestDate, setOfflineTestDate] = useState<string>(() => {
    const now = new Date();
    return `${String(now.getDate()).padStart(2, '0')}/${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()}`;
  });
  const [offlineCableLengthM, setOfflineCableLengthM] = useState<number>(80);
  const [offlineNearTermLabel, setOfflineNearTermLabel] = useState<string>('Substation Bay Near-End Termination');
  const [offlineFarTermLabel, setOfflineFarTermLabel] = useState<string>('Feeder Riser Far-End Termination');
  const [offlineJoints, setOfflineJoints] = useState<{ id: string; label: string; locationM: number; accessoryModel: string }[]>([
    { id: 'joint-1', label: 'Joint #1', locationM: 27.8, accessoryModel: '3M QS2000 Premolded' },
    { id: 'joint-2', label: 'Joint #2', locationM: 53.9, accessoryModel: '3M QS2000 Premolded' }
  ]);
  const [offlinePdfFile, setOfflinePdfFile] = useState<File | null>(null);
  const [analyzedOffline, setAnalyzedOffline] = useState<AnalyzedOfflinePdResult | null>(null);
  const [isAnalyzingPdf, setIsAnalyzingPdf] = useState<boolean>(false);
  const [offlineNumberOfDefects, setOfflineNumberOfDefects] = useState<number>(2);

  // Section 2: Tan Delta (TD) Result at 3 stages of test voltage (IEEE 400.2-2024)
  const [tdStage1VoltageKv, setTdStage1VoltageKv] = useState<string>('6.4');
  const [tdStage1Mean, setTdStage1Mean] = useState<string>('1.20');
  const [tdStage1Sdtd, setTdStage1Sdtd] = useState<string>('0.04');

  const [tdStage2VoltageKv, setTdStage2VoltageKv] = useState<string>('12.7');
  const [tdStage2Mean, setTdStage2Mean] = useState<string>('2.15');
  const [tdStage2Sdtd, setTdStage2Sdtd] = useState<string>('0.08');

  const [tdStage3VoltageKv, setTdStage3VoltageKv] = useState<string>('19.1');
  const [tdStage3Mean, setTdStage3Mean] = useState<string>('4.35');
  const [tdStage3Sdtd, setTdStage3Sdtd] = useState<string>('0.22');

  const [tdIeee4002Criteria, setTdIeee4002Criteria] = useState<'No Action Required' | 'Further Study Advised' | 'Action Required'>('Further Study Advised');
  const [tdAutoEvaluate, setTdAutoEvaluate] = useState<boolean>(true);

  // Section 3: Offline PD Result (Individual Defects with PRPD picture & movable cursor along cable length)
  const [offlineIndividualDefects, setOfflineIndividualDefects] = useState<OfflineIndividualDefect[]>([
    {
      id: 'defect-1',
      defectNumber: 1,
      defectType: 'Internal Void / Cavity',
      locationM: 27.8,
      amplitudePc: 1450,
      maxChargeNc: 1.45,
      avgChargePc: 620,
      shotsPerPeriod: 3.4,
      inceptionVoltageKv: 9.2,
      extinctionVoltageKv: 7.8,
      phase: 'Phase L1 (A)',
      prpdImageUrl: '',
      severity: 'High',
      notes: 'Localized cavity discharge inside Joint #1 insulation sleeve'
    },
    {
      id: 'defect-2',
      defectNumber: 2,
      defectType: 'Surface Discharges',
      locationM: 80.0,
      amplitudePc: 3600,
      maxChargeNc: 3.60,
      avgChargePc: 1850,
      shotsPerPeriod: 6.8,
      inceptionVoltageKv: 6.4,
      extinctionVoltageKv: 5.5,
      phase: 'Phase L2 (B)',
      prpdImageUrl: '',
      severity: 'Critical',
      notes: 'Severe surface tracking discharge at Far-End Termination stress cone'
    }
  ]);
  const [defectPrpdFiles, setDefectPrpdFiles] = useState<Record<string, File>>({});

  // Overall Offline Summary Fields (Columns T through Z)
  const [offlineTestVoltage, setOfflineTestVoltage] = useState<string>('19.1 kV (1.5 U0)');
  const [offlineMaxCharge, setOfflineMaxCharge] = useState<string>('3.6');
  const [offlineDefectLocation, setOfflineDefectLocation] = useState<string>('80.0 m (Far Termination)');
  const [offlineIeeeVerdict, setOfflineIeeeVerdict] = useState<string>('Action Required');
  const [offlineRiskLevel, setOfflineRiskLevel] = useState<'Low' | 'Medium' | 'High' | 'Critical'>('High');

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
    title: 'Registering New Asset',
    stepMessage: '',
    percent: 0,
    isError: false,
    isComplete: false
  });

  // Pre-populate city with first available option in selected area ONLY if city is empty or invalid for the area
  useEffect(() => {
    const cities = PEA_AREA_CITIES[selectedArea] || [];
    if (cities.length > 0) {
      setCity(prev => {
        if (prev && cities.includes(prev)) return prev;
        return cities[0];
      });
    } else {
      setCity('');
    }
  }, [selectedArea]);

  // System Constraint: 33 kV is Southern Area 2-3 (S2, S3) only
  useEffect(() => {
    if (selectedArea !== 'S2' && selectedArea !== 'S3' && voltage === '33') {
      setVoltage('115');
    }
  }, [selectedArea, voltage]);

  // Voltage Level Constraint
  useEffect(() => {
    const availableTypes = getAvailableEquipmentTypes(voltage);
    if (!availableTypes.includes(eqType)) {
      setEqType(availableTypes[0]);
    }
  }, [voltage, eqType]);

  // Brand constraint
  useEffect(() => {
    const availableBrands = getManufacturersForEquipmentType(eqType);
    if (!brand || !availableBrands.includes(brand)) {
      const defaultBrand = availableBrands[0] || 'Others';
      setBrand(defaultBrand);
      const defaultCountry = getDefaultCountryForManufacturer(defaultBrand);
      if (defaultCountry) {
        setCountry(defaultCountry);
      }
    }
  }, [eqType]);

  // Pre-populate default brand and country
  useEffect(() => {
    const availableBrands = getManufacturersForEquipmentType(eqType);
    if (!brand && availableBrands.length > 0) {
      const defaultBrand = availableBrands[0];
      setBrand(defaultBrand);
      const defaultCountry = getDefaultCountryForManufacturer(defaultBrand);
      if (defaultCountry) {
        setCountry(defaultCountry);
      }
    }
    if (!country && COUNTRIES_OF_ORIGIN.length > 0) {
      setCountry(COUNTRIES_OF_ORIGIN[0]);
    }
  }, []);

  // Handle GPS location finder
  const detectGPS = () => {
    if ('geolocation' in navigator) {
      navigator.geolocation.getCurrentPosition(
        position => {
          setGpsLat(position.coords.latitude.toFixed(6));
          setGpsLng(position.coords.longitude.toFixed(6));
          setStatusMessage('GPS Auto-detected successfully!');
          setTimeout(() => setStatusMessage(''), 3000);
        },
        error => {
          console.error(error);
          alert('GPS detection failed. Please check permissions or enter coordinates manually.');
        }
      );
    } else {
      alert('Geolocation API not supported in your browser.');
    }
  };

  // Unique Equipment ID generator helper: preserves identified equipmentId, or computes if registering new
  const computedEquipmentId = useMemo(() => {
    if (selectedAsset?.equipmentId) {
      return selectedAsset.equipmentId;
    }
    const params = {
      area: selectedArea,
      voltage: String(voltage),
      year: regYear,
      locationType,
      equipmentType: eqType,
      city,
    };
    const latestNum = getLatestEquipmentRunningNumber(assets || [], params);
    return generateEquipmentId({
      ...params,
      cityIndex: latestNum + 1,
      peaNumber: (peaNumber || '').trim()
    });
  }, [selectedAsset, selectedArea, voltage, regYear, locationType, eqType, city, peaNumber, assets]);

  // Image preview handlers for Step 3 (supports JPEG, PNG, WebP, HEIC/HEIF conversion, and large photos)
  const handleImageChange = async (e: ChangeEvent<HTMLInputElement>, type: 'visual' | 'thermal') => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (type === 'visual') {
      setIsProcessingVisual(true);
      setVisualPreviewNotice('');
    } else {
      setIsProcessingThermal(true);
      setThermalPreviewNotice('');
    }

    try {
      const processed = await processUploadedImageFile(file);
      if (type === 'visual') {
        setVisualFile(processed.file);
        setVisualPreview(processed.previewUrl);
        if (processed.unsupportedPreview) {
          setVisualPreviewNotice(processed.error || `Attached ${processed.file.name} (preview unavailable in browser)`);
        }
      } else {
        setThermalFile(processed.file);
        setThermalPreview(processed.previewUrl);
        if (processed.unsupportedPreview) {
          setThermalPreviewNotice(processed.error || `Attached ${processed.file.name} (preview unavailable in browser)`);
        }
      }
    } catch (err) {
      console.warn(`Failed preparing ${type} image preview:`, err);
      if (type === 'visual') {
        setVisualFile(file);
        setVisualPreview('');
        setVisualPreviewNotice(`Attached ${file.name} (preview failed to decode in browser)`);
      } else {
        setThermalFile(file);
        setThermalPreview('');
        setThermalPreviewNotice(`Attached ${file.name} (preview failed to decode in browser)`);
      }
    } finally {
      if (type === 'visual') {
        setIsProcessingVisual(false);
      } else {
        setIsProcessingThermal(false);
      }
    }
  };

  // Handle Online PRPD Image Upload & Smart Analysis
  const handlePrpdImageChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setOnlinePrpdFile(file);
    setIsAnalyzingPrpd(true);

    try {
      const result = await analyzePrpdImage(file, prpdPhase);
      setAnalyzedPrpd(result);
      setOnlinePrpdPreview(result.imageUrl);
      if (result.channel) setPrpdChannel(result.channel);
      if (result.phase) setPrpdPhase(result.phase as any);
      setPrpdPeakCharge(String(result.amplitude));
      if (result.avgAmplitude !== undefined) setPrpdAvgAmplitude(String(result.avgAmplitude));
      setPrpdPulseRate(String(result.repetitionRate));
      if (result.phaseRange) setPrpdPhaseRange(result.phaseRange);
      setPrpdDefectType(result.defectType);
      if (result.severity) {
        const sevMap: Record<string, 'Normal' | 'Advisory' | 'Moderate' | 'Critical' | 'None'> = {
          Safe: 'Normal',
          Normal: 'Normal',
          Advisory: 'Advisory',
          Warning: 'Moderate',
          Moderate: 'Moderate',
          Critical: 'Critical'
        };
        setPrpdSeverity(sevMap[result.severity] || 'Critical');
      }
    } catch (err) {
      console.warn("Failed to analyze PRPD image:", err);
    } finally {
      setIsAnalyzingPrpd(false);
    }
  };

  // Handle Offline PD PDF Report Upload & Smart Analysis
  const handleOfflinePdfChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setOfflinePdfFile(file);
    setIsAnalyzingPdf(true);

    try {
      const result = await analyzeOfflinePdPdf(file);
      setAnalyzedOffline(result);
      setOfflineTestVoltage(result.testVoltage);
      setOfflineMaxCharge(String(result.maxDischarge));
      setOfflineDefectLocation(result.defectLocation);
      setOfflineIeeeVerdict(result.ieeeVerdict);
      setOfflineRiskLevel(result.riskLevel);
    } catch (err) {
      console.warn("Failed to parse Offline PD PDF:", err);
    } finally {
      setIsAnalyzingPdf(false);
    }
  };

  // Build ordered CableTopologyNode[] from Near Termination, Joints, Cable Spans, and Far Termination
  const computedTopologyNodes = useMemo<CableTopologyNode[]>(() => {
    const totalLen = Math.max(1, Number(offlineCableLengthM) || 80);
    const sortedJoints = [...offlineJoints]
      .map(j => ({
        ...j,
        locationM: Math.min(totalLen, Math.max(0, Number(j.locationM) || 0))
      }))
      .sort((a, b) => a.locationM - b.locationM);

    const nodes: CableTopologyNode[] = [];
    // 1. Near-End Termination at 0 m
    nodes.push({
      id: 'term-near',
      type: 'termination_near',
      label: offlineNearTermLabel || 'Near-End Termination',
      startM: 0,
      endM: 0,
      lengthM: 0
    });

    let prevPos = 0;
    sortedJoints.forEach((joint, idx) => {
      const spanLen = Math.max(0, Number((joint.locationM - prevPos).toFixed(2)));
      nodes.push({
        id: `cable-span-${idx + 1}`,
        type: 'cable',
        label: `Cable Span #${idx + 1}`,
        startM: prevPos,
        endM: joint.locationM,
        lengthM: spanLen
      });
      nodes.push({
        id: joint.id,
        type: 'joint',
        label: joint.label || `Joint #${idx + 1}`,
        startM: joint.locationM,
        endM: joint.locationM,
        lengthM: 0,
        accessoryModel: joint.accessoryModel
      });
      prevPos = joint.locationM;
    });

    // Final Cable Span to Far-End Termination
    const finalSpanLen = Math.max(0, Number((totalLen - prevPos).toFixed(2)));
    nodes.push({
      id: `cable-span-${sortedJoints.length + 1}`,
      type: 'cable',
      label: `Cable Span #${sortedJoints.length + 1}`,
      startM: prevPos,
      endM: totalLen,
      lengthM: finalSpanLen
    });

    // Far-End Termination at totalLen m
    nodes.push({
      id: 'term-far',
      type: 'termination_far',
      label: offlineFarTermLabel || 'Far-End Termination',
      startM: totalLen,
      endM: totalLen,
      lengthM: 0
    });

    return nodes;
  }, [offlineCableLengthM, offlineJoints, offlineNearTermLabel, offlineFarTermLabel]);

  // Auto-calculate Tan Delta Tip-Up (TD at 1.5 U0 - TD at 0.5 U0) and IEEE 400.2-2024 Criteria
  const tdDeltaTipUp = useMemo(() => {
    const m1 = parseFloat(tdStage1Mean) || 0;
    const m3 = parseFloat(tdStage3Mean) || 0;
    return Number((m3 - m1).toFixed(2));
  }, [tdStage1Mean, tdStage3Mean]);

  // IEEE 400.2-2024 Automatic Criteria Evaluation for Service-Aged XLPE Cables:
  // Condition 1 (No Action Required): Mean TD @ U0 <= 4.0 E-3 AND Tip-Up <= 5.0 E-3 AND SDTD @ U0 <= 0.10 E-3
  // Condition 3 (Action Required): Mean TD @ U0 > 50.0 E-3 OR Tip-Up > 80.0 E-3 OR SDTD @ U0 > 0.50 E-3 (or elevated > 4.0 E-3 for strict MV utility criteria)
  useEffect(() => {
    if (!tdAutoEvaluate) return;
    const meanU0 = parseFloat(tdStage2Mean) || 0;
    const sdtdU0 = parseFloat(tdStage2Sdtd) || 0;
    const tipUp = Math.abs(tdDeltaTipUp);

    if (meanU0 > 4.0 || tipUp > 5.0 || sdtdU0 > 0.5) {
      setTdIeee4002Criteria('Action Required');
      setTanDelta('Action Required');
    } else if (meanU0 > 1.5 || tipUp > 1.5 || sdtdU0 > 0.1) {
      setTdIeee4002Criteria('Further Study Advised');
      setTanDelta('Further Study Advised');
    } else {
      setTdIeee4002Criteria('No Action Required');
      setTanDelta('No Action Required');
    }
  }, [tdStage2Mean, tdStage2Sdtd, tdDeltaTipUp, tdAutoEvaluate]);

  // Auto-plot Trend of TD Value across 3 stages of test voltage
  const tdTrendChartData = useMemo(() => {
    const v1 = parseFloat(tdStage1VoltageKv) || 0;
    const v2 = parseFloat(tdStage2VoltageKv) || 0;
    const v3 = parseFloat(tdStage3VoltageKv) || 0;
    return [
      {
        stage: `0.5 U₀ (${v1} kV)`,
        voltageKv: v1,
        meanTd: parseFloat(tdStage1Mean) || 0,
        sdtd: parseFloat(tdStage1Sdtd) || 0,
        studyLimit: 1.5,
        actionLimit: 4.0
      },
      {
        stage: `1.0 U₀ (${v2} kV)`,
        voltageKv: v2,
        meanTd: parseFloat(tdStage2Mean) || 0,
        sdtd: parseFloat(tdStage2Sdtd) || 0,
        studyLimit: 1.5,
        actionLimit: 4.0
      },
      {
        stage: `1.5 U₀ (${v3} kV)`,
        voltageKv: v3,
        meanTd: parseFloat(tdStage3Mean) || 0,
        sdtd: parseFloat(tdStage3Sdtd) || 0,
        studyLimit: 1.5,
        actionLimit: 4.0
      }
    ];
  }, [tdStage1VoltageKv, tdStage1Mean, tdStage1Sdtd, tdStage2VoltageKv, tdStage2Mean, tdStage2Sdtd, tdStage3VoltageKv, tdStage3Mean, tdStage3Sdtd]);

  // Sync offlineNumberOfDefects with offlineIndividualDefects array length
  const handleChangeDefectCount = (countVal: number) => {
    const clamped = Math.max(0, Math.min(12, Math.floor(countVal)));
    setOfflineNumberOfDefects(clamped);
    setOfflineIndividualDefects(prev => {
      if (clamped === prev.length) return prev;
      if (clamped < prev.length) return prev.slice(0, clamped);
      const next = [...prev];
      const totalLen = Math.max(1, Number(offlineCableLengthM) || 80);
      for (let i = prev.length; i < clamped; i++) {
        next.push({
          id: `defect-${Date.now()}-${i + 1}`,
          defectNumber: i + 1,
          defectType: 'Internal Void / Cavity',
          locationM: Number(((totalLen / (clamped + 1)) * (i + 1)).toFixed(1)),
          amplitudePc: 500,
          maxChargeNc: 0.5,
          avgChargePc: 250,
          shotsPerPeriod: 2.0,
          inceptionVoltageKv: parseFloat(tdStage2VoltageKv) || 6.4,
          extinctionVoltageKv: parseFloat(tdStage1VoltageKv) || 5.2,
          phase: 'Phase L1 (A)',
          prpdImageUrl: '',
          severity: 'Medium',
          notes: `Defect #${i + 1} recorded along cable span`
        });
      }
      return next;
    });
  };

  // Auto-sync summary fields (offlineMaxCharge, offlineDefectLocation, offlineIeeeVerdict, offlineRiskLevel) from individual defects
  useEffect(() => {
    if (offlineIndividualDefects.length === 0) {
      setOfflineMaxCharge('0');
      setOfflineDefectLocation('No Active PD Defect');
      return;
    }
    let maxDef = offlineIndividualDefects[0];
    for (const d of offlineIndividualDefects) {
      if ((Number(d.amplitudePc) || 0) > (Number(maxDef.amplitudePc) || 0)) {
        maxDef = d;
      }
    }
    const maxNc = Number(((Number(maxDef.amplitudePc) || 0) / 1000).toFixed(3));
    setOfflineMaxCharge(String(maxNc));
    setOfflineDefectLocation(`${maxDef.locationM} m (${maxDef.defectType})`);
    setOfflineTestVoltage(`${tdStage3VoltageKv || '19.1'} kV (1.5 U0)`);
  }, [offlineIndividualDefects, tdStage3VoltageKv]);

  // Handle per-defect PRPD picture upload
  const handleDefectPrpdUpload = (defectId: string, e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setDefectPrpdFiles(prev => ({ ...prev, [defectId]: file }));
    const reader = new FileReader();
    reader.onloadend = () => {
      const dataUrl = reader.result as string;
      setOfflineIndividualDefects(prev =>
        prev.map(d => (d.id === defectId ? { ...d, prpdImageUrl: dataUrl } : d))
      );
    };
    reader.readAsDataURL(file);
  };

  // Helper to identify which topology element a defect location (m) is closest to
  const getNearestTopologyContext = (locM: number): string => {
    const totalLen = Math.max(1, Number(offlineCableLengthM) || 80);
    if (locM <= 1.0) return `Near-End Termination (0.0 m)`;
    if (locM >= totalLen - 1.0) return `Far-End Termination (${totalLen} m)`;
    for (const j of offlineJoints) {
      if (Math.abs(locM - j.locationM) <= 1.5) {
        return `${j.label} (@ ${j.locationM} m)`;
      }
    }
    const span = computedTopologyNodes.find(n => n.type === 'cable' && locM >= n.startM && locM <= n.endM);
    return span ? `${span.label} (${span.startM}m – ${span.endM}m)` : `Cable Section @ ${locM} m`;
  };

  // Immediate Engineering warning calculation flags
  const alerts = useMemo(() => {
    const hasHighTemp = surfaceTemp !== '' && parseFloat(surfaceTemp) > 70;
    const hasHighDischarge = discharge !== '' && parseFloat(discharge) > 100;
    const hasLowInsulation = insulationRes !== '' && parseFloat(insulationRes) < 1.0;
    
    const load = parseFloat(loadCurrent) || 0;
    const sheath = parseFloat(sheathCurrent) || 0;
    const hasHighSheathRatio = load > 0 && (sheath / load) > 0.3;

    return {
      highTemp: hasHighTemp,
      highDischarge: hasHighDischarge,
      lowInsulation: hasLowInsulation,
      highSheathRatio: hasHighSheathRatio
    };
  }, [surfaceTemp, discharge, insulationRes, loadCurrent, sheathCurrent]);

  // Executive Combined Diagnostic Summary
  const liveDiagnosticSummary = useMemo(() => {
    const baseSummary = generateDiagnosticSummary(analyzedPrpd, analyzedOffline, computedEquipmentId);
    const tdSummary = `Tan Delta (IEEE 400.2-2024): 0.5U0=${tdStage1Mean}E-3, 1.0U0=${tdStage2Mean}E-3, 1.5U0=${tdStage3Mean}E-3 (Tip-Up=${tdDeltaTipUp}E-3, Verdict: ${tdIeee4002Criteria}).`;
    const pdSummary = `Offline PD (${offlineIndividualDefects.length} defect(s) over ${offlineCableLengthM}m): ${
      offlineIndividualDefects.map((d, idx) => `#${idx + 1} ${d.defectType} @ ${d.locationM}m (${d.amplitudePc} pC)`).join('; ') || 'None'
    }.`;
    return `${baseSummary} | ${tdSummary} | ${pdSummary}`;
  }, [analyzedPrpd, analyzedOffline, computedEquipmentId, tdStage1Mean, tdStage2Mean, tdStage3Mean, tdDeltaTipUp, tdIeee4002Criteria, offlineIndividualDefects, offlineCableLengthM]);

  // Populate form with matched asset details
  const loadAssetDataIntoForm = (asset: CableAsset) => {
    // Parse equipmentId for complete fidelity (e.g. S2-33DTTM-2008-KBI#0001...)
    const eqId = asset.equipmentId || '';
    const parsedEq = eqId ? parseEquipmentIdDetails(eqId) : {};

    // 1. Resolve Area first
    let targetArea = (asset as any).area;
    if (!targetArea && parsedEq.area) {
      targetArea = parsedEq.area;
    }
    if (!targetArea && asset.city) {
      targetArea = getAreaFromCity(asset.city);
    }
    if (!targetArea && eqId) {
      const prefix = eqId.split('-')[0].toUpperCase();
      if (PEA_AREAS.includes(prefix as any)) {
        targetArea = prefix;
      }
    }
    if (targetArea && PEA_AREAS.includes(targetArea.toUpperCase() as any)) {
      setSelectedArea(targetArea.toUpperCase());
    }

    // 2. Resolve Voltage Level
    let targetVoltage = '';
    if (asset.voltageLevel) {
      const vDigits = String(asset.voltageLevel).replace(/[^0-9.]/g, '');
      if (vDigits) targetVoltage = vDigits;
    }
    if (!targetVoltage && parsedEq.voltageLevel) {
      targetVoltage = parsedEq.voltageLevel;
    }
    if (targetVoltage) {
      setVoltage(targetVoltage);
    }

    // 3. Resolve City / Province
    let targetCity = asset.city || parsedEq.city || '';
    if (targetCity && CITY_ABBREVIATION_TO_NAME[targetCity.toUpperCase()]) {
      targetCity = CITY_ABBREVIATION_TO_NAME[targetCity.toUpperCase()];
    }
    if (targetCity) {
      setCity(targetCity);
    }

    // 4. Resolve Location Type
    let targetLocation = asset.locationType || parsedEq.locationType;
    if (targetLocation) {
      setLocationType(targetLocation as LocationType);
    }

    // 5. Resolve Equipment Type
    let targetEqType = asset.equipmentType || parsedEq.equipmentType;
    if (targetEqType) {
      setEqType(targetEqType as EquipmentType);
    }

    // 6. Resolve Year of Registration
    let targetYear = asset.yearOfRegistration || parsedEq.year;
    if (targetYear) {
      setRegYear(targetYear);
    }

    setPeaNumber(asset.peaNumber || '');
    setAdsNumber(asset.adsNumber || '');
    setAssetNumber(asset.assetNumber || '');
    if (asset.manufacturer) setBrand(asset.manufacturer);
    if (asset.country) setCountry(asset.country);
    if (asset.substationName) setSubstation(asset.substationName);
    if (asset.landmark) setLandmark(asset.landmark);
    if (asset.gps) {
      if (typeof asset.gps === 'object') {
        setGpsLat(String(asset.gps.lat || ''));
        setGpsLng(String(asset.gps.lng || ''));
      }
    }
    if (asset.productionMonth) setProductionMonth(asset.productionMonth);
    if (asset.installationDate) setInstallationDate(formatToDDMMYYYY(asset.installationDate));
    if (asset.wbs) setWbs(asset.wbs);
    if (asset.businessType) setBusinessType(asset.businessType);
    if (asset.costCenter) setCostCenter(asset.costCenter);
    if (asset.gistag) setGistag(asset.gistag);
    if (asset.class) setAssetClass(asset.class);
    if (asset.contractNumber) setContractNumber(asset.contractNumber);
    if (asset.feeder) setFeeder(asset.feeder);
    if (asset.substationId) setSubstationId(asset.substationId);
    if (asset.operateId) setOperateId(asset.operateId);
    if (asset.serialNumber) setSerialNumber(asset.serialNumber);
    if (asset.model) setModel(asset.model);
    if (asset.workOrder) setWorkOrder(asset.workOrder);
    if (asset.size) setSize(asset.size);
    if (asset.assetValue) setAssetValue(asset.assetValue);
    if (asset.qrDocument) setQrDocument(asset.qrDocument);
    setPhase(asset.phase || '');
  };

  // Search equipment by 1 of 4 identifiers
  const handleSearchEquipment = async (e?: FormEvent) => {
    if (e) e.preventDefault();
    setSearchError('');

    const termPea = searchPeaNumber.trim().toLowerCase();
    const termEq = searchEquipmentId.trim().toLowerCase();
    const termAds = searchAdsNumber.trim().toLowerCase();
    const termAa = searchAssetNumber.trim().toLowerCase();

    if (!termPea && !termEq && !termAds && !termAa) {
      setSearchError('Please fill in at least 1 of the 4 identifier fields (PEA Number, Equipment ID, ADS, or AA) to search equipment.');
      return;
    }

    setIsSearchingGatekeeper(true);

    try {
      let searchPool = assets || [];

      // Retrieve the latest registered items from regional sheets (direct OAuth or proxy fallback)
      const activeToken = getEffectiveGoogleToken(googleToken);
      if (activeToken || searchPool.length === 0) {
        try {
          const freshSheetsAssets = await fetchFastRegionalIdentifiers(activeToken, searchPool);
          if (freshSheetsAssets && freshSheetsAssets.length > 0) {
            searchPool = freshSheetsAssets;
          }
        } catch (fetchErr) {
          console.warn("Failed fetching live sheets data during gatekeeper search, using memory assets:", fetchErr);
        }
      }

      // Deduplicate by Equipment ID so Gatekeeper always loads the latest revision
      searchPool = getLatestAssetsByEquipmentId(searchPool, true);

      // Exact match check
      const found = searchPool.find(a => {
        const matchPea = termPea && a.peaNumber && a.peaNumber.trim().toLowerCase() === termPea;
        const matchEq = termEq && a.equipmentId && a.equipmentId.trim().toLowerCase() === termEq;
        const matchAds = termAds && (
          (a.adsNumber && a.adsNumber.trim().toLowerCase() === termAds) ||
          (a.assetNumber && a.assetNumber.trim().toLowerCase() === termAds)
        );
        const matchAa = termAa && (
          (a.assetNumber && a.assetNumber.trim().toLowerCase() === termAa) ||
          (a.adsNumber && a.adsNumber.trim().toLowerCase() === termAa)
        );

        return matchPea || matchEq || matchAds || matchAa;
      });

      if (found) {
        loadAssetDataIntoForm(found);
        setSelectedAsset(found);
        setIsAssetIdentified(true);
        return;
      }

      // Check partial match
      const partialFound = searchPool.find(a => {
        const pPea = termPea && a.peaNumber?.toLowerCase().includes(termPea);
        const pEq = termEq && a.equipmentId?.toLowerCase().includes(termEq);
        const pAds = termAds && (a.adsNumber?.toLowerCase().includes(termAds) || a.assetNumber?.toLowerCase().includes(termAds));
        const pAa = termAa && (a.assetNumber?.toLowerCase().includes(termAa) || a.adsNumber?.toLowerCase().includes(termAa));
        return pPea || pEq || pAds || pAa;
      });

      if (partialFound) {
        loadAssetDataIntoForm(partialFound);
        setSelectedAsset(partialFound);
        setIsAssetIdentified(true);
      } else if (termEq) {
        // Smart fallback: If Equipment ID format is structured (e.g. S2-33DTTM-2008-KBI...), parse its encoded fields
        const parsed = parseEquipmentIdDetails(searchEquipmentId.trim());
        if (parsed.area || parsed.voltageLevel || parsed.city) {
          const fallbackAsset: CableAsset = {
            number: 1,
            timestamp: getBangkokTimestamp(),
            operatorName: user?.name || '',
            voltageLevel: parsed.voltageLevel || (parsed.area === 'S2' || parsed.area === 'S3' ? '33' : '115'),
            city: parsed.city || (parsed.cityAbbr ? CITY_ABBREVIATION_TO_NAME[parsed.cityAbbr] : '') || 'Krabi',
            area: parsed.area || 'S2',
            equipmentType: parsed.equipmentType || 'Cold Shrink Termination',
            manufacturer: '',
            country: '',
            locationType: parsed.locationType || 'Distribution Line',
            substationName: '',
            landmark: '',
            gps: { lat: 0, lng: 0 },
            yearOfRegistration: parsed.year || new Date().getFullYear(),
            peaNumber: searchPeaNumber.trim() || (parsed.peaCode ? parsed.peaCode : ''),
            assetNumber: searchAssetNumber.trim() || '',
            adsNumber: searchAdsNumber.trim() || '',
            equipmentId: searchEquipmentId.trim()
          } as any;
          loadAssetDataIntoForm(fallbackAsset);
          setSelectedAsset(fallbackAsset);
          setIsAssetIdentified(true);
          return;
        }
        setSearchError('Equipment not found with the entered identifier. Please verify the PEA Number, Equipment ID, ADS, or AA and try again.');
      } else {
        setSearchError('Equipment not found with the entered identifier. Please verify the PEA Number, Equipment ID, ADS, or AA and try again.');
      }
    } catch (err) {
      console.error("Gatekeeper search error:", err);
      setSearchError('Error querying equipment database. Please verify your network connection.');
    } finally {
      setIsSearchingGatekeeper(false);
    }
  };

  // Submit combined multi-page rows across 4 Google Sheets tabs
  const executeFinalSubmission = async () => {
    if (!visualFile || !thermalFile) {
      setStatusMessage('Please upload both visual and thermal images before submitting.');
      setStep(3);
      return;
    }

    setLoading(true);
    setStatusMessage('Preparing database for selected area...');
    setProgressModal({
      isOpen: true,
      title: 'Registering New Asset with Diagnostic Logs',
      stepMessage: 'Preparing database connection & uploading attachments...',
      percent: 10,
      isError: false,
      isComplete: false
    });

    try {
      const activeToken = getEffectiveGoogleToken(googleToken);
      // 1. Always resolve the target Spreadsheet & Area Root Folder for selectedArea
      let currentSpreadsheetId = spreadsheetId;
      let currentFolderId = folderId;

      try {
        const sectorData = await getSectorSpreadsheet(selectedArea);
        if (sectorData?.spreadsheetId) {
          currentSpreadsheetId = sectorData.spreadsheetId;
        }
        if (sectorData?.folderId) {
          currentFolderId = sectorData.folderId;
        }
        if (!currentSpreadsheetId || !currentFolderId) {
          const masterMap = await getMasterSpreadsheetsMap(activeToken, false);
          if (masterMap.spreadsheets?.[selectedArea]) {
            currentSpreadsheetId = masterMap.spreadsheets[selectedArea];
          }
          if (masterMap.folders?.[selectedArea]) {
            currentFolderId = masterMap.folders[selectedArea];
          }
        }
      } catch (resolveErr) {
        console.warn('Sector spreadsheet/folder resolution warning:', resolveErr);
      }

      // Resolve equipment identity early so uploads go directly to Area -> City -> Equipment ID folder
      const finalEquipmentId = (selectedAsset?.equipmentId || computedEquipmentId || '').trim();
      const finalPeaNumber = (selectedAsset?.peaNumber || peaNumber || '').trim();
      const finalAdsNumber = (selectedAsset?.adsNumber || adsNumber || '').trim();
      const finalAssetNumber = (selectedAsset?.assetNumber || assetNumber || '').trim();

      if (selectedAsset && selectedAsset.equipmentId && finalEquipmentId !== selectedAsset.equipmentId) {
        setStatusMessage('Identity Error: Equipment ID mismatch with identified asset.');
        setLoading(false);
        setProgressModal(prev => ({ ...prev, isError: true, errorMessage: 'Equipment ID mismatch with identified asset.' }));
        return;
      }

      const submissionTimestamp = getBangkokTimestamp();
      const submissionFolder = formatSubmissionFolderName(finalEquipmentId || 'ASSET', submissionTimestamp);
      const uploadHierarchy = {
        area: selectedArea,
        city: city || 'Unassigned',
        equipmentId: finalEquipmentId || 'ASSET',
        submissionFolder
      };

      setStatusMessage('Uploading inspection photos, PRPD & PDF reports to individual timestamped submission folder...');
      setProgressModal(prev => ({
        ...prev,
        percent: 20,
        stepMessage: `Uploading attachments to ${uploadHierarchy.area}/${uploadHierarchy.city}/${uploadHierarchy.equipmentId}/${submissionFolder}...`
      }));

      let visualUrl = 'https://images.unsplash.com/photo-1544724569-5f546fd6f2b5?w=400';
      let thermalUrl = 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=400';
      let prpdUrl = (onlinePrpdPreview && onlinePrpdPreview.length < 45000) ? onlinePrpdPreview : '';
      let offlinePdfUrl = '';

      // Upload files via 3-tier persistence (Google Drive Area/City/EquipmentID -> /api/files/upload -> Compact Data URL for images)
      if (visualFile) {
        try {
          visualUrl = await uploadImageToDrive(activeToken, currentFolderId || '', visualFile, uploadHierarchy);
        } catch (e: any) {
          if (e?.status === 403) throw e;
          console.warn('Visual file upload fallback:', e);
        }
      }
      if (thermalFile) {
        try {
          thermalUrl = await uploadImageToDrive(activeToken, currentFolderId || '', thermalFile, uploadHierarchy);
        } catch (e: any) {
          if (e?.status === 403) throw e;
          console.warn('Thermal file upload fallback:', e);
        }
      }
      if (onlinePrpdFile) {
        try {
          prpdUrl = await uploadFileToDrive(activeToken, currentFolderId || '', onlinePrpdFile, uploadHierarchy);
        } catch (e: any) {
          if (e?.status === 403) throw e;
          console.warn('Online PRPD upload fallback:', e);
        }
      }
      if (offlinePdfFile) {
        try {
          offlinePdfUrl = await uploadFileToDrive(activeToken, currentFolderId || '', offlinePdfFile, uploadHierarchy);
        } catch (e: any) {
          if (e?.status === 403) throw e;
          console.warn('Offline PDF upload fallback:', e);
        }
      }

      setStatusMessage('Calculating sequential running index...');
      setProgressModal(prev => ({
        ...prev,
        percent: 35,
        stepMessage: 'Calculating sequential index & validating PEA registration fields...'
      }));

      const timestamp = submissionTimestamp;

      let rowNum = 1;
      if (currentSpreadsheetId) {
        try {
          const lastSheetNum = await fetchLastSheetNumber(activeToken, currentSpreadsheetId);
          if (lastSheetNum > 0) {
            rowNum = lastSheetNum + 1;
          } else {
            const currentAssets = await fetchSheetsData(activeToken, currentSpreadsheetId);
            if (currentAssets && currentAssets.length > 0) {
              const validNumbers = currentAssets.map(a => Number(a.number) || 0).filter(n => n > 0 && n < 50000);
              rowNum = validNumbers.length > 0 ? Math.max(...validNumbers) + 1 : currentAssets.length + 1;
            }
          }
        } catch (err) {
          console.error("Failed to fetch target spreadsheet data for row number, using fallback:", err);
          if (assets && assets.length > 0) {
            const validNumbers = assets.map(a => Number(a.number) || 0).filter(n => n > 0 && n < 50000);
            rowNum = validNumbers.length > 0 ? Math.max(...validNumbers) + 1 : assets.length + 1;
          }
        }
      } else {
        if (assets && assets.length > 0) {
          const validNumbers = assets.map(a => Number(a.number) || 0).filter(n => n > 0 && n < 50000);
          rowNum = validNumbers.length > 0 ? Math.max(...validNumbers) + 1 : assets.length + 1;
        }
      }

      // Tab 1: General Information
      const generalRow = [
        rowNum, timestamp, user.name, voltage, city, eqType, 
        brand || 'Prysmian Group', country || 'Thailand', locationType, substation || 'Main Station', 
        landmark || 'No landmarks', `${gpsLat || '13.7563'}, ${gpsLng || '100.5018'}`, regYear, 
        finalPeaNumber, finalAssetNumber, finalAdsNumber,
        productionMonth || '', installationDate || '', wbs || '', businessType || '',
        costCenter || '', gistag || '', assetClass || '', contractNumber || '',
        feeder || '', substationId || '', operateId || '', serialNumber || '',
        model || '', workOrder || '', size || '', assetValue || '',
        finalEquipmentId, (qrDocument || '').trim(), (phase || '').trim()
      ];

      // Tab 2: Engineering Information (Columns A to L)
      const engineeringRow = [
        rowNum, timestamp, user.name, finalEquipmentId, 
        parseFloat(loadCurrent) || 120, parseFloat(sheathCurrent) || 8, parseFloat(surfaceTemp) || 35, 
        parseFloat(discharge) || 5, pdResult,
        parseFloat(onlinePdAmplitude) || (parseFloat(prpdPeakCharge) || 0),
        parseFloat(insulationRes) || 15.0, tanDelta
      ];

      // Tab 3: Visual & Thermal Images
      const visualRow = [
        rowNum, timestamp, user.name, finalEquipmentId, visualUrl, thermalUrl
      ];

      // Upload per-defect PRPD images into Area/City/EquipmentID (Drive -> Server fallback -> strip oversized raw base64 for JSON safety)
      const uploadedIndividualDefects: OfflineIndividualDefect[] = await Promise.all(
        offlineIndividualDefects.map(async (def, idx) => {
          let defectImgUrl = def.prpdImageUrl || '';
          const rawFile = defectPrpdFiles[def.id];
          if (rawFile) {
            try {
              defectImgUrl = await uploadFileToDrive(activeToken, currentFolderId || '', rawFile, uploadHierarchy);
            } catch (e: any) {
              if (e?.status === 403) throw e;
              console.warn(`Could not upload PRPD image for defect #${idx + 1}:`, e);
            }
          }
          if (defectImgUrl.length > 15000 && defectImgUrl.startsWith('data:image/')) {
            defectImgUrl = '';
          }
          const ampPcNum = Number(def.amplitudePc) || 0;
          return {
            ...def,
            defectNumber: idx + 1,
            maxChargeNc: Number((ampPcNum / 1000).toFixed(3)),
            prpdImageUrl: defectImgUrl
          };
        })
      );

      // Select dominant defect (highest amplitude) for summary Columns U–X
      const dominantOfflineDefect = uploadedIndividualDefects.length > 0
        ? uploadedIndividualDefects.reduce((best, cur) =>
            (Number(cur.amplitudePc) || 0) >= (Number(best.amplitudePc) || 0) ? cur : best,
            uploadedIndividualDefects[0]
          )
        : undefined;

      const resolvedOfflineMaxDischarge =
        offlineMaxCharge !== '' && !isNaN(parseFloat(offlineMaxCharge))
          ? parseFloat(offlineMaxCharge)
          : (dominantOfflineDefect?.maxChargeNc ?? 0);

      const resolvedOfflineDefectLocation =
        (offlineDefectLocation && offlineDefectLocation.trim())
          ? offlineDefectLocation.trim()
          : dominantOfflineDefect
          ? `${dominantOfflineDefect.locationM} m (${dominantOfflineDefect.defectType})`
          : 'No Active PD Defect';

      const resolvedOfflineInceptionKv =
        dominantOfflineDefect?.inceptionVoltageKv ??
        analyzedOffline?.inceptionVoltage ??
        (parseFloat(tdStage2VoltageKv) || 6.4);

      const resolvedOfflineDefectClass =
        dominantOfflineDefect?.defectType ||
        analyzedOffline?.defectClassification ||
        'None';

      const resolvedOfflinePdfName =
        offlinePdfFile?.name ||
        (offlinePdfUrl ? `${finalEquipmentId}_Offline_Report.pdf` : 'N/A');

      const serializedTopologyJson = JSON.stringify(computedTopologyNodes);
      const serializedDefectsJson = JSON.stringify(uploadedIndividualDefects);

      const pdDiagInfo: PDDiagnosticInformation = {
        number: rowNum,
        timestamp,
        operatorName: user.name,
        equipmentId: finalEquipmentId,
        peaNumber: finalPeaNumber,
        voltageLevel: voltage,
        city,
        equipmentType: eqType,
        locationType,
        substation: substation || 'Main Station',
        onlinePrpdImageUrl: prpdUrl,
        onlinePrpdChannel: prpdChannel,
        onlinePrpdPhase: prpdPhase,
        onlinePrpdPeakCharge: !isNaN(parseFloat(prpdPeakCharge)) ? parseFloat(prpdPeakCharge) : 0,
        onlinePrpdAmplitude: !isNaN(parseFloat(prpdPeakCharge)) ? parseFloat(prpdPeakCharge) : 0,
        onlinePrpdAvgAmplitude: !isNaN(parseFloat(prpdAvgAmplitude)) ? parseFloat(prpdAvgAmplitude) : 35.8,
        onlinePrpdPulseRate: !isNaN(parseFloat(prpdPulseRate)) ? parseFloat(prpdPulseRate) : 0,
        onlinePrpdRepetitionRate: !isNaN(parseFloat(prpdPulseRate)) ? parseFloat(prpdPulseRate) : 0,
        onlinePrpdPhaseRange: prpdPhaseRange || analyzedPrpd?.phaseRange || '85°-145° & 265°-325°',
        onlinePrpdDefectType: prpdDefectType,
        onlinePrpdSeverity: prpdSeverity || analyzedPrpd?.severity || 'Critical',
        offlinePdfUrl: offlinePdfUrl,
        offlinePdfReportUrl: offlinePdfUrl,
        offlinePdfName: resolvedOfflinePdfName,
        offlinePdfReportName: resolvedOfflinePdfName,
        offlineTestVoltage: offlineTestVoltage || `${tdStage3VoltageKv || '19.1'} kV (1.5 U0)`,
        offlineMaxDischarge: resolvedOfflineMaxDischarge,
        offlineMaxApparentCharge: resolvedOfflineMaxDischarge,
        offlineDefectLocation: resolvedOfflineDefectLocation,
        offlineInceptionVoltage: resolvedOfflineInceptionKv,
        offlineDefectClassification: resolvedOfflineDefectClass,
        offlineDefectType: resolvedOfflineDefectClass,
        offlineIeeeVerdict: offlineIeeeVerdict,
        offlineIeeeStatus: offlineIeeeVerdict,
        offlineRiskLevel: offlineRiskLevel,
        offlineRiskMatrixLevel: offlineRiskLevel,
        diagnosticSummary: liveDiagnosticSummary,
        summaryAnalysis: liveDiagnosticSummary,
        offlineTestDate,
        offlineCableLengthM: Number(offlineCableLengthM) || 80,
        offlineTopologyJson: serializedTopologyJson,
        offlineTopology: computedTopologyNodes,
        offlineNumberOfDefects: uploadedIndividualDefects.length,
        tdStage1VoltageKv: parseFloat(tdStage1VoltageKv) || 0,
        tdStage1Mean: parseFloat(tdStage1Mean) || 0,
        tdStage1Sdtd: parseFloat(tdStage1Sdtd) || 0,
        tdStage2VoltageKv: parseFloat(tdStage2VoltageKv) || 0,
        tdStage2Mean: parseFloat(tdStage2Mean) || 0,
        tdStage2Sdtd: parseFloat(tdStage2Sdtd) || 0,
        tdStage3VoltageKv: parseFloat(tdStage3VoltageKv) || 0,
        tdStage3Mean: parseFloat(tdStage3Mean) || 0,
        tdStage3Sdtd: parseFloat(tdStage3Sdtd) || 0,
        tdDeltaTipUp,
        tdIeee4002Criteria,
        offlineIndividualDefectsJson: serializedDefectsJson,
        offlineIndividualDefects: uploadedIndividualDefects
      };

      const combinedAsset: CableAsset = {
        number: rowNum, timestamp, operatorName: user.name, voltageLevel: voltage, city, 
        area: selectedArea,
        equipmentType: eqType, manufacturer: brand || 'Prysmian Group', country: country || 'Thailand',
        locationType, substationName: substation || 'Main Station', landmark: landmark || 'No landmarks',
        gps: { lat: parseFloat(gpsLat) || 13.7563, lng: parseFloat(gpsLng) || 100.5018 },
        yearOfRegistration: regYear, peaNumber: finalPeaNumber, assetNumber: finalAssetNumber, adsNumber: finalAdsNumber,
        productionMonth, installationDate, wbs, businessType, costCenter, gistag, class: assetClass,
        contractNumber, feeder, substationId, operateId, serialNumber, model, workOrder, size,
        assetValue,
        equipmentId: finalEquipmentId,
        qrDocument: (qrDocument || '').trim(),
        phase: (phase || '').trim(),
        loadCurrent: parseFloat(loadCurrent) || 120, sheathCurrent: parseFloat(sheathCurrent) || 8,
        surfaceTemperature: parseFloat(surfaceTemp) || 35, externalDischarge: parseFloat(discharge) || 5,
        pdResult, onlinePdAmplitude: parseFloat(onlinePdAmplitude) || (parseFloat(prpdPeakCharge) || 0),
        insulationResistance: parseFloat(insulationRes) || 15.0,
        tanDelta,
        visualPictureUrl: visualUrl || visualPreview, thermalImageUrl: thermalUrl || thermalPreview,
        onlinePrpdImageUrl: prpdUrl || onlinePrpdPreview || '',
        onlinePrpdChannel: prpdChannel,
        onlinePrpdPhase: prpdPhase,
        onlinePrpdAmplitude: !isNaN(parseFloat(prpdPeakCharge)) ? parseFloat(prpdPeakCharge) : 0,
        onlinePrpdAvgAmplitude: !isNaN(parseFloat(prpdAvgAmplitude)) ? parseFloat(prpdAvgAmplitude) : 35.8,
        onlinePrpdRepetitionRate: !isNaN(parseFloat(prpdPulseRate)) ? parseFloat(prpdPulseRate) : 0,
        onlinePrpdPhaseRange: prpdPhaseRange,
        onlinePrpdDefectType: prpdDefectType,
        onlinePrpdSeverity: prpdSeverity,
        offlinePdfUrl: offlinePdfUrl,
        offlinePdfReportUrl: offlinePdfUrl,
        offlinePdfReportName: resolvedOfflinePdfName,
        offlineTestVoltage: pdDiagInfo.offlineTestVoltage,
        offlineMaxDischarge: resolvedOfflineMaxDischarge,
        offlineDefectLocation: resolvedOfflineDefectLocation,
        offlineInceptionVoltage: resolvedOfflineInceptionKv,
        offlineDefectClassification: resolvedOfflineDefectClass,
        offlineIeeeVerdict: offlineIeeeVerdict,
        offlineRiskLevel: offlineRiskLevel,
        diagnosticSummary: liveDiagnosticSummary,
        offlineTestDate,
        offlineCableLengthM: Number(offlineCableLengthM) || 80,
        offlineTopologyJson: serializedTopologyJson,
        offlineTopology: computedTopologyNodes,
        offlineNumberOfDefects: uploadedIndividualDefects.length,
        tdStage1VoltageKv: parseFloat(tdStage1VoltageKv) || 0,
        tdStage1Mean: parseFloat(tdStage1Mean) || 0,
        tdStage1Sdtd: parseFloat(tdStage1Sdtd) || 0,
        tdStage2VoltageKv: parseFloat(tdStage2VoltageKv) || 0,
        tdStage2Mean: parseFloat(tdStage2Mean) || 0,
        tdStage2Sdtd: parseFloat(tdStage2Sdtd) || 0,
        tdStage3VoltageKv: parseFloat(tdStage3VoltageKv) || 0,
        tdStage3Mean: parseFloat(tdStage3Mean) || 0,
        tdStage3Sdtd: parseFloat(tdStage3Sdtd) || 0,
        tdDeltaTipUp,
        tdIeee4002Criteria,
        offlineIndividualDefectsJson: serializedDefectsJson,
        offlineIndividualDefects: uploadedIndividualDefects,
        pdDiagnostics: pdDiagInfo,
        pdDiagnosticSummary: liveDiagnosticSummary
      };

      if (currentSpreadsheetId) {
        setProgressModal(prev => ({ ...prev, percent: 50, stepMessage: `Writing General Information for ${finalEquipmentId}...` }));
        await appendGeneralRow(activeToken, currentSpreadsheetId, generalRow, { skipTab4Sync: true });

        setProgressModal(prev => ({ ...prev, percent: 65, stepMessage: 'Writing Engineering Parameters row...' }));
        await appendEngineeringRow(activeToken, currentSpreadsheetId, engineeringRow);

        setProgressModal(prev => ({ ...prev, percent: 78, stepMessage: 'Writing Visual & Thermal image references...' }));
        await appendVisualRow(activeToken, currentSpreadsheetId, visualRow);

        setProgressModal(prev => ({ ...prev, percent: 88, stepMessage: 'Writing Online & Offline Measurement Data (Tab 4 Columns A–AS)...' }));
        await upsertPdDiagnosticRow(activeToken, currentSpreadsheetId, pdDiagInfo);
      }

      setProgressModal(prev => ({ ...prev, percent: 95, stepMessage: 'Synchronizing central database cache & local storage...' }));

      try {
        const currentList = assets || [];
        // Preserve full routine inspection history by appending the new submission record
        const updatedList: CableAsset[] = [...currentList, combinedAsset];

        localStorage.setItem('local_cable_assets', JSON.stringify(updatedList));
        localStorage.setItem('pea_central_assets_backup', JSON.stringify(updatedList));
        await saveCentralAssetsCache(updatedList, true);

        // Log registration event for Admin Audit Monitor
        await logAssetActivity({
          type: 'registration',
          equipmentId: finalEquipmentId,
          equipmentType: combinedAsset.equipmentType,
          voltageLevel: combinedAsset.voltageLevel ? `${combinedAsset.voltageLevel} kV` : '115 kV',
          area: selectedArea,
          operatorName: combinedAsset.operatorName || user.name || 'Local Operator',
          userEmail: user.email,
          timestamp,
          details: `Logged Diagnostic Record for ${combinedAsset.equipmentType} ${finalEquipmentId} in ${combinedAsset.substationName || 'Substation'} (${selectedArea}) [Folder: ${submissionFolder}]`,
          gps: combinedAsset.gps,
          substationName: combinedAsset.substationName,
          landmark: combinedAsset.landmark,
          city: combinedAsset.city
        });

        // Send real-time notification to Firestore for Admin notification bar
        await sendAdminNotification({
          type: 'submit_log',
          title: 'New Diagnostic Log Submitted',
          message: `User ${user.name} submitted a new diagnostic log for asset ${finalEquipmentId} (${selectedArea}).`,
          equipmentId: finalEquipmentId,
          operatorName: user.name,
          userEmail: user.email,
          timestamp,
          details: `Submitted diagnostic log into subfolder ${submissionFolder}. Severity classification: ${combinedAsset.pdDiagnostics?.onlinePrpdSeverity || 'Critical'}.`,
          area: selectedArea
        });
      } catch (e) {
        console.warn("Failed updating central assets cache:", e);
      }

      setStatusMessage('Asset successfully logged with full diagnostic data!');
      setProgressModal({
        isOpen: true,
        title: 'Diagnostic Record Submitted Successfully',
        stepMessage: `Asset Equipment ${finalEquipmentId} (PEA: ${finalPeaNumber || 'Assigned'}) recorded across all database sheets! (100%)`,
        percent: 100,
        isError: false,
        isComplete: true
      });

      setTimeout(() => {
        onSuccess();
      }, 1500);

    } catch (err: any) {
      setProgressModal({
        isOpen: true,
        title: 'Registration Failed',
        stepMessage: 'An error occurred during asset registration.',
        percent: 0,
        isError: true,
        errorMessage: err.message || 'Error occurred during registration.',
        isComplete: false
      });
    } finally {
      setLoading(false);
    }
  };

  const handleSubmitForm = async (e: FormEvent) => {
    e.preventDefault();
    if (step < 5) {
      setStep(prev => Math.min(prev + 1, 5));
      return;
    }
    await executeFinalSubmission();
  };

  if (!isAssetIdentified) {
    return (
      <div className="bg-white rounded-2xl border border-gray-100 shadow-xl overflow-hidden w-full p-6 md:p-8" id="input-form-search-gatekeeper">
        <div className="flex items-center gap-3 border-b border-gray-100 pb-4 mb-6">
          <div className="p-3 bg-purple-100 text-purple-800 rounded-xl">
            <Search className="w-6 h-6" />
          </div>
          <div>
            <span className="text-[10px] font-black tracking-widest uppercase bg-purple-100 text-purple-900 px-2.5 py-0.5 rounded-md border border-purple-200">
              Submit Log Panel Gatekeeper
            </span>
            <h3 className="text-base font-bold text-gray-900 uppercase tracking-wide mt-1">
              Identify Target Asset Before Submitting Log
            </h3>
            <p className="text-xs text-gray-500 mt-0.5">
              Enter at least 1 of 4 fields (PEA Number, Equipment ID, ADS, or AA) to find the desired asset.
            </p>
          </div>
        </div>

        <form onSubmit={handleSearchEquipment} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="flex flex-col gap-1.5">
              <label className="text-[11px] font-bold text-gray-700 uppercase tracking-wider flex items-center justify-between">
                <span>PEA Number</span>
                <span className="text-[10px] font-normal text-purple-600">Option 1</span>
              </label>
              <input
                type="text"
                placeholder="e.g. PEA-N1-001 or 1002"
                value={searchPeaNumber}
                onChange={e => setSearchPeaNumber(e.target.value)}
                className="bg-gray-50 border border-gray-200 rounded-lg py-2.5 px-3 text-xs font-mono font-medium text-gray-900 focus:outline-hidden focus:border-purple-600 focus:bg-white"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-[11px] font-bold text-gray-700 uppercase tracking-wider flex items-center justify-between">
                <span>Equipment ID</span>
                <span className="text-[10px] font-normal text-purple-600">Option 2</span>
              </label>
              <input
                type="text"
                placeholder="e.g. N1-115-2023-SUB-UG-HY-001"
                value={searchEquipmentId}
                onChange={e => setSearchEquipmentId(e.target.value)}
                className="bg-gray-50 border border-gray-200 rounded-lg py-2.5 px-3 text-xs font-mono font-medium text-gray-900 focus:outline-hidden focus:border-purple-600 focus:bg-white"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-[11px] font-bold text-gray-700 uppercase tracking-wider flex items-center justify-between">
                <span>ADS Number (ADS)</span>
                <span className="text-[10px] font-normal text-purple-600">Option 3</span>
              </label>
              <input
                type="text"
                placeholder="e.g. ADS-98201"
                value={searchAdsNumber}
                onChange={e => setSearchAdsNumber(e.target.value)}
                className="bg-gray-50 border border-gray-200 rounded-lg py-2.5 px-3 text-xs font-mono font-medium text-gray-900 focus:outline-hidden focus:border-purple-600 focus:bg-white"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-[11px] font-bold text-gray-700 uppercase tracking-wider flex items-center justify-between">
                <span>Asset Number (AA)</span>
                <span className="text-[10px] font-normal text-purple-600">Option 4</span>
              </label>
              <input
                type="text"
                placeholder="e.g. AA-50281 or 10029310"
                value={searchAssetNumber}
                onChange={e => setSearchAssetNumber(e.target.value)}
                className="bg-gray-50 border border-gray-200 rounded-lg py-2.5 px-3 text-xs font-mono font-medium text-gray-900 focus:outline-hidden focus:border-purple-600 focus:bg-white"
              />
            </div>
          </div>

          {searchError && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs font-semibold text-red-700 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-red-500 shrink-0" />
              <span>{searchError}</span>
            </div>
          )}

          <div className="pt-2 flex flex-col sm:flex-row items-center justify-between gap-3 border-t border-gray-100 mt-4">
            <p className="text-[11px] text-gray-500">
              Active Role: <span className="font-bold text-purple-900">{user.role}</span> ({user.interestArea})
            </p>
            <button
              type="submit"
              disabled={isSearchingGatekeeper}
              className="w-full sm:w-auto px-6 py-2.5 bg-purple-900 hover:bg-purple-950 disabled:bg-purple-800/70 text-white text-xs font-bold rounded-xl shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed"
            >
              {isSearchingGatekeeper ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Searching Database...</span>
                </>
              ) : (
                <>
                  <Search className="w-4 h-4" />
                  <span>Search Equipment</span>
                </>
              )}
            </button>
          </div>

          {latestUniqueAssets.length > 0 && (
            <div className="mt-6 pt-4 border-t border-gray-100">
              <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-2 block">
                Or Choose Directly from Registered Equipment List ({latestUniqueAssets.length}):
              </label>
              <select
                defaultValue=""
                onChange={(e) => {
                  const selectedVal = e.target.value;
                  if (!selectedVal) return;
                  const match = latestUniqueAssets.find(a => (a.equipmentId || a.peaNumber) === selectedVal);
                  if (match) {
                    loadAssetDataIntoForm(match);
                    setSelectedAsset(match);
                    setIsAssetIdentified(true);
                  }
                }}
                className="w-full bg-gray-50 border border-gray-200 rounded-lg py-2 px-3 text-xs font-mono text-gray-700"
              >
                <option value="">-- Choose registered equipment from list --</option>
                {latestUniqueAssets.map((a, idx) => (
                  <option key={idx} value={a.equipmentId || a.peaNumber}>
                    {a.equipmentId || a.peaNumber} | PEA: {a.peaNumber || 'N/A'} | ADS: {a.adsNumber || 'N/A'} | AA: {a.assetNumber || 'N/A'} ({a.substationName || a.city || 'Regional'})
                  </option>
                ))}
              </select>
            </div>
          )}
        </form>
      </div>
    );
  }

  return (
    <div className="bg-white rounded-2xl border border-gray-100 shadow-xl overflow-hidden w-full" id="input-form-card">
      {/* Wizard Header Progress */}
      <div className="bg-gradient-to-r from-purple-900 via-indigo-900 to-purple-950 text-white p-6 relative">
        <div className="flex justify-between items-center">
          <span className="text-[10px] font-black tracking-widest uppercase bg-purple-800/80 text-purple-200 px-2.5 py-0.5 rounded-md border border-purple-700/50">
            Asset Registration & Diagnostic Wizard
          </span>
          <span className="text-xs font-mono font-bold text-purple-200">
            Step {step} of 5
          </span>
        </div>
        <h3 className="text-base font-bold mt-1 uppercase">Log Cable System Equipment & Diagnostics</h3>
        <p className="text-xs text-purple-200 mt-0.5">PEA Area: {selectedArea} - {PEA_AREA_NAMES[selectedArea]}</p>

        {/* Dynamic Progress Bar */}
        <div className="absolute bottom-0 left-0 w-full h-1.5 bg-purple-950 flex">
          <div className={`h-full bg-emerald-400 transition-all duration-300 ${
            step === 1 ? 'w-1/5' : step === 2 ? 'w-2/5' : step === 3 ? 'w-3/5' : step === 4 ? 'w-4/5' : 'w-full'
          }`} />
        </div>
      </div>

      {/* Step Indicators Bar (5 Steps: Split Step 4 into 4. Online Measurement & 5. Offline Measurement) */}
      <div className="grid grid-cols-5 bg-gray-50 border-b border-gray-100 text-center text-[10px] font-bold text-gray-500">
        <button
          type="button"
          onClick={() => setStep(1)}
          className={`py-2.5 px-1 border-b-2 transition-all cursor-pointer ${
            step === 1 ? 'border-purple-600 text-purple-900 bg-purple-50/50 font-black' : 'border-transparent hover:text-gray-900'
          }`}
        >
          1. General Registry
        </button>
        <button
          type="button"
          onClick={() => setStep(2)}
          className={`py-2.5 px-1 border-b-2 transition-all cursor-pointer ${
            step === 2 ? 'border-purple-600 text-purple-900 bg-purple-50/50 font-black' : 'border-transparent hover:text-gray-900'
          }`}
        >
          2. Engineering Logs
        </button>
        <button
          type="button"
          onClick={() => setStep(3)}
          className={`py-2.5 px-1 border-b-2 transition-all cursor-pointer ${
            step === 3 ? 'border-purple-600 text-purple-900 bg-purple-50/50 font-black' : 'border-transparent hover:text-gray-900'
          }`}
        >
          3. Visual & Thermal
        </button>
        <button
          type="button"
          onClick={() => setStep(4)}
          className={`py-2.5 px-1 border-b-2 transition-all cursor-pointer ${
            step === 4 ? 'border-purple-600 text-purple-900 bg-purple-50/50 font-black' : 'border-transparent hover:text-gray-900'
          }`}
        >
          4. Online Measurement
        </button>
        <button
          type="button"
          onClick={() => setStep(5)}
          className={`py-2.5 px-1 border-b-2 transition-all cursor-pointer ${
            step === 5 ? 'border-indigo-600 text-indigo-900 bg-indigo-50/50 font-black' : 'border-transparent hover:text-gray-900'
          }`}
        >
          5. Offline Measurement
        </button>
      </div>

      <div className="p-6">
        {/* IDENTIFIED EQUIPMENT IDENTITY HEADER BOX (GRAY BACKGROUND, LOCKED) */}
        <div className="bg-gray-100 border border-gray-300 rounded-xl p-4 shadow-sm mb-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-gray-200 pb-2.5 mb-3">
            <div className="flex items-center gap-2">
              <div className="p-1.5 bg-gray-200 rounded-lg text-gray-700">
                <Lock className="w-4 h-4" />
              </div>
              <div>
                <h4 className="text-xs font-bold text-gray-900 uppercase tracking-wider flex items-center gap-2">
                  <span>Target Equipment Identity Data</span>
                  {user.role === 'Admin' ? (
                    <span className="text-[10px] bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-md font-semibold">
                      Admin Edit Mode Available
                    </span>
                  ) : (
                    <span className="text-[10px] bg-gray-200 text-gray-700 px-2 py-0.5 rounded-md font-semibold">
                      Locked (Un-editable)
                    </span>
                  )}
                </h4>
                <p className="text-[10px] text-gray-500">
                  Target equipment identity locked for logging telemetry. {user.role !== 'Admin' ? 'Only Admin can modify these identifiers.' : ''}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {user.role === 'Admin' && (
                <button
                  type="button"
                  onClick={() => setAdminUnlockIdentity(!adminUnlockIdentity)}
                  className={`px-2.5 py-1 text-[10px] font-bold rounded-lg border transition-all cursor-pointer flex items-center gap-1 ${
                    adminUnlockIdentity 
                      ? 'bg-amber-100 border-amber-300 text-amber-900' 
                      : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50'
                  }`}
                >
                  {adminUnlockIdentity ? <Unlock className="w-3 h-3 text-amber-600" /> : <Lock className="w-3 h-3" />}
                  <span>{adminUnlockIdentity ? 'Lock Identity' : 'Admin Unlock & Edit'}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setIsAssetIdentified(false);
                  setSelectedAsset(null);
                  setAdminUnlockIdentity(false);
                }}
                className="px-2.5 py-1 bg-white border border-gray-300 text-gray-700 hover:bg-gray-50 text-[10px] font-bold rounded-lg transition-all cursor-pointer flex items-center gap-1"
              >
                <Search className="w-3 h-3" />
                <span>Search Another Equipment</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {/* 1. PEA Number */}
            <div className="flex flex-col gap-1">
              <label className="text-[10px] font-bold text-gray-600 uppercase tracking-wider flex items-center justify-between">
                <span>PEA Number</span>
                <Lock className="w-3 h-3 text-gray-400" />
              </label>
              <input
                type="text"
                readOnly={user.role !== 'Admin' || !adminUnlockIdentity}
                disabled={user.role !== 'Admin' || !adminUnlockIdentity}
                value={peaNumber}
                onChange={e => setPeaNumber(e.target.value)}
                className={`w-full border rounded-lg px-2.5 py-1.5 text-xs font-mono font-bold transition-all ${
                  user.role !== 'Admin' || !adminUnlockIdentity
                    ? 'bg-gray-200 text-gray-800 border-gray-300 cursor-not-allowed'
                    : 'bg-white text-purple-900 border-purple-400 ring-2 ring-purple-200'
                }`}
              />
            </div>

            {/* 2. Equipment ID */}
            <div className="flex flex-col gap-1">
              <label className="text-[10px] font-bold text-gray-600 uppercase tracking-wider flex items-center justify-between">
                <span>Equipment ID</span>
                <Lock className="w-3 h-3 text-gray-400" />
              </label>
              <input
                type="text"
                readOnly={user.role !== 'Admin' || !adminUnlockIdentity}
                disabled={user.role !== 'Admin' || !adminUnlockIdentity}
                value={computedEquipmentId || selectedAsset?.equipmentId || ''}
                className={`w-full border rounded-lg px-2.5 py-1.5 text-xs font-mono font-bold transition-all ${
                  user.role !== 'Admin' || !adminUnlockIdentity
                    ? 'bg-gray-200 text-gray-800 border-gray-300 cursor-not-allowed'
                    : 'bg-white text-purple-900 border-purple-400 ring-2 ring-purple-200'
                }`}
              />
            </div>

            {/* 3. ADS Number (ADS) */}
            <div className="flex flex-col gap-1">
              <label className="text-[10px] font-bold text-gray-600 uppercase tracking-wider flex items-center justify-between">
                <span>ADS Number (ADS)</span>
                <Lock className="w-3 h-3 text-gray-400" />
              </label>
              <input
                type="text"
                readOnly={user.role !== 'Admin' || !adminUnlockIdentity}
                disabled={user.role !== 'Admin' || !adminUnlockIdentity}
                value={adsNumber}
                onChange={e => setAdsNumber(e.target.value)}
                className={`w-full border rounded-lg px-2.5 py-1.5 text-xs font-mono font-bold transition-all ${
                  user.role !== 'Admin' || !adminUnlockIdentity
                    ? 'bg-gray-200 text-gray-800 border-gray-300 cursor-not-allowed'
                    : 'bg-white text-purple-900 border-purple-400 ring-2 ring-purple-200'
                }`}
              />
            </div>

            {/* 4. Asset Number / AA */}
            <div className="flex flex-col gap-1">
              <label className="text-[10px] font-bold text-gray-600 uppercase tracking-wider flex items-center justify-between">
                <span>Asset Number (AA)</span>
                <Lock className="w-3 h-3 text-gray-400" />
              </label>
              <input
                type="text"
                readOnly={user.role !== 'Admin' || !adminUnlockIdentity}
                disabled={user.role !== 'Admin' || !adminUnlockIdentity}
                value={assetNumber}
                onChange={e => setAssetNumber(e.target.value)}
                className={`w-full border rounded-lg px-2.5 py-1.5 text-xs font-mono font-bold transition-all ${
                  user.role !== 'Admin' || !adminUnlockIdentity
                    ? 'bg-gray-200 text-gray-800 border-gray-300 cursor-not-allowed'
                    : 'bg-white text-purple-900 border-purple-400 ring-2 ring-purple-200'
                }`}
              />
            </div>
          </div>
        </div>

        {statusMessage && (
          <div className="bg-purple-50 text-purple-700 border border-purple-100 p-3 rounded-lg text-xs font-semibold flex items-center gap-2 mb-5">
            <Loader2 className="w-4 h-4 animate-spin shrink-0" />
            <span>{statusMessage}</span>
          </div>
        )}

        <form onSubmit={handleSubmitForm} className="space-y-6">
          {/* STEP 1: GENERAL INFORMATION */}
          {step === 1 && (
            <div className="space-y-4 animate-fadeIn">
              <div className="border-b border-gray-100 pb-2 mb-3">
                <h4 className="text-xs font-bold text-gray-900 uppercase">Step 1: General Information Registry</h4>
                <p className="text-[10px] text-gray-400">Configure key identifying indicators of the cable or termination unit</p>
              </div>

              {/* Grid 1 */}
              <div className="grid grid-cols-2 gap-4">
                <div className="flex flex-col gap-1.5">
                  <label className="text-[10px] font-bold text-gray-500 uppercase flex items-center justify-between">
                    <span>PEA Operator Name</span>
                    <span className="text-[9px] font-semibold text-gray-400 bg-gray-100 px-1.5 py-0.5 rounded flex items-center gap-1">
                      <Lock className="w-2.5 h-2.5" /> Locked
                    </span>
                  </label>
                  <div className="relative">
                    <User className="absolute left-2.5 top-2.5 w-3.5 h-3.5 text-gray-400" />
                    <input
                      type="text"
                      disabled
                      value={user.name}
                      className="w-full bg-gray-100 border border-gray-200 rounded-lg py-2 pl-8 pr-3 text-xs font-semibold text-gray-600 cursor-not-allowed"
                    />
                  </div>
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className="text-[10px] font-bold text-gray-500 uppercase flex items-center justify-between">
                    <span>Voltage Level (kV)</span>
                    <span className="text-[9px] font-semibold text-gray-400 bg-gray-100 px-1.5 py-0.5 rounded flex items-center gap-1">
                      <Lock className="w-2.5 h-2.5" /> Locked
                    </span>
                  </label>
                  <select
                    value={voltage}
                    disabled={!adminUnlockIdentity}
                    onChange={e => setVoltage(e.target.value)}
                    className={`rounded-lg py-2 px-3 text-xs font-medium focus:outline-hidden transition-all ${
                      !adminUnlockIdentity
                        ? 'bg-gray-100 text-gray-600 border-gray-200 cursor-not-allowed'
                        : 'bg-white text-gray-900 border-purple-400 ring-2 ring-purple-200'
                    }`}
                  >
                    <option value="115">115 kV (Transmission)</option>
                    <option value="33">33 kV (Distribution)</option>
                    <option value="22">22 kV (Distribution)</option>
                    <option value="0.4">0.4 kV (Low Voltage)</option>
                  </select>
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className="text-[10px] font-bold text-gray-500 uppercase flex items-center justify-between">
                    <span>PEA Area</span>
                    <span className="text-[9px] font-semibold text-gray-400 bg-gray-100 px-1.5 py-0.5 rounded flex items-center gap-1">
                      <Lock className="w-2.5 h-2.5" /> Locked
                    </span>
                  </label>
                  <select
                    value={selectedArea}
                    disabled={!adminUnlockIdentity}
                    onChange={e => setSelectedArea(e.target.value)}
                    className={`rounded-lg py-2 px-3 text-xs font-medium focus:outline-hidden transition-all ${
                      !adminUnlockIdentity
                        ? 'bg-gray-100 text-gray-600 border-gray-200 cursor-not-allowed'
                        : 'bg-white text-gray-900 border-purple-400 ring-2 ring-purple-200'
                    }`}
                  >
                    {PEA_AREAS.map(area => (
                      <option key={area} value={area}>{area}</option>
                    ))}
                  </select>
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className="text-[10px] font-bold text-gray-500 uppercase flex items-center justify-between">
                    <span>PEA City / Province</span>
                    <span className="text-[9px] font-semibold text-gray-400 bg-gray-100 px-1.5 py-0.5 rounded flex items-center gap-1">
                      <Lock className="w-2.5 h-2.5" /> Locked
                    </span>
                  </label>
                  <select
                    value={city}
                    disabled={!adminUnlockIdentity}
                    onChange={e => setCity(e.target.value)}
                    className={`rounded-lg py-2 px-3 text-xs font-medium focus:outline-hidden transition-all ${
                      !adminUnlockIdentity
                        ? 'bg-gray-100 text-gray-600 border-gray-200 cursor-not-allowed'
                        : 'bg-white text-gray-900 border-purple-400 ring-2 ring-purple-200'
                    }`}
                  >
                    {(PEA_AREA_CITIES[selectedArea] || []).map(c => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className="text-[10px] font-bold text-gray-500 uppercase flex items-center justify-between">
                    <span>Equipment Type</span>
                    <span className="text-[9px] font-semibold text-gray-400 bg-gray-100 px-1.5 py-0.5 rounded flex items-center gap-1">
                      <Lock className="w-2.5 h-2.5" /> Locked
                    </span>
                  </label>
                  <select
                    value={eqType}
                    disabled={!adminUnlockIdentity}
                    onChange={e => setEqType(e.target.value as EquipmentType)}
                    className={`rounded-lg py-2 px-3 text-xs font-medium focus:outline-hidden transition-all ${
                      !adminUnlockIdentity
                        ? 'bg-gray-100 text-gray-600 border-gray-200 cursor-not-allowed'
                        : 'bg-white text-gray-900 border-purple-400 ring-2 ring-purple-200'
                    }`}
                  >
                    {getAvailableEquipmentTypes(voltage).map(t => (
                      <option key={t} value={t}>{t}</option>
                    ))}
                  </select>
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className="text-[10px] font-bold text-purple-900 uppercase flex items-center justify-between">
                    <span>Manufacturer Brand</span>
                    <span className="text-[9px] font-semibold text-purple-700 bg-purple-50 px-1.5 py-0.5 rounded">
                      Editable
                    </span>
                  </label>
                  <select
                    value={brand}
                    onChange={e => {
                      const newB = e.target.value;
                      setBrand(newB);
                      const defaultCountry = getDefaultCountryForManufacturer(newB);
                      if (defaultCountry) {
                        setCountry(defaultCountry);
                      }
                    }}
                    className="bg-white border border-gray-300 rounded-lg py-2 px-3 text-xs font-medium text-gray-800 focus:outline-hidden focus:border-purple-600 focus:ring-1 focus:ring-purple-600 shadow-xs"
                  >
                    {getManufacturersForEquipmentType(eqType).map(m => (
                      <option key={m} value={m}>{m}</option>
                    ))}
                  </select>
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className="text-[10px] font-bold text-purple-900 uppercase flex items-center justify-between">
                    <span>Country of Origin</span>
                    <span className="text-[9px] font-semibold text-purple-700 bg-purple-50 px-1.5 py-0.5 rounded">
                      Editable
                    </span>
                  </label>
                  <select
                    value={country}
                    onChange={e => setCountry(e.target.value)}
                    className="bg-white border border-gray-300 rounded-lg py-2 px-3 text-xs font-medium text-gray-800 focus:outline-hidden focus:border-purple-600 focus:ring-1 focus:ring-purple-600 shadow-xs"
                  >
                    {COUNTRIES_OF_ORIGIN.map(c => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className="text-[10px] font-bold text-purple-900 uppercase flex items-center justify-between">
                    <span>Phase (Col AI)</span>
                    <span className="text-[9px] font-semibold text-purple-700 bg-purple-50 px-1.5 py-0.5 rounded">
                      Editable
                    </span>
                  </label>
                  <select
                    value={phase}
                    onChange={e => setPhase(e.target.value)}
                    className="bg-white border border-gray-300 rounded-lg py-2 px-3 text-xs font-medium text-gray-800 focus:outline-hidden focus:border-purple-600 focus:ring-1 focus:ring-purple-600 shadow-xs"
                  >
                    <option value="">-- Select Phase --</option>
                    {PHASE_OPTIONS.map(p => (
                      <option key={p} value={p}>{p}</option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Grid 2 */}
              <div className="grid grid-cols-3 gap-4 border-t border-gray-50 pt-4">
                <div className="flex flex-col gap-1.5 col-span-1">
                  <label className="text-[10px] font-bold text-gray-500 uppercase flex items-center justify-between">
                    <span>Location Type</span>
                    <span className="text-[9px] font-semibold text-gray-400 bg-gray-100 px-1.5 py-0.5 rounded flex items-center gap-1">
                      <Lock className="w-2.5 h-2.5" /> Locked
                    </span>
                  </label>
                  <select
                    value={locationType}
                    disabled={!adminUnlockIdentity}
                    onChange={e => setLocationType(e.target.value as LocationType)}
                    className={`rounded-lg py-2 px-3 text-xs font-medium focus:outline-hidden transition-all ${
                      !adminUnlockIdentity
                        ? 'bg-gray-100 text-gray-600 border-gray-200 cursor-not-allowed'
                        : 'bg-white text-gray-900 border-purple-400 ring-2 ring-purple-200'
                    }`}
                  >
                    <option value="Substation">Substation</option>
                    <option value="Transmission Line">Transmission Line</option>
                    <option value="Distribution Line">Distribution Line</option>
                  </select>
                </div>

                <div className="flex flex-col gap-1.5 col-span-2">
                  <label className="text-[10px] font-bold text-purple-900 uppercase flex items-center justify-between">
                    <span>Substation Name / Segment</span>
                    <span className="text-[9px] font-semibold text-purple-700 bg-purple-50 px-1.5 py-0.5 rounded">
                      Editable
                    </span>
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Chiang Mai 2 Substation"
                    value={substation}
                    onChange={e => setSubstation(e.target.value)}
                    className="bg-white border border-gray-300 rounded-lg py-2 px-3 text-xs font-medium text-gray-800 focus:outline-hidden focus:border-purple-600 focus:ring-1 focus:ring-purple-600 shadow-xs"
                  />
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="text-[10px] font-bold text-purple-900 uppercase flex items-center justify-between">
                  <span>Landmark / Geographic details</span>
                  <span className="text-[9px] font-semibold text-purple-700 bg-purple-50 px-1.5 py-0.5 rounded">
                    Editable
                  </span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Opposite BigC Main Expressway Highway Room 107"
                  value={landmark}
                  onChange={e => setLandmark(e.target.value)}
                  className="bg-white border border-gray-300 rounded-lg py-2 px-3 text-xs font-medium text-gray-800 focus:outline-hidden focus:border-purple-600 focus:ring-1 focus:ring-purple-600 shadow-xs"
                />
              </div>

              {/* GPS Auto-detector */}
              <div className="grid grid-cols-2 gap-4 border-t border-gray-50 pt-4">
                <div className="flex flex-col gap-1.5 col-span-2">
                  <div className="flex justify-between items-center">
                    <label className="text-[10px] font-bold text-gray-500 uppercase flex items-center gap-1.5">
                      <span>GPS Coordinates</span>
                      <span className="text-[9px] font-semibold text-gray-400 bg-gray-100 px-1.5 py-0.5 rounded flex items-center gap-1">
                        <Lock className="w-2.5 h-2.5" /> Locked
                      </span>
                    </label>
                    {adminUnlockIdentity && (
                      <button
                        type="button"
                        onClick={detectGPS}
                        className="text-[10px] text-purple-700 hover:text-purple-900 font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <MapPin className="w-3.5 h-3.5" />
                        Auto-detect Location
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <input
                      type="number"
                      step="any"
                      required
                      readOnly={!adminUnlockIdentity}
                      disabled={!adminUnlockIdentity}
                      placeholder="Latitude (e.g. 18.7883)"
                      value={gpsLat}
                      onChange={e => setGpsLat(e.target.value)}
                      className={`rounded-lg py-2 px-3 text-xs font-medium transition-all ${
                        !adminUnlockIdentity
                          ? 'bg-gray-100 text-gray-600 border border-gray-200 cursor-not-allowed'
                          : 'bg-white text-gray-900 border border-purple-400 ring-2 ring-purple-200'
                      }`}
                    />
                    <input
                      type="number"
                      step="any"
                      required
                      readOnly={!adminUnlockIdentity}
                      disabled={!adminUnlockIdentity}
                      placeholder="Longitude (e.g. 98.9853)"
                      value={gpsLng}
                      onChange={e => setGpsLng(e.target.value)}
                      className={`rounded-lg py-2 px-3 text-xs font-medium transition-all ${
                        !adminUnlockIdentity
                          ? 'bg-gray-100 text-gray-600 border border-gray-200 cursor-not-allowed'
                          : 'bg-white text-gray-900 border border-purple-400 ring-2 ring-purple-200'
                      }`}
                    />
                  </div>
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className="text-[10px] font-bold text-purple-900 uppercase flex items-center justify-between">
                    <span>Registration Year</span>
                    <span className="text-[9px] font-semibold text-purple-700 bg-purple-50 px-1.5 py-0.5 rounded">
                      Editable
                    </span>
                  </label>
                  <input
                    type="number"
                    required
                    placeholder="e.g. 2018"
                    value={regYear}
                    onChange={e => setRegYear(parseInt(e.target.value) || new Date().getFullYear())}
                    className="bg-white border border-gray-300 rounded-lg py-2 px-3 text-xs font-medium text-gray-800 focus:outline-hidden focus:border-purple-600 focus:ring-1 focus:ring-purple-600 shadow-xs"
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className="text-[10px] font-bold text-gray-500 uppercase flex items-center justify-between">
                    <span>PEA Number (ID)</span>
                    <span className="text-[9px] font-semibold text-gray-400 bg-gray-100 px-1.5 py-0.5 rounded flex items-center gap-1">
                      <Lock className="w-2.5 h-2.5" /> Locked
                    </span>
                  </label>
                  <input
                    type="text"
                    required={eqType !== 'Distribution Circuit'}
                    disabled={!adminUnlockIdentity}
                    readOnly={!adminUnlockIdentity}
                    placeholder="e.g. PEA-N1-UG01"
                    value={peaNumber}
                    onChange={e => setPeaNumber(e.target.value)}
                    className="bg-gray-100 border border-gray-200 rounded-lg py-2 px-3 text-xs font-mono font-bold text-gray-800 focus:outline-hidden focus:border-purple-600 disabled:opacity-75 disabled:bg-gray-100 cursor-not-allowed"
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className="text-[10px] font-bold text-gray-500 uppercase flex items-center justify-between">
                    <span>ADS Number (ADS)</span>
                    <span className="text-[9px] font-semibold text-gray-400 bg-gray-100 px-1.5 py-0.5 rounded flex items-center gap-1">
                      <Lock className="w-2.5 h-2.5" /> Locked
                    </span>
                  </label>
                  <input
                    type="text"
                    required
                    disabled={!adminUnlockIdentity}
                    readOnly={!adminUnlockIdentity}
                    placeholder="e.g. ADS-98201"
                    value={adsNumber}
                    onChange={e => setAdsNumber(e.target.value)}
                    className="bg-gray-100 border border-gray-200 rounded-lg py-2 px-3 text-xs font-mono font-bold text-gray-800 focus:outline-hidden focus:border-purple-600 disabled:opacity-75 disabled:bg-gray-100 cursor-not-allowed"
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className="text-[10px] font-bold text-gray-500 uppercase flex items-center justify-between">
                    <span>Asset Number (AA)</span>
                    <span className="text-[9px] font-semibold text-gray-400 bg-gray-100 px-1.5 py-0.5 rounded flex items-center gap-1">
                      <Lock className="w-2.5 h-2.5" /> Locked
                    </span>
                  </label>
                  <input
                    type="text"
                    disabled={!adminUnlockIdentity}
                    readOnly={!adminUnlockIdentity}
                    placeholder="e.g. AA-1001"
                    value={assetNumber}
                    onChange={e => setAssetNumber(e.target.value)}
                    className="bg-gray-100 border border-gray-200 rounded-lg py-2 px-3 text-xs font-mono font-bold text-gray-800 focus:outline-hidden focus:border-purple-600 disabled:opacity-75 disabled:bg-gray-100 cursor-not-allowed"
                  />
                </div>
              </div>

              {/* Expandable Advanced General Fields */}
              <div className="border-t border-gray-100 pt-4 mt-2">
                <button
                  type="button"
                  onClick={() => setShowAdvanced(!showAdvanced)}
                  className="flex items-center gap-2 text-xs font-black text-purple-900 hover:text-purple-950 cursor-pointer transition-all uppercase tracking-wider"
                >
                  <span className="text-[9px]">{showAdvanced ? '▼' : '▶'}</span>
                  <span>Advanced Cable Specification ({15} Optional Fields)</span>
                </button>

                {showAdvanced && (
                  <div className="grid grid-cols-2 md:grid-cols-3 gap-4 pt-3 mt-1 animate-fadeIn">
                    <div className="flex flex-col gap-1.5">
                      <label className="text-[9px] font-bold text-gray-400 uppercase">Production Month</label>
                      <input
                        type="month"
                        value={productionMonth}
                        onChange={e => setProductionMonth(e.target.value)}
                        className="bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-2.5 text-xs font-medium text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white"
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label className="text-[9px] font-bold text-gray-400 uppercase">Installation Date (Col R)</label>
                      <input
                        type="text"
                        placeholder="dd/mm/yyyy"
                        value={installationDate}
                        onChange={e => setInstallationDate(e.target.value)}
                        className="bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-2.5 text-xs font-medium text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white"
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label className="text-[9px] font-bold text-gray-400 uppercase">WBS Code</label>
                      <input
                        type="text"
                        placeholder="e.g. WBS-N1-998"
                        value={wbs}
                        onChange={e => setWbs(e.target.value)}
                        className="bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-2.5 text-xs font-medium text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white"
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label className="text-[9px] font-bold text-gray-400 uppercase">Business Type</label>
                      <input
                        type="text"
                        placeholder="e.g. Government / Utility"
                        value={businessType}
                        onChange={e => setBusinessType(e.target.value)}
                        className="bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-2.5 text-xs font-medium text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white"
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label className="text-[9px] font-bold text-gray-400 uppercase">Cost Center</label>
                      <input
                        type="text"
                        placeholder="e.g. CC-7041"
                        value={costCenter}
                        onChange={e => setCostCenter(e.target.value)}
                        className="bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-2.5 text-xs font-medium text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white"
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label className="text-[9px] font-bold text-gray-400 uppercase">GIS Tag</label>
                      <input
                        type="text"
                        placeholder="e.g. GIS-CM2-881"
                        value={gistag}
                        onChange={e => setGistag(e.target.value)}
                        className="bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-2.5 text-xs font-medium text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white"
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label className="text-[9px] font-bold text-gray-400 uppercase">Asset Class</label>
                      <input
                        type="text"
                        placeholder="e.g. Class 1 High Voltage"
                        value={assetClass}
                        onChange={e => setAssetClass(e.target.value)}
                        className="bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-2.5 text-xs font-medium text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white"
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label className="text-[9px] font-bold text-gray-400 uppercase">Contract Number</label>
                      <input
                        type="text"
                        placeholder="e.g. CN-88219"
                        value={contractNumber}
                        onChange={e => setContractNumber(e.target.value)}
                        className="bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-2.5 text-xs font-medium text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white"
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label className="text-[9px] font-bold text-gray-400 uppercase">Feeder</label>
                      <input
                        type="text"
                        placeholder="e.g. FDR-09"
                        value={feeder}
                        onChange={e => setFeeder(e.target.value)}
                        className="bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-2.5 text-xs font-medium text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white"
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label className="text-[9px] font-bold text-gray-400 uppercase">Substation ID</label>
                      <input
                        type="text"
                        placeholder="e.g. SUB-CM2"
                        value={substationId}
                        onChange={e => setSubstationId(e.target.value)}
                        className="bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-2.5 text-xs font-medium text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white"
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label className="text-[9px] font-bold text-gray-400 uppercase">Operate ID</label>
                      <input
                        type="text"
                        placeholder="e.g. OP-991"
                        value={operateId}
                        onChange={e => setOperateId(e.target.value)}
                        className="bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-2.5 text-xs font-medium text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white"
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label className="text-[9px] font-bold text-gray-400 uppercase">Serial Number</label>
                      <input
                        type="text"
                        placeholder="e.g. SN-882180"
                        value={serialNumber}
                        onChange={e => setSerialNumber(e.target.value)}
                        className="bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-2.5 text-xs font-medium text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white"
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label className="text-[9px] font-bold text-gray-400 uppercase">Model</label>
                      <input
                        type="text"
                        placeholder="e.g. MOD-XL-9"
                        value={model}
                        onChange={e => setModel(e.target.value)}
                        className="bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-2.5 text-xs font-medium text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white"
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label className="text-[9px] font-bold text-gray-400 uppercase">Work Order</label>
                      <input
                        type="text"
                        placeholder="e.g. WO-77621"
                        value={workOrder}
                        onChange={e => setWorkOrder(e.target.value)}
                        className="bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-2.5 text-xs font-medium text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white"
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label className="text-[9px] font-bold text-gray-400 uppercase">Size (Col AE)</label>
                      <input
                        type="text"
                        placeholder="e.g. 400 sq.mm"
                        value={size}
                        onChange={e => setSize(e.target.value)}
                        className="bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-2.5 text-xs font-medium text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white"
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label className="text-[9px] font-bold text-gray-400 uppercase">Asset Value (Col AF)</label>
                      <input
                        type="text"
                        placeholder="e.g. 2,500,000 THB"
                        value={assetValue}
                        onChange={e => setAssetValue(e.target.value)}
                        className="bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-2.5 text-xs font-medium text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white"
                      />
                    </div>
                    <div className="flex flex-col gap-1.5 sm:col-span-2">
                      <label className="text-[9px] font-bold text-amber-700 uppercase flex items-center justify-between">
                        <span>Engineering Cloud Storage QR Document Link (Col AH)</span>
                      </label>
                      <input
                        type="url"
                        placeholder="e.g. https://drive.google.com/... (As-built drawings, catalog)"
                        value={qrDocument}
                        onChange={e => setQrDocument(e.target.value)}
                        className="bg-amber-50/50 border border-amber-200 rounded-lg py-1.5 px-2.5 text-xs font-mono text-gray-800 focus:outline-hidden focus:border-amber-500 focus:bg-white"
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Computed ID Preview */}
              <div className="bg-purple-50/50 border border-purple-100 rounded-lg p-3 text-xs mt-3 flex justify-between items-center">
                <div>
                  <span className="text-[9px] font-black text-purple-700 uppercase block tracking-wider">Auto-Compiled unique Equipment ID</span>
                  <span className="font-mono font-bold text-purple-900 mt-0.5 block">{computedEquipmentId}</span>
                </div>
                <Sparkles className="w-5 h-5 text-purple-700" />
              </div>
            </div>
          )}

          {/* STEP 2: ENGINEERING PARAMETERS */}
          {step === 2 && (
            <div className="space-y-4 animate-fadeIn">
              <div className="border-b border-gray-100 pb-2 mb-3">
                <h4 className="text-xs font-bold text-gray-900 uppercase">Step 2: Engineering Information & Field Measurements</h4>
                <p className="text-[10px] text-gray-400">Provide real field test results to compute the Health Index accurately</p>
              </div>

              {/* Grid 1 */}
              <div className="grid grid-cols-2 gap-4">
                <div className="flex flex-col gap-1.5">
                  <label className="text-[10px] font-bold text-gray-400 uppercase">Load Current (Amps)</label>
                  <input
                    type="number"
                    required
                    placeholder="e.g. 180"
                    value={loadCurrent}
                    onChange={e => setLoadCurrent(e.target.value)}
                    className="bg-gray-50 border border-gray-200 rounded-lg py-2 px-3 text-xs font-medium text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white"
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <div className="flex justify-between">
                    <label className="text-[10px] font-bold text-gray-400 uppercase">Sheath Current (Amps)</label>
                    {alerts.highSheathRatio && (
                      <span className="text-[9px] font-bold text-orange-500 flex items-center gap-0.5">
                        <AlertTriangle className="w-3 h-3" /> Ratio &gt; 30%
                      </span>
                    )}
                  </div>
                  <input
                    type="number"
                    required
                    placeholder="e.g. 12"
                    value={sheathCurrent}
                    onChange={e => setSheathCurrent(e.target.value)}
                    className={`bg-gray-50 border rounded-lg py-2 px-3 text-xs font-medium text-gray-700 focus:outline-hidden focus:bg-white ${
                      alerts.highSheathRatio ? 'border-orange-300 focus:border-orange-600' : 'border-gray-200 focus:border-purple-600'
                    }`}
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <div className="flex justify-between">
                    <label className="text-[10px] font-bold text-gray-400 uppercase">Surface Temperature (°C)</label>
                    {alerts.highTemp && (
                      <span className="text-[9px] font-bold text-red-500 flex items-center gap-0.5">
                        <AlertTriangle className="w-3 h-3" /> Hotspot &gt; 70°C
                      </span>
                    )}
                  </div>
                  <input
                    type="number"
                    required
                    placeholder="e.g. 45"
                    value={surfaceTemp}
                    onChange={e => setSurfaceTemp(e.target.value)}
                    className={`bg-gray-50 border rounded-lg py-2 px-3 text-xs font-medium text-gray-700 focus:outline-hidden focus:bg-white ${
                      alerts.highTemp ? 'border-red-300 focus:border-red-600' : 'border-gray-200 focus:border-purple-600'
                    }`}
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <div className="flex justify-between">
                    <label className="text-[10px] font-bold text-gray-400 uppercase">External PD Discharge (pC)</label>
                    {alerts.highDischarge && (
                      <span className="text-[9px] font-bold text-red-500 flex items-center gap-0.5">
                        <AlertTriangle className="w-3 h-3" /> PD Elevated
                      </span>
                    )}
                  </div>
                  <input
                    type="number"
                    required
                    placeholder="e.g. 8"
                    value={discharge}
                    onChange={e => setDischarge(e.target.value)}
                    className={`bg-gray-50 border rounded-lg py-2 px-3 text-xs font-medium text-gray-700 focus:outline-hidden focus:bg-white ${
                      alerts.highDischarge ? 'border-red-300 focus:border-red-600' : 'border-gray-200 focus:border-purple-600'
                    }`}
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className="text-[10px] font-bold text-gray-400 uppercase">Online PD Result Pattern</label>
                  <select
                    value={pdResult}
                    onChange={e => setPdResult(e.target.value as PDResultType)}
                    className="bg-gray-50 border border-gray-200 rounded-lg py-2 px-3 text-xs font-medium text-gray-700 focus:outline-hidden focus:border-purple-600"
                  >
                    <option value="None">None (Normal)</option>
                    <option value="Corona">Corona Discharge</option>
                    <option value="Surface">Surface Discharge</option>
                    <option value="Void">Void (Cavity) Discharge</option>
                    <option value="Internal">Internal (Insulation) PD</option>
                    <option value="Treeing">Treeing (Severe Degradation)</option>
                  </select>
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className="text-[10px] font-bold text-gray-400 uppercase">Online PD amplitude (pC / mV)</label>
                  <input
                    type="number"
                    step="any"
                    required
                    placeholder="e.g. 150"
                    value={onlinePdAmplitude}
                    onChange={e => setOnlinePdAmplitude(e.target.value)}
                    className="bg-gray-50 border border-gray-200 rounded-lg py-2 px-3 text-xs font-medium text-gray-700 focus:outline-hidden focus:border-purple-600 focus:bg-white"
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <div className="flex justify-between">
                    <label className="text-[10px] font-bold text-gray-400 uppercase">Insulation Resistance (G-Ohm)</label>
                    {alerts.lowInsulation && (
                      <span className="text-[9px] font-bold text-red-500 flex items-center gap-0.5">
                        <AlertTriangle className="w-3 h-3" /> Low Res &lt; 1 GOhm
                      </span>
                    )}
                  </div>
                  <input
                    type="number"
                    step="any"
                    required
                    placeholder="e.g. 12.5"
                    value={insulationRes}
                    onChange={e => setInsulationRes(e.target.value)}
                    className={`bg-gray-50 border rounded-lg py-2 px-3 text-xs font-medium text-gray-700 focus:outline-hidden focus:bg-white ${
                      alerts.lowInsulation ? 'border-red-300 focus:border-red-600' : 'border-gray-200 focus:border-purple-600'
                    }`}
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className="text-[10px] font-bold text-gray-400 uppercase">Tan Delta Result</label>
                  <select
                    value={tanDelta}
                    onChange={e => setTanDelta(e.target.value as TanDeltaResult)}
                    className="bg-gray-50 border border-gray-200 rounded-lg py-2 px-3 text-xs font-medium text-gray-700 focus:outline-hidden focus:border-purple-600"
                  >
                    <option value="No Action Required">No Action Required</option>
                    <option value="Further Study Advised">Further Study Advised</option>
                    <option value="Action Required">Action Required (Unstable)</option>
                  </select>
                </div>
              </div>

              {/* Warning flags callout */}
              {(alerts.highTemp || alerts.highDischarge || alerts.highSheathRatio || alerts.lowInsulation) && (
                <div className="bg-red-50 border border-red-100 rounded-lg p-3.5 space-y-2 mt-4 text-[11px] text-red-800">
                  <div className="font-bold flex items-center gap-1.5 uppercase tracking-wider text-xs">
                    <AlertTriangle className="w-4 h-4 text-red-600" />
                    High Operational Risk Factors Highlighted!
                  </div>
                  <ul className="list-disc pl-4 space-y-1">
                    {alerts.highTemp && <li>Joint or cable surface temperature is {surfaceTemp}°C. Hotspots can lead to rapid catastrophic thermal breakdown.</li>}
                    {alerts.highDischarge && <li>Partial discharge magnitude is {discharge} pC. Severe dielectric degradation alert.</li>}
                    {alerts.highSheathRatio && <li>Circulating sheath current ratio is excessive, inducing heat and operational loss.</li>}
                    {alerts.lowInsulation && <li>Insulation resistance is dangerously low at {insulationRes} GOhm. High risk of ground leakage.</li>}
                  </ul>
                </div>
              )}
            </div>
          )}

          {/* STEP 3: IMAGES */}
          {step === 3 && (
            <div className="space-y-4 animate-fadeIn">
              <div className="border-b border-gray-100 pb-2 mb-3">
                <h4 className="text-xs font-bold text-gray-900 uppercase">Step 3: Field Inspection Imaging</h4>
                <p className="text-[10px] text-gray-400">Take or upload visual photos and thermal thermograms linked to your Google Drive</p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Visual */}
                <div className="flex flex-col gap-2">
                  <label className="text-[10px] font-bold text-gray-400 uppercase block">Visual Asset Picture</label>
                  <div className="border-2 border-dashed border-gray-200 rounded-xl p-4 flex flex-col items-center justify-center text-center cursor-pointer hover:border-purple-300 relative min-h-[160px] overflow-hidden bg-gray-50/50">
                    {isProcessingVisual ? (
                      <div className="flex flex-col items-center justify-center gap-2 text-purple-700 z-10">
                        <Loader2 className="w-7 h-7 animate-spin" />
                        <span className="text-[11px] font-bold">Loading image preview...</span>
                      </div>
                    ) : visualPreview ? (
                      <>
                        <img
                          src={visualPreview}
                          alt="Visual Preview"
                          onError={() => {
                            setVisualPreview('');
                            setVisualPreviewNotice(
                              visualFile
                                ? `Attached ${visualFile.name} (preview unavailable in browser)`
                                : 'Preview unavailable in browser'
                            );
                          }}
                          className="absolute inset-0 w-full h-full object-cover"
                        />
                        <button
                          type="button"
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            setVisualFile(null);
                            setVisualPreview('');
                            setVisualPreviewNotice('');
                          }}
                          className="absolute top-2 right-2 z-20 bg-black/70 hover:bg-black text-white rounded-full px-2.5 py-1 cursor-pointer transition-colors"
                        >
                          <span className="text-[9px] font-black uppercase">Clear</span>
                        </button>
                      </>
                    ) : visualFile && visualPreviewNotice ? (
                      <>
                        <div className="flex flex-col items-center justify-center gap-1.5 px-3 z-10">
                          <ShieldCheck className="w-7 h-7 text-emerald-600" />
                          <span className="text-[11px] font-bold text-gray-800 break-all">{visualFile.name}</span>
                          <span className="text-[10px] text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-md">
                            {visualPreviewNotice}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            setVisualFile(null);
                            setVisualPreview('');
                            setVisualPreviewNotice('');
                          }}
                          className="absolute top-2 right-2 z-20 bg-black/70 hover:bg-black text-white rounded-full px-2.5 py-1 cursor-pointer transition-colors"
                        >
                          <span className="text-[9px] font-black uppercase">Clear</span>
                        </button>
                      </>
                    ) : (
                      <>
                        <Camera className="w-8 h-8 text-gray-300 mb-2" />
                        <span className="text-[11px] text-gray-700 font-bold block">Upload Field Photo</span>
                        <span className="text-[9px] text-gray-400 block mt-0.5">Drag & drop or Click (JPG, PNG, HEIC, WEBP)</span>
                      </>
                    )}
                    <input
                      type="file"
                      accept="image/*,.heic,.heif"
                      onChange={e => handleImageChange(e, 'visual')}
                      className="absolute inset-0 z-10 opacity-0 cursor-pointer w-full h-full"
                    />
                  </div>
                </div>

                {/* Thermal */}
                <div className="flex flex-col gap-2">
                  <label className="text-[10px] font-bold text-gray-400 uppercase block">Thermal Thermogram Scan</label>
                  <div className="border-2 border-dashed border-gray-200 rounded-xl p-4 flex flex-col items-center justify-center text-center cursor-pointer hover:border-purple-300 relative min-h-[160px] overflow-hidden bg-gray-50/50">
                    {isProcessingThermal ? (
                      <div className="flex flex-col items-center justify-center gap-2 text-purple-700 z-10">
                        <Loader2 className="w-7 h-7 animate-spin" />
                        <span className="text-[11px] font-bold">Loading image preview...</span>
                      </div>
                    ) : thermalPreview ? (
                      <>
                        <img
                          src={thermalPreview}
                          alt="Thermal Preview"
                          onError={() => {
                            setThermalPreview('');
                            setThermalPreviewNotice(
                              thermalFile
                                ? `Attached ${thermalFile.name} (preview unavailable in browser)`
                                : 'Preview unavailable in browser'
                            );
                          }}
                          className="absolute inset-0 w-full h-full object-cover"
                        />
                        <button
                          type="button"
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            setThermalFile(null);
                            setThermalPreview('');
                            setThermalPreviewNotice('');
                          }}
                          className="absolute top-2 right-2 z-20 bg-black/70 hover:bg-black text-white rounded-full px-2.5 py-1 cursor-pointer transition-colors"
                        >
                          <span className="text-[9px] font-black uppercase">Clear</span>
                        </button>
                      </>
                    ) : thermalFile && thermalPreviewNotice ? (
                      <>
                        <div className="flex flex-col items-center justify-center gap-1.5 px-3 z-10">
                          <ShieldCheck className="w-7 h-7 text-emerald-600" />
                          <span className="text-[11px] font-bold text-gray-800 break-all">{thermalFile.name}</span>
                          <span className="text-[10px] text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-md">
                            {thermalPreviewNotice}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            setThermalFile(null);
                            setThermalPreview('');
                            setThermalPreviewNotice('');
                          }}
                          className="absolute top-2 right-2 z-20 bg-black/70 hover:bg-black text-white rounded-full px-2.5 py-1 cursor-pointer transition-colors"
                        >
                          <span className="text-[9px] font-black uppercase">Clear</span>
                        </button>
                      </>
                    ) : (
                      <>
                        <Camera className="w-8 h-8 text-gray-300 mb-2" />
                        <span className="text-[11px] text-gray-700 font-bold block">Upload Thermogram Scan</span>
                        <span className="text-[9px] text-gray-400 block mt-0.5">Drag & drop or Click (JPG, PNG, HEIC, WEBP)</span>
                      </>
                    )}
                    <input
                      type="file"
                      accept="image/*,.heic,.heif"
                      onChange={e => handleImageChange(e, 'thermal')}
                      className="absolute inset-0 z-10 opacity-0 cursor-pointer w-full h-full"
                    />
                  </div>
                </div>
              </div>

              {/* Connected Google Drive Status Badge */}
              {googleToken && folderId ? (
                <div className="bg-emerald-50 text-emerald-700 border border-emerald-100 rounded-lg p-3 flex justify-between items-center text-xs mt-4">
                  <div className="flex items-center gap-1.5 font-bold">
                    <ShieldCheck className="w-4 h-4 text-emerald-600" />
                    Google Account Verified & Active
                  </div>
                  <span className="text-[9px] font-black tracking-widest uppercase bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-md">
                    Linked to Drive File Storage
                  </span>
                </div>
              ) : (
                <div className="bg-orange-50 text-orange-700 border border-orange-100 rounded-lg p-3 text-[11px] mt-4 leading-relaxed">
                  ⚠️ Google Account is currently disconnected. Uploaded files will be stored inside local browser memory, and fallback URLs will be saved in the sheet database.
                </div>
              )}
            </div>
          )}

          {/* STEP 4: ONLINE MEASUREMENT (Columns K to Q in PD & Diagnostic Data) */}
          {step === 4 && (
            <div className="space-y-6 animate-fadeIn">
              <div className="border-b border-gray-100 pb-2 mb-1">
                <div className="flex items-center gap-2">
                  <span className="bg-purple-100 text-purple-800 text-[10px] font-black uppercase px-2 py-0.5 rounded-sm">
                    Step 4 : Online Measurement (Tab 4 Columns K–Q)
                  </span>
                  <h4 className="text-xs font-bold text-gray-900 uppercase">
                    Online HFCT PRPD Pattern & PD Parameters
                  </h4>
                </div>
                <p className="text-[10px] text-gray-500 mt-1">
                  Upload online HFCT PRPD pattern image (Column K) and record online PD parameters (Columns L–Q: Phase, Amplitude, Pulse Rate, Phase Range, Defect Classification, and Severity).
                </p>
              </div>

              {/* SECTION A: ONLINE HFCT PRPD PATTERN DIAGNOSTICS */}
              <div className="bg-purple-50/40 border border-purple-100 rounded-2xl p-5 space-y-4">
                <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 border-b border-purple-100/80 pb-3">
                  <div>
                    <div className="flex items-center gap-1.5 text-purple-900 font-bold text-xs uppercase tracking-wide">
                      <Radio className="w-4 h-4 text-purple-700 animate-pulse" />
                      <span>Online HFCT PRPD Pattern & Telemetry (Columns K–Q)</span>
                    </div>
                    <p className="text-[10px] text-gray-500">
                      Phase Resolved Partial Discharge image and online sensor parameters
                    </p>
                  </div>

                  {/* Template Download Links */}
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={downloadPrpdCsvTemplate}
                      className="bg-white border border-purple-200 text-purple-800 hover:bg-purple-50 px-2.5 py-1 rounded-lg text-[10px] font-bold flex items-center gap-1 cursor-pointer transition-all shadow-xs"
                      title="Download standard CSV PRPD data input template"
                    >
                      <FileSpreadsheet className="w-3 h-3 text-emerald-600" />
                      <span>CSV Template</span>
                    </button>
                    <button
                      type="button"
                      onClick={downloadPrpdJsonTemplate}
                      className="bg-white border border-purple-200 text-purple-800 hover:bg-purple-50 px-2.5 py-1 rounded-lg text-[10px] font-bold flex items-center gap-1 cursor-pointer transition-all shadow-xs"
                      title="Download standard JSON sensor schema template"
                    >
                      <FileCode className="w-3 h-3 text-amber-600" />
                      <span>JSON Template</span>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* PRPD Image Upload Box (Col K) */}
                  <div className="space-y-1.5">
                    <label className="text-[10px] font-bold text-gray-600 uppercase block">
                      Col K: Online PRPD Pattern Image (.png, .jpg)
                    </label>
                    <div className="border-2 border-dashed border-purple-200 rounded-xl p-4 flex flex-col items-center justify-center text-center cursor-pointer hover:border-purple-400 relative min-h-[160px] overflow-hidden bg-white group">
                      {onlinePrpdPreview ? (
                        <>
                          <img src={onlinePrpdPreview} alt="PRPD Pattern" className="absolute inset-0 w-full h-full object-contain p-2 bg-slate-900" />
                          <div className="absolute top-2 right-2 bg-black/70 text-white rounded-md p-1 px-2 text-[9px] font-bold cursor-pointer" onClick={(e) => { e.stopPropagation(); setOnlinePrpdFile(null); setOnlinePrpdPreview(''); setAnalyzedPrpd(null); }}>
                            Clear
                          </div>
                        </>
                      ) : (
                        <>
                          <Activity className="w-8 h-8 text-purple-400 mb-2 group-hover:scale-110 transition-transform" />
                          <span className="text-xs text-purple-900 font-bold block">Upload PRPD Capture</span>
                          <span className="text-[9px] text-gray-400 block mt-0.5">Drag & drop or Click to choose PRPD image</span>
                        </>
                      )}
                      <input
                        type="file"
                        accept="image/*"
                        onChange={handlePrpdImageChange}
                        className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                      />
                    </div>
                  </div>

                  {/* PRPD Parameters & Analysis (Cols L to Q) */}
                  <div className="space-y-3 bg-white p-3.5 rounded-xl border border-purple-100">
                    <div className="flex justify-between items-center">
                      <span className="text-[10px] font-black text-purple-900 uppercase">Online PD Parameters (Cols L–Q)</span>
                      {isAnalyzingPrpd ? (
                        <span className="text-[9px] text-purple-600 flex items-center gap-1 font-bold">
                          <Loader2 className="w-3 h-3 animate-spin" /> Analyzing Image...
                        </span>
                      ) : analyzedPrpd ? (
                        <span className={`text-[9px] font-black px-2 py-0.5 rounded-full ${
                          analyzedPrpd.severity === 'Critical' ? 'bg-red-100 text-red-800' :
                          analyzedPrpd.severity === 'Warning' ? 'bg-orange-100 text-orange-800' :
                          analyzedPrpd.severity === 'Advisory' ? 'bg-amber-100 text-amber-800' :
                          'bg-emerald-100 text-emerald-800'
                        }`}>
                          {analyzedPrpd.severity} ({analyzedPrpd.confidence}% Match)
                        </span>
                      ) : null}
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                      <div className="flex flex-col gap-1">
                        <label className="text-[9px] font-bold text-gray-400 uppercase">Col L: Phase Channel</label>
                        <select
                          value={prpdChannel}
                          onChange={e => {
                            const val = e.target.value;
                            setPrpdChannel(val);
                            if (val === 'Channel 1' || val === 'Channel 4') setPrpdPhase('Phase A');
                            else if (val === 'Channel 2' || val === 'Channel 5') setPrpdPhase('Phase B');
                            else if (val === 'Channel 3' || val === 'Channel 6') setPrpdPhase('Phase C');
                            else setPrpdPhase('3-Phase');
                          }}
                          className="bg-gray-50 border border-purple-200 rounded-lg py-1.5 px-2 text-xs font-semibold text-purple-950"
                        >
                          <option value="Channel 1">Channel 1 (Phase A)</option>
                          <option value="Channel 2">Channel 2 (Phase B)</option>
                          <option value="Channel 3">Channel 3 (Phase C)</option>
                          <option value="Channel 4">Channel 4 (Phase A)</option>
                          <option value="Channel 5">Channel 5 (Phase B)</option>
                          <option value="Channel 6">Channel 6 (Phase C)</option>
                          <option value="3-Phase">3-Phase (All Channels)</option>
                        </select>
                      </div>

                      <div className="flex flex-col gap-1">
                        <label className="text-[9px] font-bold text-gray-400 uppercase">Col M: Peak Amplitude (mV/pC)</label>
                        <input
                          type="number"
                          step="any"
                          value={prpdPeakCharge}
                          onChange={e => setPrpdPeakCharge(e.target.value)}
                          className="bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-2 text-xs font-medium text-gray-700"
                          placeholder="e.g. 812.8"
                        />
                      </div>

                      <div className="flex flex-col gap-1">
                        <label className="text-[9px] font-bold text-gray-400 uppercase">Col N: Pulse Rate (pps)</label>
                        <input
                          type="number"
                          step="any"
                          value={prpdPulseRate}
                          onChange={e => setPrpdPulseRate(e.target.value)}
                          className="bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-2 text-xs font-medium text-gray-700"
                          placeholder="e.g. 263.73"
                        />
                      </div>

                      <div className="flex flex-col gap-1">
                        <label className="text-[9px] font-bold text-gray-400 uppercase">Col O: Phase Range</label>
                        <input
                          type="text"
                          value={prpdPhaseRange}
                          onChange={e => setPrpdPhaseRange(e.target.value)}
                          className="bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-2 text-xs font-medium text-gray-700"
                          placeholder="e.g. 15°-105°, 195°-285°"
                        />
                      </div>

                      <div className="flex flex-col gap-1">
                        <label className="text-[9px] font-bold text-gray-400 uppercase">Col P: Defect Classification</label>
                        <select
                          value={prpdDefectType}
                          onChange={e => setPrpdDefectType(e.target.value)}
                          className="bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-2 text-xs font-medium text-gray-700"
                        >
                          <option value="Surface Tracking / Bad Contacts">Surface Tracking / Bad Contacts</option>
                          <option value="Internal Void / Cavity">Internal Void / Cavity</option>
                          <option value="Corona / External Glow">Corona / External Glow</option>
                          <option value="Treeing Breakdown">Treeing Breakdown</option>
                          <option value="Background Noise / No Active Defect">Background Noise</option>
                        </select>
                      </div>

                      <div className="flex flex-col gap-1">
                        <label className="text-[9px] font-bold text-gray-400 uppercase">Col Q: Online PD Severity</label>
                        <select
                          value={prpdSeverity}
                          onChange={e => setPrpdSeverity(e.target.value as any)}
                          className="bg-gray-50 border border-gray-200 rounded-lg py-1.5 px-2 text-xs font-medium text-gray-700"
                        >
                          <option value="Normal">Normal</option>
                          <option value="Moderate">Moderate</option>
                          <option value="High">High</option>
                          <option value="Critical">Critical</option>
                        </select>
                      </div>
                    </div>

                    {analyzedPrpd && analyzedPrpd.findings.length > 0 && (
                      <div className="text-[10px] text-purple-900 bg-purple-50/70 p-2 rounded-lg space-y-0.5">
                        <span className="font-bold block">Smart Vision Diagnosis:</span>
                        {analyzedPrpd.findings.map((f, idx) => (
                          <div key={idx} className="flex items-start gap-1">
                            <span className="text-purple-600">•</span>
                            <span>{f}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* SECTION C: AUTO-GENERATED EXECUTIVE DIAGNOSTIC SUMMARY */}
              <div className="bg-emerald-50/60 border border-emerald-200 rounded-xl p-4 space-y-2 text-xs">
                <div className="flex items-center gap-1.5 font-bold text-emerald-950 uppercase tracking-wide">
                  <Sparkles className="w-4 h-4 text-emerald-700" />
                  <span>Auto-Generated Diagnostic Executive Summary (Saved into Asset Record)</span>
                </div>
                <p className="text-gray-700 leading-relaxed font-mono text-[11px] bg-white p-3 rounded-lg border border-emerald-100">
                  {liveDiagnosticSummary}
                </p>
              </div>
            </div>
          )}

          {/* STEP 5: OFFLINE MEASUREMENT (3 Structured Sections: General Info, Tan Delta Result, Offline PD Result) */}
          {step === 5 && (
            <OfflineMeasurementStep
              offlinePdfName={offlinePdfFile?.name || ''}
              offlinePdfFile={offlinePdfFile}
              offlinePdfAutoFilled={!!analyzedOffline}
              handleOfflinePdfUpload={handleOfflinePdfChange}
              offlineTestDate={offlineTestDate}
              setOfflineTestDate={setOfflineTestDate}
              offlineCableLengthM={offlineCableLengthM}
              setOfflineCableLengthM={setOfflineCableLengthM}
              offlineNumberOfDefects={offlineNumberOfDefects}
              handleChangeDefectCount={handleChangeDefectCount}
              offlineTestVoltageKv={offlineTestVoltage}
              setOfflineTestVoltageKv={setOfflineTestVoltage}
              offlineTerminationNearLabel={offlineNearTermLabel}
              setOfflineTerminationNearLabel={setOfflineNearTermLabel}
              offlineTerminationFarLabel={offlineFarTermLabel}
              setOfflineTerminationFarLabel={setOfflineFarTermLabel}
              offlineJoints={offlineJoints}
              setOfflineJoints={setOfflineJoints}
              computedTopologyNodes={computedTopologyNodes}
              offlineIndividualDefects={offlineIndividualDefects}
              handleUpdateIndividualDefect={(idx, patch) => {
                setOfflineIndividualDefects(prev =>
                  prev.map((item, i) => (i === idx ? { ...item, ...patch } : item))
                );
              }}
              handleDefectPrpdUpload={handleDefectPrpdUpload}
              getNearestTopologyContext={getNearestTopologyContext}
              tdStage1VoltageKv={tdStage1VoltageKv}
              setTdStage1VoltageKv={setTdStage1VoltageKv}
              tdStage1Mean={tdStage1Mean}
              setTdStage1Mean={setTdStage1Mean}
              tdStage1Sdtd={tdStage1Sdtd}
              setTdStage1Sdtd={setTdStage1Sdtd}
              tdStage2VoltageKv={tdStage2VoltageKv}
              setTdStage2VoltageKv={setTdStage2VoltageKv}
              tdStage2Mean={tdStage2Mean}
              setTdStage2Mean={setTdStage2Mean}
              tdStage2Sdtd={tdStage2Sdtd}
              setTdStage2Sdtd={setTdStage2Sdtd}
              tdStage3VoltageKv={tdStage3VoltageKv}
              setTdStage3VoltageKv={setTdStage3VoltageKv}
              tdStage3Mean={tdStage3Mean}
              setTdStage3Mean={setTdStage3Mean}
              tdStage3Sdtd={tdStage3Sdtd}
              setTdStage3Sdtd={setTdStage3Sdtd}
              tdDeltaTipUp={tdDeltaTipUp}
              tdIeee4002Criteria={tdIeee4002Criteria}
              setTdIeee4002Criteria={setTdIeee4002Criteria}
              tdTrendChartData={tdTrendChartData}
              offlineMaxDischargePc={offlineMaxCharge}
              setOfflineMaxDischargePc={setOfflineMaxCharge}
              offlineDefectLocationM={offlineDefectLocation}
              setOfflineDefectLocationM={setOfflineDefectLocation}
              offlineIeeeStatus={offlineIeeeVerdict}
              setOfflineIeeeStatus={setOfflineIeeeVerdict}
              riskMatrixLevel={offlineRiskLevel}
              setRiskMatrixLevel={setOfflineRiskLevel}
              liveDiagnosticSummary={liveDiagnosticSummary}
            />
          )}

          {/* Controls Navigation Footer */}
          <div className="flex justify-between items-center border-t border-gray-100 pt-5 mt-6">
            {step > 1 ? (
              <button
                type="button"
                onClick={() => setStep(prev => prev - 1)}
                className="flex items-center gap-1 text-xs text-purple-700 hover:text-purple-900 font-bold uppercase transition-all cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
                Previous Step
              </button>
            ) : (
              <div />
            )}

            {step < 5 ? (
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setStep(prev => Math.min(prev + 1, 5));
                }}
                className="bg-purple-900 hover:bg-purple-950 text-white rounded-lg py-2.5 px-6 text-xs font-bold uppercase tracking-wider flex items-center gap-1.5 transition-all cursor-pointer shadow-sm"
              >
                Next Step
                <ArrowRight className="w-4 h-4" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => executeFinalSubmission()}
                disabled={loading || !visualFile || !thermalFile}
                className={`text-white rounded-lg py-2.5 px-6 text-xs font-bold uppercase tracking-wider flex items-center gap-1.5 transition-all ${(loading || !visualFile || !thermalFile) ? 'bg-emerald-400 cursor-not-allowed' : 'bg-emerald-600 hover:bg-emerald-700 cursor-pointer shadow-md'}`}
              >
                {loading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Submitting & Uploading...
                  </>
                ) : (
                  <>
                    <Check className="w-4 h-4" />
                    Submit Inspection & Diagnostic Record
                  </>
                )}
              </button>
            )}
          </div>
        </form>
      </div>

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
    </div>
  );
}
