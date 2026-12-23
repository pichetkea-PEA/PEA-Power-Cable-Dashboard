import { RegistrationMethod } from '../types';
import { getDefaultClassForEquipmentType } from './peaData';

export const REG_METHOD_ZPMC001: RegistrationMethod = 'ZPMC001 (No SerData)';
export const REG_METHOD_ZMME020: RegistrationMethod = 'ZMME020 (With SerData)';

export type RegistrationModeKey = 'ZPMC001' | 'ZMME020';

export function normalizeRegistrationMethod(value?: string | null): RegistrationMethod {
  const s = String(value || '').trim().toUpperCase();
  if (!s) return REG_METHOD_ZPMC001;
  if (s.includes('ZMME020') || s.includes('SERDATA') && !s.includes('NO SERDATA') && !s.includes('WITHOUT')) {
    return REG_METHOD_ZMME020;
  }
  return REG_METHOD_ZPMC001;
}

export function isZmme020Method(value?: string | null): boolean {
  return normalizeRegistrationMethod(value) === REG_METHOD_ZMME020;
}

export function modeKeyToMethodLabel(mode: RegistrationModeKey): RegistrationMethod {
  return mode === 'ZMME020' ? REG_METHOD_ZMME020 : REG_METHOD_ZPMC001;
}

export function methodLabelToModeKey(value?: string | null): RegistrationModeKey {
  return isZmme020Method(value) ? 'ZMME020' : 'ZPMC001';
}

/**
 * Canonical ISO 3166-1 alpha-2 <-> Full Country Name table aligned with
 * COUNTRIES_OF_ORIGIN (src/utils/peaData.ts) and SAP T005 country keys.
 */
const ISO2_COUNTRY_PAIRS: ReadonlyArray<[string, string]> = [
  ['TH', 'Thailand'],
  ['CN', 'China'],
  ['DE', 'Germany'],
  ['US', 'United States'],
  ['CH', 'Switzerland'],
  ['RU', 'Russia'],
  ['SE', 'Sweden'],
  ['DK', 'Denmark'],
  ['IN', 'India'],
  ['FR', 'France'],
  ['GB', 'United Kingdom'],
  ['JP', 'Japan'],
  ['KR', 'South Korea'],
  ['IT', 'Italy'],
  ['AF', 'Afghanistan'], ['AL', 'Albania'], ['DZ', 'Algeria'], ['AD', 'Andorra'], ['AO', 'Angola'],
  ['AG', 'Antigua and Barbuda'], ['AR', 'Argentina'], ['AM', 'Armenia'], ['AU', 'Australia'], ['AT', 'Austria'], ['AZ', 'Azerbaijan'],
  ['BS', 'Bahamas'], ['BH', 'Bahrain'], ['BD', 'Bangladesh'], ['BB', 'Barbados'], ['BY', 'Belarus'], ['BE', 'Belgium'],
  ['BZ', 'Belize'], ['BJ', 'Benin'], ['BT', 'Bhutan'], ['BO', 'Bolivia'], ['BA', 'Bosnia and Herzegovina'], ['BW', 'Botswana'],
  ['BR', 'Brazil'], ['BN', 'Brunei'], ['BG', 'Bulgaria'], ['BF', 'Burkina Faso'], ['BI', 'Burundi'],
  ['KH', 'Cambodia'], ['CM', 'Cameroon'], ['CA', 'Canada'], ['CV', 'Cape Verde'], ['CF', 'Central African Republic'], ['TD', 'Chad'],
  ['CL', 'Chile'], ['CO', 'Colombia'], ['KM', 'Comoros'], ['CG', 'Congo'], ['CR', 'Costa Rica'], ['HR', 'Croatia'],
  ['CU', 'Cuba'], ['CY', 'Cyprus'], ['CZ', 'Czech Republic'],
  ['CD', 'Democratic Republic of the Congo'], ['DJ', 'Djibouti'], ['DM', 'Dominica'], ['DO', 'Dominican Republic'],
  ['EC', 'Ecuador'], ['EG', 'Egypt'], ['SV', 'El Salvador'], ['GQ', 'Equatorial Guinea'], ['ER', 'Eritrea'], ['EE', 'Estonia'],
  ['SZ', 'Eswatini'], ['ET', 'Ethiopia'],
  ['FJ', 'Fiji'], ['FI', 'Finland'],
  ['GA', 'Gabon'], ['GM', 'Gambia'], ['GE', 'Georgia'], ['GH', 'Ghana'], ['GR', 'Greece'], ['GD', 'Grenada'],
  ['GT', 'Guatemala'], ['GN', 'Guinea'], ['GW', 'Guinea-Bissau'], ['GY', 'Guyana'],
  ['HT', 'Haiti'], ['HN', 'Honduras'], ['HK', 'Hong Kong'], ['HU', 'Hungary'],
  ['IS', 'Iceland'], ['ID', 'Indonesia'], ['IR', 'Iran'], ['IQ', 'Iraq'], ['IE', 'Ireland'], ['IL', 'Israel'], ['CI', 'Ivory Coast'],
  ['JM', 'Jamaica'], ['JO', 'Jordan'],
  ['KZ', 'Kazakhstan'], ['KE', 'Kenya'], ['KI', 'Kiribati'], ['KW', 'Kuwait'], ['KG', 'Kyrgyzstan'],
  ['LA', 'Laos'], ['LV', 'Latvia'], ['LB', 'Lebanon'], ['LS', 'Lesotho'], ['LR', 'Liberia'], ['LY', 'Libya'],
  ['LI', 'Liechtenstein'], ['LT', 'Lithuania'], ['LU', 'Luxembourg'],
  ['MO', 'Macau'], ['MG', 'Madagascar'], ['MW', 'Malawi'], ['MY', 'Malaysia'], ['MV', 'Maldives'], ['ML', 'Mali'],
  ['MT', 'Malta'], ['MH', 'Marshall Islands'], ['MR', 'Mauritania'], ['MU', 'Mauritius'], ['MX', 'Mexico'], ['FM', 'Micronesia'],
  ['MD', 'Moldova'], ['MC', 'Monaco'], ['MN', 'Mongolia'], ['ME', 'Montenegro'], ['MA', 'Morocco'], ['MZ', 'Mozambique'], ['MM', 'Myanmar'],
  ['NA', 'Namibia'], ['NR', 'Nauru'], ['NP', 'Nepal'], ['NL', 'Netherlands'], ['NZ', 'New Zealand'], ['NI', 'Nicaragua'],
  ['NE', 'Niger'], ['NG', 'Nigeria'], ['KP', 'North Korea'], ['MK', 'North Macedonia'], ['NO', 'Norway'],
  ['OM', 'Oman'],
  ['PK', 'Pakistan'], ['PW', 'Palau'], ['PS', 'Palestine'], ['PA', 'Panama'], ['PG', 'Papua New Guinea'], ['PY', 'Paraguay'],
  ['PE', 'Peru'], ['PH', 'Philippines'], ['PL', 'Poland'], ['PT', 'Portugal'], ['PR', 'Puerto Rico'],
  ['QA', 'Qatar'],
  ['RO', 'Romania'], ['RW', 'Rwanda'],
  ['KN', 'Saint Kitts and Nevis'], ['LC', 'Saint Lucia'], ['VC', 'Saint Vincent and the Grenadines'], ['WS', 'Samoa'],
  ['SM', 'San Marino'], ['ST', 'Sao Tome and Principe'], ['SA', 'Saudi Arabia'], ['SN', 'Senegal'], ['RS', 'Serbia'],
  ['SC', 'Seychelles'], ['SL', 'Sierra Leone'], ['SG', 'Singapore'], ['SK', 'Slovakia'], ['SI', 'Slovenia'],
  ['SB', 'Solomon Islands'], ['SO', 'Somalia'], ['ZA', 'South Africa'], ['SS', 'South Sudan'], ['ES', 'Spain'],
  ['LK', 'Sri Lanka'], ['SD', 'Sudan'], ['SR', 'Suriname'], ['SY', 'Syria'],
  ['TW', 'Taiwan'], ['TJ', 'Tajikistan'], ['TZ', 'Tanzania'], ['TL', 'Timor-Leste'], ['TG', 'Togo'], ['TO', 'Tonga'],
  ['TT', 'Trinidad and Tobago'], ['TN', 'Tunisia'], ['TR', 'Turkey'], ['TM', 'Turkmenistan'], ['TV', 'Tuvalu'],
  ['UG', 'Uganda'], ['UA', 'Ukraine'], ['AE', 'United Arab Emirates'], ['UY', 'Uruguay'], ['UZ', 'Uzbekistan'],
  ['VU', 'Vanuatu'], ['VA', 'Vatican City'], ['VE', 'Venezuela'], ['VN', 'Vietnam'],
  ['YE', 'Yemen'],
  ['ZM', 'Zambia'], ['ZW', 'Zimbabwe']
];

