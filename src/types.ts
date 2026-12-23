export type UserRole = 'Local Operator' | 'Manager' | 'Admin' | 'User';

export interface PEAUser {
  uid?: string;
  email: string;
  name: string;
  employeeId?: string;
  requestId?: string;
  status?: 'active' | 'pending' | 'rejected';
  role: UserRole;
  interestArea: string; // e.g. N1 to S3 or ALL
}

export type LocationType = 'Transmission Line' | 'Substation' | 'Distribution Line';

export type EquipmentType =
  | 'Underground Cable'
  | 'Submarine Power Cable'
  | 'Oil Insulated Termination'
  | 'Joint'
  | 'Subsea Repair Joint'
  | 'GND Link box'
  | 'Lightning Arrester'
  | 'Surge Counter'
  | 'Heat Shrink Termination'
  | 'Plug in Termination'
  | 'Slip-On Termination'
  | 'Cold Shrink Termination'
  | 'Air Break Switch'
  | 'Dry Type Termination'
  | 'Ring Main Unit'
  | 'Unit Substation'
  | 'HV ATS'
  | 'LV ATS'
  | 'Distribution Circuit'
  | 'Submarine Cable'
  | 'Termination'
  | 'Surge Arrester'
  | 'Ground Box'
  | 'SVL';

export type TanDeltaResult =
  | 'No Action Required'
  | 'Action Required'
  | 'Further Study Advised'
  | 'No record';

export type PDResultType =
  | 'Corona'
  | 'Surface'
  | 'Internal'
  | 'Floating'
  | 'Void'
  | 'Treeing'
  | 'None';

export type HealthStatus = 'Green' | 'Yellow' | 'Orange' | 'Red';

export type AssetPhase = 'A' | 'B' | 'C' | 'A1' | 'B1' | 'C1' | 'A2' | 'B2' | 'C2';

export type RegistrationMethod = 'ZPMC001 (No SerData)' | 'ZMME020 (With SerData)';

export interface GeneralInformation {
  number: number;
  timestamp: string;
  operatorName: string;
  voltageLevel: string; // e.g. "115", "22", "33"
  city: string;
  equipmentType: EquipmentType;
  manufacturer: string;
  country: string;
  locationType: LocationType;
  substationName: string;
  landmark: string;
  gps: {
    lat: number;
    lng: number;
  };
  yearOfRegistration: number;
  peaNumber: string;
  assetNumber: string;
  adsNumber?: string;
  // 15 New Columns (Q-AE)
  productionMonth?: string;
  installationDate?: string;
  wbs?: string;
  businessType?: string;
  costCenter?: string;
  gistag?: string;
  class?: string;
  contractNumber?: string;
  feeder?: string;
  substationId?: string;
  operateId?: string;
  serialNumber?: string;
  model?: string;
  workOrder?: string;
  size?: string;
  assetValue?: string; // Col AF in Google Sheets, Col AD in uploaded CSV
  equipmentId: string; // Col AG in Google Sheets
  qrDocument?: string; // Col AH in Google Sheets - Link to online storage cloud for engineering documents
  phase?: AssetPhase | string; // Col AI in Google Sheets - "A", "B", "C", "A1", "B1", "C1", "A2", "B2", "C2"
  // 9 New Columns (AJ-AR) for Registration Method & ZMME020 SerData
  registrationMethod?: RegistrationMethod | string; // Col AJ - "ZPMC001 (No SerData)" | "ZMME020 (With SerData)"
  materialCode?: string; // Col AK - SAP Material Code (รหัสพัสดุ)
  batch?: string; // Col AL - SAP Batch (เลขที่แบทช์, default 'N')
  poNumber?: string; // Col AM - SAP PO Number (เลขที่ใบสั่งซื้อ)
  poItem?: string; // Col AN - SAP PO Item (เลขที่รายการใบสั่งซื้อ)
  maintenanceArea?: string; // Col AO - SAP Maintenance Area (พื้นที่ซ่อมบำรุง)
  warrantyUpdateIndicator?: string; // Col AP - SAP Warranty Update Indicator ('X' or blank)
  warrantyStartDate?: string; // Col AQ - SAP Warranty Start Date (YYYYMMDD)
  warrantyEndDate?: string; // Col AR - SAP Warranty End Date (YYYYMMDD)
  source?: 'registration_suite' | 'asset_record' | 'batch_import' | 'manual' | 'option2_update' | 'manual_edit' | 'csv_upload' | string;
  registrationDate?: string;
  isEdited?: boolean;
  lastEditSource?: 'registration_suite' | 'asset_record' | 'batch_import' | 'manual' | 'option2_update' | 'manual_edit' | 'csv_upload' | string;
  customFields?: Record<string, string>;
}

export interface EngineeringInformation {
  number: number;
  timestamp: string;
  operatorName: string;
  equipmentId: string;
  loadCurrent: number; // Amps
  sheathCurrent: number; // Amps
  surfaceTemperature: number; // Celsius
  externalDischarge: number; // pC
  pdResult: PDResultType;
  onlinePdAmplitude: number; // pC (inserted at J)
  insulationResistance: number; // GOhm (shifted to K)
  tanDelta: TanDeltaResult; // (Col L)
  tanDeltaAmplitude?: number; // legacy optional
  customFields?: Record<string, string>;
}