const ISO2_TO_FULL_COUNTRY: Record<string, string> = {};
const FULL_OR_ALIAS_TO_ISO2: Record<string, string> = {};
const FULL_OR_ALIAS_TO_FULL: Record<string, string> = {};

for (const [code, fullName] of ISO2_COUNTRY_PAIRS) {
  const codeUpper = code.toUpperCase();
  const codeLower = code.toLowerCase();
  const nameLower = fullName.toLowerCase();
  ISO2_TO_FULL_COUNTRY[codeUpper] = fullName;
  FULL_OR_ALIAS_TO_ISO2[codeLower] = codeUpper;
  FULL_OR_ALIAS_TO_ISO2[nameLower] = codeUpper;
  FULL_OR_ALIAS_TO_FULL[codeLower] = fullName;
  FULL_OR_ALIAS_TO_FULL[nameLower] = fullName;
}

const EXTRA_COUNTRY_ALIASES: Record<string, string> = {
  // United States
  'usa': 'US',
  'u.s.a.': 'US',
  'u.s.': 'US',
  'united state of america': 'US',
  'united states of america': 'US',
  'america': 'US',
  'อเมริกา': 'US',
  'สหรัฐอเมริกา': 'US',
  // United Kingdom
  'uk': 'GB',
  'u.k.': 'GB',
  'great britain': 'GB',
  'britain': 'GB',
  'england': 'GB',
  'สหราชอาณาจักร': 'GB',
  'อังกฤษ': 'GB',
  // China
  'prc': 'CN',
  "people's republic of china": 'CN',
  'peoples republic of china': 'CN',
  'จีน': 'CN',
  'ประเทศจีน': 'CN',
  // Thailand
  'thai': 'TH',
  'ไทย': 'TH',
  'ประเทศไทย': 'TH',
  // Germany
  'deutschland': 'DE',
  'เยอรมนี': 'DE',
  'เยอรมัน': 'DE',
  // Japan
  'nippon': 'JP',
  'ญี่ปุ่น': 'JP',
  // South Korea
  'korea': 'KR',
  'republic of korea': 'KR',
  'korea, republic of': 'KR',
  'korea south': 'KR',
  'เกาหลี': 'KR',
  'เกาหลีใต้': 'KR',
  // Switzerland
  'schweiz': 'CH',
  'suisse': 'CH',
  'สวิตเซอร์แลนด์': 'CH',
  // France
  'ฝรั่งเศส': 'FR',
  // Italy
  'italia': 'IT',
  'อิตาลี': 'IT',
  // Sweden
  'sverige': 'SE',
  'สวีเดน': 'SE',
  // India
  'อินเดีย': 'IN',
  // Russia
  'russian federation': 'RU',
  'รัสเซีย': 'RU',
  // Czech Republic
  'czechia': 'CZ',
  'czech': 'CZ',
  // Vietnam
  'viet nam': 'VN',
  'เวียดนาม': 'VN',
  // UAE
  'uae': 'AE',
  'u.a.e.': 'AE',
  // Netherlands
  'holland': 'NL',
  'the netherlands': 'NL',
  'เนเธอร์แลนด์': 'NL',
  // Ivory Coast
  "cote d'ivoire": 'CI',
  "côte d'ivoire": 'CI',
  // Myanmar
  'burma': 'MM',
  'พม่า': 'MM',
  'เมียนมา': 'MM',
  // Laos
  'lao pdr': 'LA',
  "lao people's democratic republic": 'LA',
  'ลาว': 'LA',
  // Turkey
  'turkiye': 'TR',
  'türkiye': 'TR',
  'ตุรกี': 'TR',
  // Taiwan
  'chinese taipei': 'TW',
  'taiwan, province of china': 'TW',
  'ไต้หวัน': 'TW',
  // ASEAN & common others
  'สิงคโปร์': 'SG',
  'มาเลเซีย': 'MY',
  'อินโดนีเซีย': 'ID',
  'ฟิลิปปินส์': 'PH',
  'ออสเตรเลีย': 'AU',
  'แคนาดา': 'CA',
  'สเปน': 'ES',
  'เบลเยียม': 'BE',
  'ออสเตรีย': 'AT',
  'โปแลนด์': 'PL',
  'ฟินแลนด์': 'FI',
  'นอร์เวย์': 'NO',
  'เดนมาร์ก': 'DK'
};

for (const [alias, iso2] of Object.entries(EXTRA_COUNTRY_ALIASES)) {
  const fullName = ISO2_TO_FULL_COUNTRY[iso2];
  if (fullName) {
    FULL_OR_ALIAS_TO_ISO2[alias] = iso2;
    FULL_OR_ALIAS_TO_FULL[alias] = fullName;
  }
}

const NON_COUNTRY_PLACEHOLDERS = new Set(['n/a', 'na', '-', '--', 'none', 'null', 'undefined', 'unknown', 'others', 'other']);

/**
 * Converts a 2-letter ISO country code (e.g., "CN", "TH", "US", "DE", "GB", "UK")
 * or country alias into the canonical full English country name for Google Sheets storage
 * and UI display (matching COUNTRIES_OF_ORIGIN).
 */
export function normalizeCountryToFullName(val?: string | null): string {
  if (val === null || val === undefined) return '';
  const trimmed = String(val).trim();
  if (!trimmed) return '';

  const lower = trimmed.toLowerCase().replace(/\s+/g, ' ');
  if (lower === 'others' || lower === 'other') return 'Others';
  if (lower === 'unknown') return 'Unknown';
  if (lower === 'n/a' || lower === '-' || lower === '--') return trimmed;

  // Handle combined format like "China (CN)" or "CN - China"
  const parenMatch = trimmed.match(/^(.+?)\s*\(([A-Za-z]{2})\)$/);
  if (parenMatch) {
    const codeKey = parenMatch[2].toLowerCase();
    if (FULL_OR_ALIAS_TO_FULL[codeKey]) return FULL_OR_ALIAS_TO_FULL[codeKey];
    const nameKey = parenMatch[1].trim().toLowerCase();
    if (FULL_OR_ALIAS_TO_FULL[nameKey]) return FULL_OR_ALIAS_TO_FULL[nameKey];
  }

  if (FULL_OR_ALIAS_TO_FULL[lower]) {
    return FULL_OR_ALIAS_TO_FULL[lower];
  }

  const upper = trimmed.toUpperCase();
  if (ISO2_TO_FULL_COUNTRY[upper]) {
    return ISO2_TO_FULL_COUNTRY[upper];
  }

  return trimmed;
}

/**
 * Converts a full country name (e.g., "China", "Thailand", "United States", "Germany")
 * or alias into its 2-letter ISO 3166-1 alpha-2 country code ("CN", "TH", "US", "DE")
 * for ZMME020 CSV templates and SAP upload .txt files.
 */
export function normalizeCountryToIso2(val?: string | null): string {
  if (val === null || val === undefined) return '';
  const trimmed = String(val).trim();
  if (!trimmed) return '';

  const lower = trimmed.toLowerCase().replace(/\s+/g, ' ');
  if (NON_COUNTRY_PLACEHOLDERS.has(lower)) return '';

  // Handle combined format like "China (CN)"
  const parenMatch = trimmed.match(/^(.+?)\s*\(([A-Za-z]{2})\)$/);
  if (parenMatch) {
    const codeKey = parenMatch[2].toLowerCase();
    if (FULL_OR_ALIAS_TO_ISO2[codeKey]) return FULL_OR_ALIAS_TO_ISO2[codeKey];
    return parenMatch[2].toUpperCase();
  }

  if (FULL_OR_ALIAS_TO_ISO2[lower]) {
    return FULL_OR_ALIAS_TO_ISO2[lower];
  }

  const upper = trimmed.toUpperCase();
  if (/^[A-Z]{2}$/.test(upper)) {
    return upper === 'UK' ? 'GB' : upper;
  }

  return upper.slice(0, 2);
}


/**
 * Parses flexible date inputs (DD/MM/YYYY, DD-MM-YYYY, DDMMYYYY, YYYY-MM-DD, YYYYMMDD,
 * and Thai Buddhist Era years >= 2400) into canonical SAP YYYYMMDD format.
 */
export function formatDateToSapYYYYMMDD(val?: string | number | null): string {
  if (val === null || val === undefined) return '';
  const s = String(val).trim();
  if (!s || s.toLowerCase() === 'n/a' || s === '-') return '';

  const normalizeYear = (y: number): number => (y >= 2400 ? y - 543 : y);
  const pad2 = (n: number) => String(n).padStart(2, '0');

  // 1. Exact 8 digits: distinguish YYYYMMDD vs DDMMYYYY
  if (/^\d{8}$/.test(s)) {
    const first4 = parseInt(s.slice(0, 4), 10);
    const last4 = parseInt(s.slice(4, 8), 10);
    if (first4 >= 1900 && first4 <= 2700) {
      const y = normalizeYear(first4);
      const m = parseInt(s.slice(4, 6), 10);
      const d = parseInt(s.slice(6, 8), 10);
      if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
        return `${y}${pad2(m)}${pad2(d)}`;
      }
    }
    if (last4 >= 1900 && last4 <= 2700) {
      const d = parseInt(s.slice(0, 2), 10);
      const m = parseInt(s.slice(2, 4), 10);
      const y = normalizeYear(last4);
      if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
        return `${y}${pad2(m)}${pad2(d)}`;
      }
    }
  }

  // 2. YYYY-MM-DD or YYYY/MM/DD
  const isoMatch = s.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})/);
  if (isoMatch) {
    const y = normalizeYear(parseInt(isoMatch[1], 10));
    const m = parseInt(isoMatch[2], 10);
    const d = parseInt(isoMatch[3], 10);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}${pad2(m)}${pad2(d)}`;
    }
  }

  // 3. DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY
  const dmyMatch = s.match(/^(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{4})/);
  if (dmyMatch) {
    const d = parseInt(dmyMatch[1], 10);
    const m = parseInt(dmyMatch[2], 10);
    const y = normalizeYear(parseInt(dmyMatch[3], 10));
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}${pad2(m)}${pad2(d)}`;
    }
  }

  // 4. Fallback Date.parse
  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) {
    const y = normalizeYear(parsed.getFullYear());
    const m = parsed.getMonth() + 1;
    const d = parsed.getDate();
    return `${y}${pad2(m)}${pad2(d)}`;
  }

  return '';
}