export interface VisualInformation {
  number: number;
  timestamp: string;
  operatorName: string;
  equipmentId: string;
  visualPictureUrl: string;
  thermalImageUrl: string;
}

export interface CableTopologyNode {
  id: string;
  type: 'termination_near' | 'cable' | 'joint' | 'termination_far';
  label: string;
  startM: number;
  endM: number;
  lengthM: number;
  accessoryModel?: string;
}

export interface TanDeltaStagePoint {
  stageLabel: string; // e.g. '0.5 U0', '1.0 U0', '1.5 U0'
  voltageMultiple: number; // 0.5, 1.0, 1.5
  testVoltageKv: number;
  meanTd: number; // in E-3 (10^-3)
  sdtd: number; // Standard deviation of Tan Delta in E-3 (10^-3)
}

export interface OfflineIndividualDefect {
  id: string;
  defectNumber: number;
  defectType: string; // e.g., 'Internal Void / Cavity', 'Surface Discharges', 'Corona', 'Treeing', 'Bad Contacts', 'Floating Electrode'
  locationM: number; // Distance along cable length in meters (0 to cableLength)
  amplitudePc: number; // Peak amplitude in pC
  maxChargeNc?: number; // Qmax in nC
  avgChargePc?: number; // Average charge in pC
  shotsPerPeriod?: number; // Repetition rate / shots per period
  inceptionVoltageKv?: number; // Udiv / PDIV (kV)
  extinctionVoltageKv?: number; // Udev / PDEV (kV)
  phase?: 'Phase L1 (A)' | 'Phase L2 (B)' | 'Phase L3 (C)' | '3-Phase' | string;
  prpdImageUrl?: string; // Uploaded PRPD pattern picture URL for this individual defect
  severity?: 'Low' | 'Medium' | 'High' | 'Critical' | string;
  notes?: string;
}

export interface PDDiagnosticInformation {
  number?: number;
  timestamp?: string;
  operatorName?: string;
  equipmentId?: string;
  peaNumber?: string;
  voltageLevel?: string;
  city?: string;
  equipmentType?: string;
  locationType?: string;
  substation?: string;
  // Online HFCT PRPD Telemetry (Columns K to Q)
  onlinePrpdImageUrl?: string;
  onlinePrpdChannel?: string; // Channel 1, 2, 3, 4, 5, 6
  onlinePrpdPhase?: string; // Phase A, B, C, 3-Phase
  onlinePrpdAmplitude?: number; // mV or pC (Peak Amplitude)
  onlinePrpdPeakCharge?: number; // alias for amplitude
  onlinePrpdAvgAmplitude?: number; // mV or pC (Average Amplitude)
  onlinePrpdRepetitionRate?: number; // pps
  onlinePrpdPulseRate?: number; // alias for repetition rate
  onlinePrpdPhaseRange?: string; // e.g. "85°-145° / 265°-325°"
  onlinePrpdDefectType?: string; // Internal Void, Surface, Corona, Bad Contacts, None
  onlinePrpdSeverity?: string; // Safe, Advisory, Critical
  // Offline PD Test & Software Report (Columns R to AA)
  offlinePdfUrl?: string; // Google Drive PDF link
  offlinePdfReportUrl?: string; // Google Drive PDF link
  offlinePdfName?: string;
  offlinePdfReportName?: string;
  offlineTestVoltage?: string; // e.g. "6.4 kV (U0) / 12.8 kV (2.0xU0)"
  offlineMaxDischarge?: number; // nC (or pC)
  offlineMaxApparentCharge?: number; // alias
  offlineDefectLocation?: string; // e.g. "80.0m (Far Termination), 20.32m (Bad Contacts)"
  offlineInceptionVoltage?: number; // kV
  offlineDefectType?: string;
  offlineDefectClassification?: string; // Surface Discharges, Bad Contacts, Internal Void
  offlineIeeeStatus?: string;
  offlineIeeeVerdict?: string; // Pass, Planned Action Advised, Immediate Action Required
  offlineRiskMatrixLevel?: 'Low' | 'Medium' | 'High' | 'Critical' | string;
  offlineRiskLevel?: 'Low' | 'Medium' | 'High' | 'Critical' | string; // Low, Medium, High, Critical
  diagnosticNotes?: string;
  diagnosticSummary?: string; // AI & Engineering analysis summary
  summaryAnalysis?: string; // alias
  // Extended Offline Measurement Parameters (Columns AB to AQ in Tab 4)
  offlineTestDate?: string; // DD/MM/YYYY
  offlineCableLengthM?: number; // Total cable length in meters
  offlineTopologyJson?: string; // Serialized CableTopologyNode[]
  offlineTopology?: CableTopologyNode[];
  offlineNumberOfDefects?: number;
  // Section 2: Tan Delta (TD) Result at 3 stages of test voltage & IEEE 400.2-2024 Criteria
  tdStage1VoltageKv?: number; // 0.5 U0 (kV)
  tdStage1Mean?: number; // Mean TD at 0.5 U0 [E-3]
  tdStage1Sdtd?: number; // SDTD at 0.5 U0 [E-3]
  tdStage2VoltageKv?: number; // 1.0 U0 (kV)
  tdStage2Mean?: number; // Mean TD at 1.0 U0 [E-3]
  tdStage2Sdtd?: number; // SDTD at 1.0 U0 [E-3]
  tdStage3VoltageKv?: number; // 1.5 U0 (kV)
  tdStage3Mean?: number; // Mean TD at 1.5 U0 [E-3]
  tdStage3Sdtd?: number; // SDTD at 1.5 U0 [E-3]
  tdDeltaTipUp?: number; // Tip-Up (TD at 1.5 U0 - TD at 0.5 U0) [E-3]
  tdIeee4002Criteria?: 'No Action Required' | 'Further Study Advised' | 'Action Required' | string;
  // Section 3: Offline PD Result (Individual Defects)
  offlineIndividualDefectsJson?: string; // Serialized OfflineIndividualDefect[]
  offlineIndividualDefects?: OfflineIndividualDefect[];
  customFields?: Record<string, string>;
}