/**
 * Adds 1 calendar year and subtracts 1 day from a YYYYMMDD date string.
 * Example: 20261127 -> 20271126 (matches ZMME020test.txt).
 */
export function addOneYearMinusOneDayYYYYMMDD(startYYYYMMDD: string): string {
  const norm = formatDateToSapYYYYMMDD(startYYYYMMDD);
  if (!/^\d{8}$/.test(norm)) return '';
  const y = parseInt(norm.slice(0, 4), 10);
  const m = parseInt(norm.slice(4, 6), 10);
  const d = parseInt(norm.slice(6, 8), 10);
  // Use UTC to avoid timezone/DST shifts
  const dt = new Date(Date.UTC(y + 1, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() - 1);
  const ry = dt.getUTCFullYear();
  const rm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const rd = String(dt.getUTCDate()).padStart(2, '0');
  return `${ry}${rm}${rd}`;
}

/**
 * Computes resolved warranty start & end dates (YYYYMMDD) from installationDate + optional overrides.
 */
export function resolveZmme020WarrantyDates(
  installationDate?: string,
  warrantyStartOverride?: string,
  warrantyEndOverride?: string
): { warrantyStartDate: string; warrantyEndDate: string; autoComputedStart: boolean; autoComputedEnd: boolean } {
  const startFromOverride = formatDateToSapYYYYMMDD(warrantyStartOverride);
  const startFromInstall = formatDateToSapYYYYMMDD(installationDate);
  const warrantyStartDate = startFromOverride || startFromInstall;
  const autoComputedStart = !startFromOverride && Boolean(startFromInstall);

  const endFromOverride = formatDateToSapYYYYMMDD(warrantyEndOverride);
  const endFromCalc = warrantyStartDate ? addOneYearMinusOneDayYYYYMMDD(warrantyStartDate) : '';
  const warrantyEndDate = endFromOverride || endFromCalc;
  const autoComputedEnd = !endFromOverride && Boolean(endFromCalc);

  return {
    warrantyStartDate,
    warrantyEndDate,
    autoComputedStart,
    autoComputedEnd
  };
}

/**
 * Logically mixed 42-column ZMME020 CSV Template headers.
 * Blends legacy ZPMC001 columns with extra ZMME020 SerData columns in natural SAP & engineering entry order.
 */
export const ZMME020_MIXED_CSV_HEADERS: string[] = [
  // 1. Identity & Location Routing (11 cols)
  'Registration Method',
  'Voltage Level (kV)',
  'PEA Area',
  'City',
  'GPS',
  'Location type',
  'Substation Name',
  'Substation ID',
  'Feeder',
  'Landmark',
  'Phase',
  // 2. SAP Material & Equipment Identification (8 cols)
  'Material Code',
  'Batch',
  'Equipment type',
  'Size',
  'PEA Number (ID)',
  'Operate ID',
  'Equipment Number ADS',
  'Account Asset Number (AA)',
  // 3. SAP Library Brand, Model & Manufacturing (6 cols)
  'Product Manufacturer',
  'Model',
  'Serial Number',
  'Country of Origin',
  'Production Month',
  'Year of Registration',
  // 4. Installation & Warranty (4 cols)
  'Installation Date',
  'Warranty Update Indicator',
  'Warranty Start Date',
  'Warranty End Date',
  // 5. SAP Classification, Contract & Procurement (11 cols)
  'Class',
  'Contract Number',
  'PO Number',
  'PO Item',
  'Maintenance Area',
  'Asset Value',
  'WBS',
  'Work Order',
  'Business Type',
  'Cost Center',
  'GISTAG',
  // 6. System References (2 cols)
  'Equipment ID',
  'QR Document'
];

export type CsvTemplateOrigin = 'ZPMC001' | 'ZMME020' | 'RAW_ZMME020_THAI';

export interface CsvOriginDetectionResult {
  origin: CsvTemplateOrigin;
  label: string;
  matchedSerDataHeaders: string[];
  hasRegistrationMethodCol: boolean;
  detectedRegistrationMethods: RegistrationMethod[];
  reason: string;
}

function normCsvHeader(h: string): string {
  return String(h || '')
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[^a-z0-9\u0E00-\u0E7F]/g, '');
}

const SERDATA_HEADER_TOKENS = [
  'materialcode',
  'รหัสพัสดุ',
  'batch',
  'เลขที่แบทช์',
  'ponumber',
  'เลขที่ใบสั่งซื้อ',
  'poitem',
  'maintenancearea',
  'พื้นที่ซ่อมบำรุง',
  'warrantyupdateindicator',
  'warrantystartdate',
  'warrantyenddate',
  'วันที่ของการรับประกัน',
  'วันสิ้นสุดการรับประกัน'
];

const RAW_THAI_ZMME020_TOKENS = [
  'รหัสพัสดุ',
  'เลขที่แบทช์',
  'ชื่อย่อสถานที่ติดตั้ง',
  'หมวดอุปกรณ์'
];

/**
 * Inspects uploaded CSV headers and sample rows to determine whether the file was
 * generated from Legacy ZPMC001, Mixed ZMME020, or raw Thai ZMME020-Template.
 */
export function detectCsvTemplateOrigin(headers: string[], dataRows: string[][] = []): CsvOriginDetectionResult {
  const normHeaders = headers.map(normCsvHeader);
  const matchedSerDataHeaders: string[] = [];

  headers.forEach((orig, idx) => {
    const n = normHeaders[idx];
    if (SERDATA_HEADER_TOKENS.some((tok) => n === tok || n.includes(tok))) {
      matchedSerDataHeaders.push(orig.trim());
    }
  });

  const regMethodIdx = normHeaders.findIndex(
    (n) => n === 'registrationmethod' || n === 'regmethod' || n === 'registrationmode'
  );
  const hasRegistrationMethodCol = regMethodIdx !== -1;

  const methodsSet = new Set<RegistrationMethod>();
  if (hasRegistrationMethodCol) {
    for (const r of dataRows.slice(0, 50)) {
      const v = (r[regMethodIdx] || '').trim();
      if (v) methodsSet.add(normalizeRegistrationMethod(v));
    }
  }
  const detectedRegistrationMethods = Array.from(methodsSet);

  const hasRawThaiTokens = normHeaders.some((n) =>
    RAW_THAI_ZMME020_TOKENS.some((tok) => n.includes(tok))
  );

  if (hasRawThaiTokens && !normHeaders.some((n) => n === 'voltagelevelkv' || n === 'peaarea')) {
    return {
      origin: 'RAW_ZMME020_THAI',
      label: 'ZMME020 Native Thai Template',
      matchedSerDataHeaders,
      hasRegistrationMethodCol,
      detectedRegistrationMethods: [REG_METHOD_ZMME020],
      reason: `Detected Thai SAP ZMME020 headers (${matchedSerDataHeaders.slice(0, 4).join(', ')}).`
    };
  }

  if (
    matchedSerDataHeaders.length >= 2 ||
    detectedRegistrationMethods.includes(REG_METHOD_ZMME020)
  ) {
    return {
      origin: 'ZMME020',
      label: 'ZMME020 (With SerData) Template',
      matchedSerDataHeaders,
      hasRegistrationMethodCol,
      detectedRegistrationMethods:
        detectedRegistrationMethods.length > 0 ? detectedRegistrationMethods : [REG_METHOD_ZMME020],
      reason: `Detected ZMME020 SerData columns (${matchedSerDataHeaders.slice(0, 4).join(', ')}).`
    };
  }

  return {
    origin: 'ZPMC001',
    label: 'Legacy ZPMC001 (No SerData) Template',
    matchedSerDataHeaders,
    hasRegistrationMethodCol,
    detectedRegistrationMethods:
      detectedRegistrationMethods.length > 0 ? detectedRegistrationMethods : [REG_METHOD_ZPMC001],
    reason: 'Standard 33-column legacy ZPMC001 format detected (no ZMME020 SerData columns).'
  };
}

export interface CanonicalCsvRow {
  voltageLevel: string;
  peaArea: string;
  city: string;
  gps: string;
  locationType: string;
  ads: string;
  aa: string;
  equipmentType: string;
  size: string;
  peaNumber: string;
  operateId: string;
  serialNumber: string;
  manufacturer: string;
  model: string;
  country: string;
  productionMonth: string;
  yearOfRegistration: string;
  substationName: string;
  substationId: string;
  feeder: string;
  landmark: string;
  installationDate: string;
  wbs: string;
  workOrder: string;
  businessType: string;
  costCenter: string;
  gistag: string;
  classVal: string;
  contractNumber: string;
  assetValue: string;
  equipmentId: string;
  qrDocument: string;
  phase: string;
  // ZMME020 SerData fields
  registrationMethod: RegistrationMethod;
  materialCode: string;
  batch: string;
  poNumber: string;
  poItem: string;
  maintenanceArea: string;
  warrantyUpdateIndicator: string;
  warrantyStartDate: string;
  warrantyEndDate: string;
}

/**
 * Header-driven canonical extractor. Works seamlessly regardless of whether the uploaded CSV
 * uses the Legacy 33-column ZPMC001 order, the Mixed 42-column ZMME020 order, or raw Thai headers.
 */