export interface CableAsset extends GeneralInformation {
  // Joined engineering details (last entry matching equipmentId)
  loadCurrent?: number;
  sheathCurrent?: number;
  surfaceTemperature?: number;
  externalDischarge?: number;
  pdResult?: PDResultType;
  onlinePdAmplitude?: number;
  insulationResistance?: number;
  tanDelta?: TanDeltaResult;
  tanDeltaAmplitude?: number;
  
  // Joined visual details (last entry)
  visualPictureUrl?: string;
  thermalImageUrl?: string;

  // Joined PD & Diagnostic Data (Online PRPD & Offline PDF Report)
  onlinePrpdImageUrl?: string;
  onlinePrpdChannel?: string;
  onlinePrpdPhase?: string;
  onlinePrpdAmplitude?: number;
  onlinePrpdPeakCharge?: number;
  onlinePrpdAvgAmplitude?: number;
  onlinePrpdRepetitionRate?: number;
  onlinePrpdPulseRate?: number;
  onlinePrpdPhaseRange?: string;
  onlinePrpdDefectType?: string;
  onlinePrpdSeverity?: string;
  offlinePdfUrl?: string;
  offlinePdfReportUrl?: string;
  offlinePdfReportName?: string;
  offlineTestVoltage?: string;
  offlineMaxDischarge?: number;
  offlineMaxApparentCharge?: number;
  offlineDefectLocation?: string;
  offlineInceptionVoltage?: number;
  offlineDefectClassification?: string;
  offlineIeeeVerdict?: string;
  offlineRiskLevel?: 'Low' | 'Medium' | 'High' | 'Critical' | string;
  diagnosticSummary?: string;
  pdDiagnosticSummary?: string;
  // Extended Offline Measurement Parameters
  offlineTestDate?: string;
  offlineCableLengthM?: number;
  offlineTopologyJson?: string;
  offlineTopology?: CableTopologyNode[];
  offlineNumberOfDefects?: number;
  tdStage1VoltageKv?: number;
  tdStage1Mean?: number;
  tdStage1Sdtd?: number;
  tdStage2VoltageKv?: number;
  tdStage2Mean?: number;
  tdStage2Sdtd?: number;
  tdStage3VoltageKv?: number;
  tdStage3Mean?: number;
  tdStage3Sdtd?: number;
  tdDeltaTipUp?: number;
  tdIeee4002Criteria?: 'No Action Required' | 'Further Study Advised' | 'Action Required' | string;
  offlineIndividualDefectsJson?: string;
  offlineIndividualDefects?: OfflineIndividualDefect[];
  pdDiagnostics?: PDDiagnosticInformation;
  pdDiagnosticsHistory?: PDDiagnosticInformation[];

  // Regional area metadata
  area?: string;
  peaArea?: string;

  // Computed metrics
  healthScore?: number; // 0 to 100
  healthStatus?: HealthStatus;

  // Latest update tracker
  latestUpdatedBy?: string;
  latestUpdatedAt?: string;
  spreadsheetId?: string;
  history?: CableAsset[];
  changedFields?: string[];
}

export interface AdminNotification {
  id: string;
  type: 'registration' | 'edit' | 'submit_log' | 'deletion';
  title: string;
  message: string;
  equipmentId: string;
  operatorName: string;
  userEmail: string;
  timestamp: string;
  readBy: string[];
  details?: string;
  area?: string;
}

export interface UserOnlineStatus {
  email: string;
  name: string;
  role: string;
  lastActive: string;
  status: 'online' | 'offline';
}

export interface DashboardFilters {
  area: string; // "All" or area name
  city: string; // "All" or city name
  voltageLevel: string; // "All" or voltage
  equipmentType: string; // "All" or equipment type
  yearOfRegistration?: string; // "All" or year
  ageRange: string; // "All" or age range: "0-5", "5-15", "15-25", "25+"
  countryOfOrigin: string; // "All" or country
  manufacturer: string; // "All" or manufacturer
  assetOrPeaNumber: string; // search string
}