export function extractCanonicalCsvRow(
  row: string[],
  headers: string[],
  origin: CsvTemplateOrigin
): CanonicalCsvRow {
  const normHeaders = headers.map(normCsvHeader);

  const findByAliases = (aliases: string[]): string => {
    for (const alias of aliases) {
      const idx = normHeaders.findIndex((h) => h === alias);
      if (idx !== -1) return (row[idx] || '').trim();
    }
    for (const alias of aliases) {
      if (alias.length < 4) continue;
      const idx = normHeaders.findIndex((h) => h.includes(alias));
      if (idx !== -1) return (row[idx] || '').trim();
    }
    return '';
  };

  if (origin === 'ZPMC001') {
    // Legacy positional layout with header fallback for safety
    const col = (i: number) => (row[i] || '').trim();
    const rawReg = findByAliases(['registrationmethod', 'regmethod']);
    return {
      voltageLevel: col(0),
      peaArea: col(1),
      city: col(2),
      gps: col(3),
      locationType: col(4),
      ads: col(5),
      aa: col(6),
      equipmentType: col(7),
      size: col(8),
      peaNumber: col(9),
      operateId: col(10),
      serialNumber: col(11),
      manufacturer: col(12),
      model: col(13),
      country: normalizeCountryToFullName(col(14)),
      productionMonth: col(15),
      yearOfRegistration: col(16),
      substationName: col(17),
      substationId: col(18),
      feeder: col(19),
      landmark: col(20),
      installationDate: col(21),
      wbs: col(22),
      workOrder: col(23),
      businessType: col(24),
      costCenter: col(25),
      gistag: col(26),
      classVal: col(27),
      contractNumber: col(28),
      assetValue: col(29),
      equipmentId: col(30),
      qrDocument: col(31),
      phase: col(32),
      registrationMethod: rawReg ? normalizeRegistrationMethod(rawReg) : REG_METHOD_ZPMC001,
      materialCode: '',
      batch: '',
      poNumber: '',
      poItem: '',
      maintenanceArea: '',
      warrantyUpdateIndicator: '',
      warrantyStartDate: '',
      warrantyEndDate: ''
    };
  }

  // Header-driven mapping for Mixed ZMME020 & Raw Thai ZMME020 templates
  const rawReg = findByAliases(['registrationmethod', 'regmethod', 'registrationmode']);
  const installationDate = findByAliases([
    'installationdate',
    'installdate',
    'วันที่เริ่มใช้งาน',
    'วันที่ติดตั้ง',
    'วันที่ได้มา'
  ]);
  const rawWStart = findByAliases(['warrantystartdate', 'warrantystart', 'วันที่ของการรับประกัน', 'column2']);
  const rawWEnd = findByAliases(['warrantyenddate', 'warrantyend', 'วันสิ้นสุดการรับประกัน', 'column3']);
  const resolvedWarranty = resolveZmme020WarrantyDates(installationDate, rawWStart, rawWEnd);
  const rawBatch = findByAliases(['batch', 'เลขที่แบทช์']);

  return {
    voltageLevel: findByAliases(['voltagelevelkv', 'voltagelevel', 'voltage', 'ระดับแรงดัน']),
    peaArea: findByAliases(['peaarea', 'area', 'เขต']),
    city: findByAliases(['city', 'province', 'จังหวัด']),
    gps: findByAliases(['gps', 'coordinates', 'พิกัด']),
    locationType: findByAliases(['locationtype', 'สถานที่ติดตั้ง']),
    ads: findByAliases(['equipmentnumberads', 'ads', 'assetnumber', 'adsnumber']),
    aa: findByAliases(['accountassetnumberaa', 'accountassetnumber', 'aa', 'เลขที่สินทรัพย์']),
    equipmentType: findByAliases(['equipmenttype', 'description', 'คำอธิบาย', 'ประเภทอุปกรณ์']),
    size: findByAliases(['size', 'ขนาด']),
    peaNumber: findByAliases(['peanumberid', 'peanumber', 'peano', 'หมายเลขpea', 'รหัสผลิตภัณฑ์เริ่มต้น']),
    operateId: findByAliases(['operateid', 'รหัสควบคุม']),
    serialNumber: findByAliases(['serialnumber', 'serialno', 'เลขที่ประจำผลิตภัณฑ์ของผู้ผลิต', 'serial']),
    manufacturer: findByAliases(['productmanufacturer', 'manufacturersapbrand', 'manufacturer', 'brand', 'ผู้ผลิตสินทรัพย์', 'ผู้ผลิต']),
    model: findByAliases(['modelsapmodel', 'model', 'เลขที่รุ่นของผู้ผลิต', 'รุ่น']),
    country: normalizeCountryToFullName(findByAliases(['countryoforigin', 'country', 'ประเทศที่ผลิต'])),
    productionMonth: findByAliases(['productionmonth', 'เดือนที่ผลิต']),
    yearOfRegistration: findByAliases(['yearofregistration', 'registrationyear', 'productionyear', 'ปีที่ก่อสร้าง', 'ปีที่ผลิต']),
    substationName: findByAliases(['substationname', 'substation', 'สถานีไฟฟ้า']),
    substationId: findByAliases(['substationid', 'รหัสสถานี']),
    feeder: findByAliases(['feeder', 'วงจร']),
    landmark: findByAliases(['landmark', 'landmarklocation', 'จุดสังเกต']),
    installationDate,
    wbs: findByAliases(['wbs', 'wbselement', 'องค์ประกอบwbs']),
    workOrder: findByAliases(['workorder', 'ใบสั่งงาน']),
    businessType: findByAliases(['businesstype', 'businessarea', 'ประเภทธุรกิจ']),
    costCenter: findByAliases(['costcenter', 'ศูนย์ต้นทุน']),
    gistag: findByAliases(['gistag']),
    classVal: findByAliases(['class', 'คลาส']),
    contractNumber: findByAliases(['contractnumber', 'contractno', 'เลขที่สัญญา']),
    assetValue: findByAliases(['assetvalue', 'acquisitionvalue', 'มูลค่าการได้มา']),
    equipmentId: findByAliases(['equipmentid']),
    qrDocument: findByAliases(['qrdocument', 'qrdocumenturl', 'qrdocumentlink']),
    phase: findByAliases(['phase', 'เฟส']),
    registrationMethod: rawReg ? normalizeRegistrationMethod(rawReg) : REG_METHOD_ZMME020,
    materialCode: findByAliases(['materialcode', 'material', 'รหัสพัสดุ']),
    batch: rawBatch || 'N',
    poNumber: findByAliases(['ponumber', 'po', 'เลขที่ใบสั่งซื้อ']),
    poItem: findByAliases(['poitem', 'เลขที่รายการของเอกสารการจัดซื้อ', 'เลขที่รายการใบสั่งซื้อ']),
    maintenanceArea: findByAliases(['maintenancearea', 'พื้นที่ซ่อมบำรุง']),
    warrantyUpdateIndicator: findByAliases(['warrantyupdateindicator', 'warrantyindicator', 'ตัวบ่งชี้การอัพเดตวันที่รับประกัน']).toUpperCase(),
    warrantyStartDate: resolvedWarranty.warrantyStartDate,
    warrantyEndDate: resolvedWarranty.warrantyEndDate
  };
}

/**
 * Escapes a single CSV value safely.
 */
function csvEscape(val: unknown): string {
  const str = String(val ?? '');
  if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Generates the downloadable UTF-8 BOM Mixed 42-Column ZMME020 Input Template CSV
 * with a realistic pre-filled SAP-valid sample row (G&W / รอสำรวจ).
 */
export function buildZmme020TemplateCsvString(): string {
  const sampleRow = [
    REG_METHOD_ZMME020,       // Registration Method
    '22',                     // Voltage Level (kV)
    'C2',                     // PEA Area
    'Chon Buri',              // City
    '13.361143, 100.984673',  // GPS
    'Distribution Line',      // Location type
    'บางแสน',                 // Substation Name
    'BSN',                    // Substation ID
    '01',                     // Feeder
    'Sample ZMME020 Termination', // Landmark
    'A',                      // Phase
    '1020150215',             // Material Code (Required)
    'N',                      // Batch (Default N)
    'Dry Type Termination',   // Equipment type
    '240',                    // Size
    '',                       // PEA Number (ID) - auto-generated on registration
    '',                       // Operate ID
    '',                       // Equipment Number ADS
    '',                       // Account Asset Number (AA)
    'G&W',                    // Product Manufacturer (Must match SAP Library)
    'รอสำรวจ',                // Model (Must match SAP Library for Brand)
    '214-26-0823',            // Serial Number
    'CN',                     // Country of Origin (2-letter ISO)
    '09',                     // Production Month (MM)
    '2026',                   // Year of Registration (YYYY)
    '27/11/2026',             // Installation Date
    '',                       // Warranty Update Indicator (blank or X)
    '',                       // Warranty Start Date (blank = auto Installation Date)
    '',                       // Warranty End Date (blank = auto Start + 1yr - 1day)
    'Z_TM_TL',                // Class (auto-derived if blank)
    'สญ1-พร-132-2569',        // Contract Number
    '',                       // PO Number (optional)
    '',                       // PO Item (optional)
    '',                       // Maintenance Area (optional)
    '',                       // Asset Value (optional)
    '',                       // WBS (optional)
    '',                       // Work Order (optional)
    '',                       // Business Type (optional)
    '',                       // Cost Center (optional)
    '',                       // GISTAG (optional)
    '',                       // Equipment ID (auto-generated)
    ''                        // QR Document (optional)
  ];

  const lines = [
    ZMME020_MIXED_CSV_HEADERS.map(csvEscape).join(','),
    sampleRow.map(csvEscape).join(',')
  ];
  return '\uFEFF' + lines.join('\r\n');
}

/**
 * Serializes registered ZMME020 rows back into the Mixed 42-Column CSV format
 * (including auto-generated PEA Number, Equipment ID, resolved Warranty Dates, etc.).
 */
export function buildZmme020UpdatedCsvString(records: Array<{
  registrationMethod?: string;
  voltageLevel?: string;
  peaArea?: string;
  city?: string;
  gps?: string;
  locationType?: string;
  substationName?: string;
  substationId?: string;
  feeder?: string;
  landmark?: string;
  phase?: string;
  materialCode?: string;
  batch?: string;
  equipmentType?: string;
  size?: string;
  peaNumber?: string;
  operateId?: string;
  ads?: string;
  aa?: string;
  manufacturer?: string;
  model?: string;
  serialNumber?: string;
  country?: string;
  productionMonth?: string;
  yearOfRegistration?: string | number;
  installationDate?: string;
  warrantyUpdateIndicator?: string;
  warrantyStartDate?: string;
  warrantyEndDate?: string;
  classVal?: string;
  contractNumber?: string;
  poNumber?: string;
  poItem?: string;
  maintenanceArea?: string;
  assetValue?: string;
  wbs?: string;
  workOrder?: string;
  businessType?: string;
  costCenter?: string;
  gistag?: string;
  equipmentId?: string;
  qrDocument?: string;
}>): string {
  const rows = [ZMME020_MIXED_CSV_HEADERS.map(csvEscape).join(',')];
  for (const r of records) {
    const resolvedW = resolveZmme020WarrantyDates(
      r.installationDate,
      r.warrantyStartDate,
      r.warrantyEndDate
    );
    const vals = [
      normalizeRegistrationMethod(r.registrationMethod || REG_METHOD_ZMME020),
      r.voltageLevel || '',
      r.peaArea || '',
      r.city || '',
      r.gps || '',
      r.locationType || '',
      r.substationName || '',
      r.substationId || '',
      r.feeder || '',
      r.landmark || '',
      r.phase || '',
      r.materialCode || '',
      r.batch || 'N',
      r.equipmentType || '',
      r.size || '',
      r.peaNumber || '',
      r.operateId || '',
      r.ads || '',
      r.aa || '',
      r.manufacturer || '',
      r.model || '',
      r.serialNumber || '',
      normalizeCountryToIso2(r.country),
      r.productionMonth || '',
      r.yearOfRegistration ?? '',
      r.installationDate || '',
      r.warrantyUpdateIndicator || '',
      resolvedW.warrantyStartDate,
      resolvedW.warrantyEndDate,
      r.classVal || getDefaultClassForEquipmentType(r.equipmentType || '') || '',
      r.contractNumber || '',
      r.poNumber || '',
      r.poItem || '',
      r.maintenanceArea || '',
      r.assetValue || '',
      r.wbs || '',
      r.workOrder || '',
      r.businessType || '',
      r.costCenter || '',
      r.gistag || '',
      r.equipmentId || '',
      r.qrDocument || ''
    ];
    rows.push(vals.map(csvEscape).join(','));
  }
  return '\uFEFF' + rows.join('\r\n');
}

/**
 * Derives SAP Object Type (Z4110/Z4100/Z4210/Z4200/Z4310/Z4300) matching ZPMC001 & ZMME020 rules.
 */
export function resolveSapObjectType(voltageLevel?: string, equipmentType?: string): string {
  const vRaw = String(voltageLevel || '').replace(/[^\d.]/g, '');
  const eqLower = String(equipmentType || '').toLowerCase();
  const isCircuit =
    eqLower.includes('cable') ||
    eqLower.includes('circuit') ||
    eqLower.includes('line');

  if (vRaw === '115') return isCircuit ? 'Z4100' : 'Z4110';
  if (vRaw === '22' || vRaw === '33') return isCircuit ? 'Z4200' : 'Z4210';
  if (vRaw === '0.4' || vRaw === '04') return isCircuit ? 'Z4300' : 'Z4310';
  return isCircuit ? 'Z4200' : 'Z4210';
}

export interface Zmme020SapTxtInput {
  peaNumber: string;
  materialCode: string;
  equipmentType: string;
  batch?: string;
  voltageLevel?: string;
  installationDate?: string;
  assetValue?: string;
  manufacturer?: string;
  model?: string;
  serialNumber?: string;
  country?: string;
  yearOfRegistration?: string | number;
  productionMonth?: string;
  businessType?: string;
  costCenter?: string;
  wbs?: string;
  warrantyUpdateIndicator?: string;
  warrantyStartDate?: string;
  warrantyEndDate?: string;
  maintenanceArea?: string;
  poNumber?: string;
  poItem?: string;
  classVal?: string;
  contractNumber?: string;
}

const cleanTabField = (val?: string | number | null): string => {
  if (val === null || val === undefined) return '';
  return String(val).replace(/[\t\r\n]+/g, ' ').trim();
};

const cleanNumericAssetValue = (val?: string | number | null): string => {
  const s = cleanTabField(val);
  if (!s || s.toLowerCase() === 'n/a' || s === '-') return '';
  const stripped = s.replace(/[^\d.]/g, '');
  return stripped || '';
};

const normalizeProdYear = (val?: string | number | null): string => {
  const s = cleanTabField(val);
  if (!s) return '';
  const n = parseInt(s, 10);
  if (Number.isNaN(n)) return '';
  return String(n >= 2400 ? n - 543 : n);
};

const normalizeProdMonth = (val?: string | number | null): string => {
  const s = cleanTabField(val);
  if (!s) return '';
  const n = parseInt(s, 10);
  if (Number.isNaN(n) || n < 1 || n > 12) return s;
  return String(n).padStart(2, '0');
};

/**
 * Generates the exact SAP ZMME020 tab-delimited, headerless text content:
 * - Block 1: ALL S rows (39 columns, indices 0..38)
 * - Block 2: ALL C rows (6 columns, or 7 when PO Number is populated)
 * Uses CRLF (\r\n) line endings matching ZMME020test.txt.
 */
export function buildZmme020SapTxtContent(records: Zmme020SapTxtInput[]): {
  content: string;
  sRowCount: number;
  cRowCount: number;
} {
  const sLines: string[] = [];
  const cLines: string[] = [];

  for (const r of records) {
    const peaNo = cleanTabField(r.peaNumber);
    const matCode = cleanTabField(r.materialCode);
    const eqType = cleanTabField(r.equipmentType);
    const batch = cleanTabField(r.batch) || 'N';
    const objType = resolveSapObjectType(r.voltageLevel, eqType);
    const installYYYYMMDD = formatDateToSapYYYYMMDD(r.installationDate);
    const resolvedW = resolveZmme020WarrantyDates(
      r.installationDate,
      r.warrantyStartDate,
      r.warrantyEndDate
    );
    const acqVal = cleanNumericAssetValue(r.assetValue);
    const prodYear = normalizeProdYear(r.yearOfRegistration);
    const prodMonth = normalizeProdMonth(r.productionMonth);
    const poNum = cleanTabField(r.poNumber);
    const poItem = cleanTabField(r.poItem);
    const maintArea = cleanTabField(r.maintenanceArea);
    const wIndicator = cleanTabField(r.warrantyUpdateIndicator).toUpperCase() === 'X' ? 'X' : '';
    const resolvedClass = cleanTabField(r.classVal) || getDefaultClassForEquipmentType(eqType) || '';
    const contractNo = cleanTabField(r.contractNumber);

    // 39 columns (indices 0..38)
    const sCols: string[] = [
      'S',                                  // [0] Record Type
      peaNo,                                // [1] Product No Start
      peaNo,                                // [2] Product No End
      matCode,                              // [3] Material Code
      'M',                                  // [4] Equipment Category (fixed M)
      eqType,                               // [5] Description
      batch,                                // [6] Batch (default N)
      objType,                              // [7] Object Type
      '',                                   // [8] Weight (KG)
      '',                                   // [9] Size / Dimension
      installYYYYMMDD,                      // [10] Start-up Date (YYYYMMDD)
      acqVal,                               // [11] Acquisition Value
      installYYYYMMDD,                      // [12] Acquisition Date (YYYYMMDD)
      cleanTabField(r.manufacturer),        // [13] Manufacturer (SAP Brand)
      cleanTabField(r.model),               // [14] Model (SAP Model)
      cleanTabField(r.serialNumber),        // [15] Manufacturer Serial No
      normalizeCountryToIso2(cleanTabField(r.country)), // [16] Country of Origin (ISO 2)
      prodYear,                             // [17] Construction / Production Year (YYYY)
      prodMonth,                            // [18] Production Month (MM)
      '',                                   // [19] Object Material
      '',                                   // [20] Sort Field
      cleanTabField(r.businessType),        // [21] Business Area
      cleanTabField(r.costCenter),          // [22] Cost Center
      cleanTabField(r.wbs),                 // [23] WBS Element
      '', '', '', '', '', '', '', '', '',   // [24..32] Maint Plant / Work Center / Cert (9 cols)
      wIndicator,                           // [33] Warranty Update Indicator (blank or X)
      resolvedW.warrantyStartDate,          // [34] Warranty Start Date (YYYYMMDD)
      resolvedW.warrantyEndDate,            // [35] Warranty End Date (YYYYMMDD)
      maintArea,                            // [36] Maintenance Area
      poNum,                                // [37] PO Number
      poItem                                // [38] PO Item
    ];
    sLines.push(sCols.join('\t'));

    // C row: 6 columns (indices 0..5), or 7 columns if PO Number is populated
    const cCols: string[] = [
      'C',          // [0] Record Type
      peaNo,        // [1] Product No Start
      peaNo,        // [2] Product No End
      matCode,      // [3] Material Code
      resolvedClass,// [4] Class
      contractNo    // [5] Contract No.
    ];
    if (poNum) {
      cCols.push(poNum); // [6] PO Number (omitted when blank to match ZMME020test.txt)
    }
    cLines.push(cCols.join('\t'));
  }

  const allLines = [...sLines, ...cLines];
  return {
    content: allLines.join('\r\n') + (allLines.length > 0 ? '\r\n' : ''),
    sRowCount: sLines.length,
    cRowCount: cLines.length
  };
}

/**
 * Encodes Unicode text (including Thai characters) into Windows-874 / TIS-620 ANSI bytes.
 */
export function encodeWindows874Ansi(text: string): Uint8Array {
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code <= 0x7f) {
      bytes.push(code);
    } else if (code >= 0x0e01 && code <= 0x0e3a) {
      bytes.push(code - 0x0e00 + 0xa0);
    } else if (code >= 0x0e3f && code <= 0x0e5b) {
      bytes.push(code - 0x0e00 + 0xa0);
    } else if (code === 0x20ac) {
      bytes.push(0x80);
    } else if (code === 0x2013) {
      bytes.push(0x96);
    } else if (code === 0x2014) {
      bytes.push(0x97);
    } else if (code === 0x2018) {
      bytes.push(0x91);
    } else if (code === 0x2019) {
      bytes.push(0x92);
    } else if (code === 0x201c) {
      bytes.push(0x93);
    } else if (code === 0x201d) {
      bytes.push(0x94);
    } else if (code === 0x00a0) {
      bytes.push(0xa0);
    } else {
      bytes.push(0x3f); // '?' fallback for unmapped characters
    }
  }
  return new Uint8Array(bytes);
}
