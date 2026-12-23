import { CableAsset, GeneralInformation, EngineeringInformation, VisualInformation, PDDiagnosticInformation, EquipmentType, LocationType, PDResultType, TanDeltaResult } from '../types';
import { calculateHealth, generateEquipmentId, getEquipmentConditionPrefix, getCityAbbreviation, getLocationTypeAbbreviation, getEquipmentTypeAbbreviation2, getVoltageCode, getPea6Digits, getAreaFromCity, PEA_AREAS, PEA_AREA_NAMES, PEA_AREA_CITIES, getCityGpsCenter, parseEquipmentIdDetails, CITY_ABBREVIATION_TO_NAME, getDefaultClassForEquipmentType } from './peaData';
import { getCentralAdminDatabaseConfig, getAllSectorSpreadsheets } from './firestore';
import { getBangkokTimestamp, getTimestampMinuteKey } from './dateUtils';
import { getAuthHeadersForApi } from './userManagement';
import { normalizeRegistrationMethod, REG_METHOD_ZPMC001, normalizeCountryToFullName } from './zmme020Utils';

// Helper to resolve an effective Google access token from parameters, session/localStorage
export function getEffectiveGoogleToken(token?: string | null): string | null {
  if (token && typeof token === 'string' && token.trim().length > 0) {
    try {
      localStorage.setItem('pea_google_token', token.trim());
    } catch (e) {}
    return token.trim();
  }
  try {
    const sessToken = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('google_access_token') : null;
    if (sessToken && sessToken.trim().length > 0) return sessToken.trim();
    const saved = localStorage.getItem('pea_google_token');
    if (saved && saved.trim().length > 0) return saved.trim();
  } catch (e) {}
  return null;
}

function clearExpiredGoogleTokenIf401(status: number, usedToken: string | null): boolean {
  if (status !== 401 || !usedToken) return false;
  try {
    const saved = localStorage.getItem('pea_google_token');
    if (!saved || saved.trim() === usedToken.trim()) {
      localStorage.removeItem('pea_google_token');
      localStorage.removeItem('pea_google_token_email');
    }
    const sessToken = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('google_access_token') : null;
    if (!sessToken || sessToken.trim() === usedToken.trim()) {
      sessionStorage.removeItem('google_access_token');
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('pea-google-token-expired'));
    }
  } catch (e) {}
  return true;
}

function normalizeSpreadsheetId(rawId?: string | null): string {
  const val = String(rawId || '').trim();
  if (!val) return '';
  const urlMatch = val.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/i);
  if (urlMatch && urlMatch[1]) return urlMatch[1].trim();
  return val;
}

// Helper to enforce strict public View-Only (anyone: reader) permissions and remove any legacy public writer permissions
export async function makeFileReadableByAnyone(accessToken: string, fileId: string): Promise<void> {
  if (!accessToken || !fileId) return;
  try {
    const listRes = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/permissions?fields=permissions(id,type,role)`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    let hasAnyoneReader = false;
    if (listRes.ok) {
      const listData = await listRes.json();
      const perms: any[] = listData?.permissions || [];
      for (const perm of perms) {
        if (perm.type === 'anyone' && perm.role !== 'reader') {
          await fetch(
            `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/permissions/${encodeURIComponent(perm.id)}`,
            {
              method: 'DELETE',
              headers: { Authorization: `Bearer ${accessToken}` }
            }
          ).catch(() => {});
        } else if (perm.type === 'anyone' && perm.role === 'reader') {
          hasAnyoneReader = true;
        }
      }
    }

    if (!hasAnyoneReader) {
      await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/permissions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          role: 'reader',
          type: 'anyone'
        })
      });
    }
  } catch (e) {
    console.warn(`Failed to enforce View-Only permission on file ${fileId}:`, e);
  }
}

export const VERIFIED_MANAGER_EMAILS = [
  'g51056018@gmail.com',
  'natthakorn@rockchatn.com',
  'moskmitl50@gmail.com'
];

export async function ensureManagersHaveEditorAccess(
  accessToken: string,
  extraManagerEmails: string[] = []
): Promise<{
  totalFiles: number;
  sharedCount: number;
  alreadySharedCount: number;
  externalForbiddenCount: number;
}> {
  const result = {
    totalFiles: 0,
    sharedCount: 0,
    alreadySharedCount: 0,
    externalForbiddenCount: 0
  };
  if (!accessToken) return result;

  const targetEmails = Array.from(
    new Set(
      [...VERIFIED_MANAGER_EMAILS, ...extraManagerEmails]
        .map(e => String(e || '').toLowerCase().trim())
        .filter(e => e.includes('@'))
    )
  );
  if (targetEmails.length === 0) return result;

  try {
    const masterMap = await getMasterSpreadsheetsMap(accessToken, false);
    const fileIds = Array.from(
      new Set([
        ...Object.values(masterMap.spreadsheets || {}),
        ...Object.values(masterMap.folders || {})
      ].map(id => normalizeSpreadsheetId(id)).filter(Boolean))
    );
    result.totalFiles = fileIds.length;

    for (const fileId of fileIds) {
      try {
        const listRes = await fetch(
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/permissions?fields=permissions(id,type,role,emailAddress)&supportsAllDrives=true`,
          { headers: { Authorization: `Bearer ${accessToken}` } }
        );
        if (!listRes.ok) {
          if (listRes.status === 403 || listRes.status === 404) {
            result.externalForbiddenCount++;
          }
          continue;
        }
        const listData = await listRes.json().catch(() => ({}));
        const perms: any[] = listData?.permissions || [];

        for (const mgrEmail of targetEmails) {
          const existing = perms.find(
            p => p.type === 'user' && String(p.emailAddress || '').toLowerCase().trim() === mgrEmail
          );
          if (existing && (existing.role === 'writer' || existing.role === 'owner')) {
            result.alreadySharedCount++;
            continue;
          }
          const shareRes = await fetch(
            `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/permissions?sendNotificationEmail=false&supportsAllDrives=true`,
            {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${accessToken}`,
                'Content-Type': 'application/json'
              },
              body: JSON.stringify({
                role: 'writer',
                type: 'user',
                emailAddress: mgrEmail
              })
            }
          ).catch(() => null);
          if (shareRes && shareRes.ok) {
            result.sharedCount++;
          } else if (shareRes && (shareRes.status === 403 || shareRes.status === 404)) {
            result.externalForbiddenCount++;
          }
        }
      } catch (fileErr) {
        // Ignore individual file permission checks
      }
    }
  } catch (err) {
    console.warn('[Manager Editor Share Notice]:', err);
  }
  return result;
}

// Master Spreadsheet mapping retriever combining Firestore Central DB config and Drive discovery
export async function getMasterSpreadsheetsMap(
  accessToken?: string | null,
  allowMutations: boolean = false
): Promise<{
  spreadsheets: { [area: string]: string };
  folders: { [area: string]: string };
}> {
  const spreadsheets: { [area: string]: string } = {};
  const folders: { [area: string]: string } = {};

  // 1. Fetch from Firestore Central Config
  try {
    const config = await getCentralAdminDatabaseConfig();
    if (config?.spreadsheetsByArea) {
      for (const [area, sId] of Object.entries(config.spreadsheetsByArea)) {
        const cleanId = normalizeSpreadsheetId(sId);
        if (cleanId) spreadsheets[area.toUpperCase().trim()] = cleanId;
      }
    }
    if (config?.foldersByArea) {
      for (const [area, fId] of Object.entries(config.foldersByArea)) {
        if (fId) folders[area.toUpperCase().trim()] = String(fId).trim();
      }
    }
  } catch (e) {
    console.warn("Error getting central config for spreadsheets map:", e);
  }

  // 2. Fetch from sector_spreadsheets Firestore collection
  try {
    const sectorSheets = await getAllSectorSpreadsheets();
    for (const [area, item] of Object.entries(sectorSheets)) {
      const cleanId = normalizeSpreadsheetId(item.spreadsheetId);
      if (cleanId) spreadsheets[area.toUpperCase().trim()] = cleanId;
      if (item.folderId) folders[area.toUpperCase().trim()] = String(item.folderId).trim();
    }
  } catch (e) {
    console.warn("Error getting sector spreadsheets from Firestore:", e);
  }

  // 3. Auto discover from Drive ONLY for areas not yet mapped from Firestore central config
  const mappedAreaCount = PEA_AREAS.filter(a => Boolean(spreadsheets[a])).length;
  if (accessToken && mappedAreaCount < PEA_AREAS.length) {
    try {
      const discovered = await autoDiscoverAndSync(accessToken, allowMutations);
      if (discovered.spreadsheets) {
        for (const [areaKey, sheetId] of Object.entries(discovered.spreadsheets)) {
          const upper = areaKey.toUpperCase();
          if (sheetId && !spreadsheets[upper]) {
            spreadsheets[upper] = sheetId;
          }
        }
      }
      if (discovered.folders) {
        for (const [areaKey, fId] of Object.entries(discovered.folders)) {
          const upper = areaKey.toUpperCase();
          if (fId && !folders[upper]) {
            folders[upper] = fId;
          }
        }
      }
    } catch (e) {
      console.warn("Auto discover spreadsheets error:", e);
    }
  }

  return { spreadsheets, folders };
}

// Session cache for ultra-fast regional identifier cross-checks (TTL: 60 seconds)
let fastRegionalIdentifierCache: {
  timestamp: number;
  assets: CableAsset[];
} | null = null;

export function invalidateFastRegionalIdentifierCache(): void {
  fastRegionalIdentifierCache = null;
}

// High-speed lightweight regional identifier fetcher for Triple-Identifier Cross-Check Engine
export async function fetchFastRegionalIdentifiers(
  accessToken: string | null | undefined,
  fallbackAssets: CableAsset[] = []
): Promise<CableAsset[]> {
  const now = Date.now();
  if (
    fastRegionalIdentifierCache &&
    now - fastRegionalIdentifierCache.timestamp < 60000 &&
    fastRegionalIdentifierCache.assets.length > 0
  ) {
    return fastRegionalIdentifierCache.assets;
  }

  const collected: CableAsset[] = [];
  const seenKeys = new Set<string>();

  // 1. Immediately absorb in-memory assets (0ms latency)
  if (fallbackAssets && fallbackAssets.length > 0) {
    fallbackAssets.forEach(a => {
      const pea = (a.peaNumber || '').trim().toUpperCase();
      const ads = (a.assetNumber || a.adsNumber || '').trim().toUpperCase();
      const aa = (a.adsNumber || a.assetNumber || '').trim().toUpperCase();
      const key = a.equipmentId || `${pea}_${ads}_${aa}_${a.number}`;
      if (key && !seenKeys.has(key)) {
        seenKeys.add(key);
        collected.push(a);
      }
    });
  }

  // 2. Fetch Tab 1 'General Information'!A2:AI in parallel across all 12 regional sheets (direct OAuth + backend proxy fallback)
  let token = getEffectiveGoogleToken(accessToken);
  const parseGeneralRowsToAssets = (area: string, rows: any[][]): CableAsset[] => {
    const parsed: CableAsset[] = [];
    rows.forEach((row, idx) => {
      if (!row || row.length === 0 || !row.some(c => c && String(c).trim() !== '')) return;

      const peaNumber = (row[13] || '').toString().trim();
      const assetNumber = (row[14] || '').toString().trim(); // Equipment Number ADS
      const adsNumber = (row[15] || '').toString().trim();   // Account Asset Number AA
      const productionMonth = (row[16] || '').toString().trim(); // Column Q
      const installationDate = formatToDDMMYYYY((row[17] || '').toString().trim()); // Column R
      const wbs = (row[18] || '').toString().trim(); // Column S
      const businessType = (row[19] || '').toString().trim(); // Column T
      const costCenter = (row[20] || '').toString().trim(); // Column U
      const gistag = (row[21] || '').toString().trim(); // Column V
      const contractNumber = (row[23] || '').toString().trim(); // Column X
      const feeder = (row[24] || '').toString().trim(); // Column Y
      const substationId = (row[25] || '').toString().trim(); // Column Z
      const operateId = (row[26] || '').toString().trim(); // Column AA
      const serialNumber = (row[27] || '').toString().trim(); // Column AB
      const model = (row[28] || '').toString().trim(); // Column AC
      const workOrder = (row[29] || '').toString().trim(); // Column AD
      const size = (row[30] || '').toString().trim(); // Column AE
      const assetValue = (row[31] || '').toString().trim(); // Column AF
      const equipmentId = (row[32] || row[30] || '').toString().trim(); // Column AG
      const qrDocument = (row[33] || '').toString().trim(); // Column AH
      const phase = (row[34] || '').toString().trim(); // Column AI
      const registrationMethod = normalizeRegistrationMethod((row[35] || '').toString().trim()); // Column AJ
      const materialCode = (row[36] || '').toString().trim(); // Column AK
      const batch = (row[37] || '').toString().trim(); // Column AL
      const poNumber = (row[38] || '').toString().trim(); // Column AM
      const poItem = (row[39] || '').toString().trim(); // Column AN
      const maintenanceArea = (row[40] || '').toString().trim(); // Column AO
      const warrantyUpdateIndicator = (row[41] || '').toString().trim(); // Column AP
      const warrantyStartDate = (row[42] || '').toString().trim(); // Column AQ
      const warrantyEndDate = (row[43] || '').toString().trim(); // Column AR

      const parsedEq = equipmentId ? parseEquipmentIdDetails(equipmentId) : {};

      const rawArea = (area && PEA_AREAS.includes(area.toUpperCase() as any))
        ? area.toUpperCase()
        : (parsedEq.area || (row[4] ? getAreaFromCity((row[4] || '').toString().trim()) : null) || 'S2');

      const rawCity = (row[4] || '').toString().trim();
      const resolvedCity = (rawCity && rawCity !== area)
        ? (CITY_ABBREVIATION_TO_NAME[rawCity.toUpperCase()] || rawCity)
        : (parsedEq.city || (PEA_AREA_CITIES[rawArea]?.[0] || ''));

      const rawVolt = (row[3] || '').toString().trim();
      const resolvedVolt = (rawVolt ? String(rawVolt).replace(/[^0-9.]/g, '') : '') || parsedEq.voltageLevel || (rawArea === 'S2' || rawArea === 'S3' ? '33' : '115');

      const resolvedLocType = ((row[8] || '').toString().trim() || parsedEq.locationType || 'Distribution Line') as LocationType;
      const resolvedEqType = ((row[5] || '').toString().trim() || parsedEq.equipmentType || 'Cold Shrink Termination') as EquipmentType;
      const resolvedYear = parseInt(row[12], 10) || parsedEq.year || new Date().getFullYear();

      let cls = (row[22] || '').toString().trim(); // Column W
      if (cls === 'Z_RU' || !cls) {
        cls = getDefaultClassForEquipmentType(resolvedEqType);
      }

      parsed.push({
        number: parseInt(row[0], 10) || idx + 1,
        timestamp: (row[1] || '').toString().trim(),
        operatorName: (row[2] || '').toString().trim(),
        voltageLevel: resolvedVolt,
        city: resolvedCity,
        area: rawArea,
        equipmentType: resolvedEqType,
        manufacturer: (row[6] || '').toString().trim(),
        country: normalizeCountryToFullName((row[7] || '').toString().trim()),
        locationType: resolvedLocType,
        substationName: (row[9] || '').toString().trim(),
        landmark: (row[10] || '').toString().trim(),
        gps: { lat: 0, lng: 0 },
        yearOfRegistration: resolvedYear,
        peaNumber,
        assetNumber,
        adsNumber,
        productionMonth,
        installationDate,
        wbs,
        businessType,
        costCenter,
        gistag,
        class: cls,
        contractNumber,
        feeder,
        substationId,
        operateId,
        serialNumber,
        model,
        workOrder,
        size,
        assetValue,
        equipmentId: equipmentId || `PEA-${rawArea}-${idx + 1}`,
        qrDocument,
        phase,
        registrationMethod,
        materialCode,
        batch,
        poNumber,
        poItem,
        maintenanceArea,
        warrantyUpdateIndicator,
        warrantyStartDate,
        warrantyEndDate
      } as any);
    });
    return parsed;
  };

  try {
    const { spreadsheets } = await getMasterSpreadsheetsMap(token, false);
    const entries = Object.entries(spreadsheets);

    if (entries.length > 0) {
      const results = await Promise.all(
        entries.map(async ([area, sheetId]) => {
          // Try direct Google Sheets API when OAuth token is present
          if (token) {
            try {
              const range = encodeURIComponent("'General Information'!A2:AR");
              const res = await fetchWithRetry(
                `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${range}?majorDimension=ROWS`,
                { headers: { Authorization: `Bearer ${token}` } },
                2,
                600
              );

              if (res.ok) {
                const data = await res.json();
                const rows: any[][] = data.values || [];
                return parseGeneralRowsToAssets(area, rows);
              }
              if (clearExpiredGoogleTokenIf401(res.status, token)) {
                token = null;
              }
            } catch (sheetErr) {
              console.warn(`Fast regional identifier direct query for ${area} falling back to proxy:`, sheetErr);
            }
          }

          // Fallback to /api/sheets/data CSV proxy for credential users or when OAuth token lacks access
          try {
            const proxyRes = await fetch(`/api/sheets/data?spreadsheetId=${encodeURIComponent(sheetId)}`);
            if (proxyRes.ok) {
              const proxyData = await proxyRes.json().catch(() => ({}));
              const genRows: any[][] = proxyData?.valueRanges?.[0]?.values || [];
              if (genRows.length > 1) {
                return parseGeneralRowsToAssets(area, genRows.slice(1));
              }
            }
          } catch (proxyErr) {
            console.warn(`Fast regional identifier proxy fallback for ${area}:`, proxyErr);
          }

          return [];
        })
      );

      results.flat().forEach(a => {
        const pea = (a.peaNumber || '').trim().toUpperCase();
        const ads = (a.assetNumber || a.adsNumber || '').trim().toUpperCase();
        const aa = (a.adsNumber || a.assetNumber || '').trim().toUpperCase();
        const key = a.equipmentId || `${pea}_${ads}_${aa}_${a.number}`;
        if (key && !seenKeys.has(key)) {
          seenKeys.add(key);
          collected.push(a);
        }
      });
    }
  } catch (err) {
    console.warn("Failed fast regional identifier scan:", err);
  }

  // 3. Absorbed local storage backup if empty
  if (collected.length === 0) {
    try {
      const local = localStorage.getItem('local_cable_assets') || localStorage.getItem('pea_central_assets_backup');
      if (local) {
        const parsed = JSON.parse(local);
        if (Array.isArray(parsed)) {
          parsed.forEach(a => {
            const pea = (a.peaNumber || '').trim().toUpperCase();
            const ads = (a.assetNumber || a.adsNumber || '').trim().toUpperCase();
            const aa = (a.adsNumber || a.assetNumber || '').trim().toUpperCase();
            const key = a.equipmentId || `${pea}_${ads}_${aa}_${a.number}`;
            if (key && !seenKeys.has(key)) {
              seenKeys.add(key);
              collected.push(a);
            }
          });
        }
      }
    } catch (e) {}
  }

  fastRegionalIdentifierCache = {
    timestamp: now,
    assets: collected
  };

  return collected;
}

// Helper to list existing spreadsheets matching our pattern
export async function listSpreadsheets(accessToken: string): Promise<{ name: string; id: string }[]> {
  const query = encodeURIComponent("name contains 'PEA Cable Asset Database -' and mimeType = 'application/vnd.google-apps.spreadsheet'");
  const res = await fetch(`https://www.googleapis.com/drive/v3/files?q=${query}&fields=files(id, name)`, {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  if (!res.ok) throw new Error('Failed to list spreadsheets');
  const data = await res.json();
  return data.files || [];
}

// Helper to automatically discover all existing spreadsheets and image folders in Google Drive
export async function autoDiscoverAndSync(
  accessToken: string,
  allowMutations: boolean = false
): Promise<{
  spreadsheets: { [area: string]: string };
  folders: { [area: string]: string };
}> {
  const spreadsheets: { [area: string]: string } = {};
  const folders: { [area: string]: string } = {};

  try {
    // 1. List all spreadsheets containing the pattern
    const sheetQuery = encodeURIComponent("name contains 'PEA Cable Asset Database' and mimeType = 'application/vnd.google-apps.spreadsheet'");
    const sheetRes = await fetch(`https://www.googleapis.com/drive/v3/files?q=${sheetQuery}&fields=files(id, name)&pageSize=100`, {
      headers: { Authorization: `Bearer ${accessToken}` }
    });
    if (sheetRes.ok) {
      const sheetData = await sheetRes.json();
      const files = sheetData.files || [];
      files.forEach((file: any) => {
        const match = file.name.match(/PEA\s+Cable\s+Asset\s+Database\s*-\s*([A-Za-z0-9]+)/i) || 
                      file.name.match(/PEA\s+Cable\s+Asset\s+Database\s+([A-Za-z0-9]+)/i);
        if (match) {
          const area = match[1].trim().toUpperCase();
          spreadsheets[area] = file.id;
          if (allowMutations) {
            makeFileReadableByAnyone(accessToken, file.id).catch(() => {});
          }
        }
      });
    }

    // 2. List all folders containing the pattern
    const folderQuery = encodeURIComponent("name contains 'PEA Cable Asset Images' and mimeType = 'application/vnd.google-apps.folder'");
    const folderRes = await fetch(`https://www.googleapis.com/drive/v3/files?q=${folderQuery}&fields=files(id, name)&pageSize=100`, {
      headers: { Authorization: `Bearer ${accessToken}` }
    });
    if (folderRes.ok) {
      const folderData = await folderRes.json();
      const files = folderData.files || [];
      files.forEach((file: any) => {
        const match = file.name.match(/PEA\s+Cable\s+Asset\s+Images\s*-\s*([A-Za-z0-9]+)/i) || 
                      file.name.match(/PEA\s+Cable\s+Asset\s+Images\s+([A-Za-z0-9]+)/i);
        if (match) {
          const area = match[1].trim().toUpperCase();
          folders[area] = file.id;
          if (allowMutations) {
            makeFileReadableByAnyone(accessToken, file.id).catch(() => {});
          }
        }
      });
    }

    // Create folder on-demand for any mapped spreadsheet ONLY when Admin mutations are allowed
    if (allowMutations) {
      const areas = ['N1', 'N2', 'N3', 'C1', 'C2', 'C3', 'S1', 'S2', 'S3', 'NE1', 'NE2', 'NE3'];
      for (const area of areas) {
        const sheetId = spreadsheets[area];
        if (sheetId && !folders[area]) {
          try {
            const folderMetadata = {
              name: `PEA Cable Asset Images - ${area}`,
              mimeType: 'application/vnd.google-apps.folder'
            };
            const fRes = await fetch('https://www.googleapis.com/drive/v3/files', {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${accessToken}`,
                'Content-Type': 'application/json'
              },
              body: JSON.stringify(folderMetadata)
            });
            if (fRes.ok) {
              const fData = await fRes.json();
              const folderId = fData.id;
              folders[area] = folderId;

              // Set Folder Permission to public reader
              await fetch(`https://www.googleapis.com/drive/v3/files/${folderId}/permissions`, {
                method: 'POST',
                headers: {
                  Authorization: `Bearer ${accessToken}`,
                  'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                  role: 'reader',
                  type: 'anyone'
                })
              });
            }
          } catch (err) {
            console.error(`Failed to create missing image folder for ${area}:`, err);
          }
        }
      }
    }
  } catch (err) {
    console.error("Error in autoDiscoverAndSync:", err);
  }

  return { spreadsheets, folders };
}

// Helper to create a new spreadsheet template
export async function createSheetsTemplate(accessToken: string, interestArea?: string): Promise<{ spreadsheetId: string; folderId: string }> {
  // First check for existing
  const existingSheets = await listSpreadsheets(accessToken);
  const areaSuffix = interestArea && interestArea !== 'ALL' ? ` - ${interestArea}` : '';
  const sheetName = `PEA Cable Asset Database${areaSuffix}`;
  
  const existing = existingSheets.find(s => s.name === sheetName);
  
  if (existing) {
    // In a real app we might need to find the corresponding folder ID too,
    // but for now let's assume we can re-create the folder or it's linked in firestore
    // For now, return existing sheet and create a new folder just to be safe, 
    // or better: search for folder too.
    return { spreadsheetId: existing.id, folderId: '' }; // Folder handling needs refinement
  }
  
  // 1. Create Folder in Google Drive for Images
  const folderMetadata = {
    name: `PEA Cable Asset Images${areaSuffix}`,
    mimeType: 'application/vnd.google-apps.folder'
  };

  const folderRes = await fetch('https://www.googleapis.com/drive/v3/files', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(folderMetadata)
  });

  if (!folderRes.ok) {
    const errorBody = await folderRes.text();
    if (folderRes.status === 403 && errorBody.includes('API has not been used in project')) {
      throw new Error('The Google Drive API is not enabled in your Google Cloud Project. Please enable it in the Google Cloud Console.');
    }
    throw new Error('Failed to create image folder in Google Drive. Details: ' + errorBody);
  }
  const folderData = await folderRes.json();
  const folderId = folderData.id;

  // Set Folder Permission to anyone reader so images can load in the dashboard
  await fetch(`https://www.googleapis.com/drive/v3/files/${folderId}/permissions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      role: 'reader',
      type: 'anyone'
    })
  });

  // 2. Create Google Sheet
  const sheetMetadata = {
    properties: {
      title: `PEA Cable Asset Database${areaSuffix}`
    },
    sheets: [
      { properties: { title: 'General Information', gridProperties: { columnCount: 42 } } },
      { properties: { title: 'Engineering Information', gridProperties: { columnCount: 20 } } },
      { properties: { title: 'Visual & Thermal Images', gridProperties: { columnCount: 10 } } },
      { properties: { title: 'PD & Diagnostic Data', gridProperties: { frozenRowCount: 1, columnCount: 52 } } }
    ]
  };

  const sheetRes = await fetch('https://sheets.googleapis.com/v4/spreadsheets', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(sheetMetadata)
  });

  if (!sheetRes.ok) {
    const errorBody = await sheetRes.text();
    if (sheetRes.status === 403 && errorBody.includes('API has not been used in project')) {
      throw new Error('The Google Sheets API is not enabled in your Google Cloud Project. Please enable it in the Google Cloud Console.');
    }
    throw new Error('Failed to create spreadsheet in Google Sheets. Details: ' + errorBody);
  }

  const sheetData = await sheetRes.json();
  const spreadsheetId = sheetData.spreadsheetId;

  // Set file permission to public reader so all roles can read Google Sheet data,
  // and grant verified Manager accounts Editor access so they can register/update across all regions
  await makeFileReadableByAnyone(accessToken, spreadsheetId);
  for (const mgrEmail of VERIFIED_MANAGER_EMAILS) {
    await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(spreadsheetId)}/permissions?sendNotificationEmail=false&supportsAllDrives=true`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          role: 'writer',
          type: 'user',
          emailAddress: mgrEmail
        })
      }
    ).catch(() => {});
  }

  // 3. Write Headers to each sheet
  const headers = {
    valueInputOption: 'USER_ENTERED',
    data: [
      {
        range: "'General Information'!A1:AR1",
        values: [STANDARD_GENERAL_HEADERS]
      },
      {
        range: "'Engineering Information'!A1:L1",
        values: [[
          'Number', 'Timestamp', 'Name of user or admin', 'Equipment ID', 'Load current (Amps)', 
          'Sheath Current(Amps)', 'Surface Temperature (Celsius)', 'External Discharge (pC)', 
          'Online PD Result', 'Online PD amplitude (pC)', 'Insulation Resistance (GOhm)', 
          'Tan Delta Result'
        ]]
      },
      {
        range: "'Visual & Thermal Images'!A1:F1",
        values: [[
          'Number', 'Timestamp', 'Name of user or admin', 'Equipment ID', 'Visual Picture', 'Thermal image'
        ]]
      },
      {
        range: "'PD & Diagnostic Data'!A1:AS1",
        values: [PD_DIAGNOSTIC_HEADERS]
      }
    ]
  };

  const headersRes = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchUpdate`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(headers)
  });

  if (!headersRes.ok) {
    throw new Error('Failed to initialize headers in the spreadsheet');
  }

  // 4. Seed with some initial mock data so the Sheet is populated nicely!
  const seedData = {
    valueInputOption: 'USER_ENTERED',
    data: [
      {
        range: "'General Information'!A2:AR3",
        values: [
          [
            1, '2026-07-15 10:30:00', 'Somsak PEA', '115', 'Chiang Mai', 'Underground Cable', 
            'Prysmian Group', 'Germany', 'Transmission Line', 'Chiang Mai 2 Substation', 
            'Main Highway Road 107', '18.7883, 98.9853', '2018', 'PEA-N1-UG01', 'SAP-9081234', 
            'ADS-1001', '07/2018', '2018-07-15', 'WBS-N1-001', 'Utility', 'CC-N1-908', 'GIS-N1-UG01', 
            'Class A', 'CN-2018-001', 'FDR-501', 'SUB-CM2', 'OP-N1-01', 'SN-Pry-001', 'Model A', 'WO-99881', '3x240 sq.mm', '2,500,000 THB', 'N1-115kV-2018-UND-PEA-N1-UG01', '', 'A',
            REG_METHOD_ZPMC001, '', '', '', '', '', '', '', ''
          ],
          [
            2, '2026-07-16 11:24:00', 'Somsak PEA', '115', 'Chiang Mai', 'Termination', 
            'ABB Hitachi', 'Sweden', 'Substation', 'Chiang Mai 2 Substation', 'Substation Bay 04', 
            '18.7905, 98.9950', '2018', 'PEA-N1-TR01', 'SAP-9081235', 'ADS-1002', '07/2018', '2018-07-16', 
            'WBS-N1-002', 'Utility', 'CC-N1-908', 'GIS-N1-TR01', 'Class A', 'CN-2018-002', 'FDR-501', 'SUB-CM2', 
            'OP-N1-02', 'SN-ABB-001', 'Model B', 'WO-99882', '115kV Plug-in', '1,800,000 THB', 'N1-115kV-2018-TER-PEA-N1-TR01', '', 'B',
            REG_METHOD_ZPMC001, '', '', '', '', '', '', '', ''
          ]
        ]
      },
      {
        range: "'Engineering Information'!A2:L3",
        values: [
          [
            1, '2026-07-15 10:35:00', 'Somsak PEA', 'N1-115kV-2018-UND-PEA-N1-UG01', 
            '180', '12', '45', '8', 'None', '5', '12.5', 'No Action Required'
          ],
          [
            2, '2026-07-16 11:30:00', 'Somsak PEA', 'N1-115kV-2018-TER-PEA-N1-TR01', 
            '180', '42', '58', '80', 'Corona', '75', '8.2', 'Further Study Advised'
          ]
        ]
      },
      {
        range: "'Visual & Thermal Images'!A2:F3",
        values: [
          [
            1, '2026-07-15 10:30:00', 'Somsak PEA', 'N1-115kV-2018-UND-PEA-N1-UG01', 
            'https://images.unsplash.com/photo-1544724569-5f546fd6f2b5?w=400', 
            'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=400'
          ],
          [
            2, '2026-07-16 11:24:00', 'Somsak PEA', 'N1-115kV-2018-TER-PEA-N1-TR01', 
            'https://images.unsplash.com/photo-1581092160607-ee22621dd758?w=400', 
            'https://images.unsplash.com/photo-1504384308090-c894fdcc538d?w=400'
          ]
        ]
      },
      {
        range: "'PD & Diagnostic Data'!A2:AA3",
        values: [
          [
            1, '2026-07-15 10:30:00', 'Somsak PEA', 'N1-115kV-2018-UND-PEA-N1-UG01', 'PEA-N1-UG01',
            '115', 'Chiang Mai', 'Underground Cable', 'Transmission Line', 'Chiang Mai 2 Substation',
            'https://images.unsplash.com/photo-1558494949-ef010cbdcc31?w=600', 'Phase A', '14.5',
            '185', '90°-135°', 'Internal Void', 'Advisory',
            'https://drive.google.com/file/d/sample_vlf_report/view', 'VLF_ChiangMai2_Span01.pdf', '6.4 kV (U0)',
            '1.2', '20.32m (Section Joint)', '6.4', 'Bad Contacts', 'Pass / Normal Monitoring', 'Low',
            'Online PRPD shows stable internal void baseline. Offline VLF PD shows minor localized discharge at 20.32m within safe IEEE thresholds.'
          ],
          [
            2, '2026-07-16 11:24:00', 'Somsak PEA', 'N1-115kV-2018-TER-PEA-N1-TR01', 'PEA-N1-TR01',
            '115', 'Chiang Mai', 'Termination', 'Substation', 'Chiang Mai 2 Substation',
            'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=600', '3-Phase', '812.8',
            '263', '85°-145° / 265°-325°', 'Surface Tracking / Bad Contacts', 'Critical',
            'https://drive.google.com/file/d/sample_vlf_report2/view', 'VLF_Termination_Bay04_Report.pdf', '12.8 kV (2.0xU0)',
            '3.6', '80.0m (Far Termination Joint)', '6.4', 'Surface Discharges', 'Immediate Action Required', 'High / Red Zone',
            'Severe phase-resolved discharge clusters at 85°-145° and 265°-325°. Offline VLF TDR isolates major surface tracking at 80.0m far termination.'
          ]
        ]
      }
    ]
  };

  await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchUpdate`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(seedData)
  });

  return { spreadsheetId, folderId };
}

// In-memory cache for resolved 3-level Google Drive folder hierarchy:
// Area ("PEA Cable Asset Images - {AREA}") -> City ("{City}") -> Asset ("{Equipment ID}")
const driveFolderHierarchyCache: Record<string, string> = {};

function escapeDriveQueryValue(val: string): string {
  return String(val || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

// Find an existing Google Drive folder by exact name (and optional parentId) or create it
export async function findOrCreateDriveFolder(
  accessToken: string,
  folderName: string,
  parentId?: string
): Promise<string> {
  const cleanName = String(folderName || '').trim() || 'Unassigned';
  const cacheKey = `${parentId || 'ROOT'}::${cleanName.toLowerCase()}`;
  if (driveFolderHierarchyCache[cacheKey]) {
    return driveFolderHierarchyCache[cacheKey];
  }

  const parentClause = parentId
    ? ` and '${escapeDriveQueryValue(parentId)}' in parents`
    : ` and 'root' in parents`;
  const query = encodeURIComponent(
    `name = '${escapeDriveQueryValue(cleanName)}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false${parentClause}`
  );

  try {
    const searchRes = await fetchWithBackoff(
      `https://www.googleapis.com/drive/v3/files?q=${query}&fields=files(id,name)&pageSize=5`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
      2,
      500
    );
    if (searchRes.ok) {
      const searchData = await searchRes.json();
      const existing = searchData.files?.[0];
      if (existing?.id) {
        driveFolderHierarchyCache[cacheKey] = existing.id;
        makeFileReadableByAnyone(accessToken, existing.id).catch(() => {});
        return existing.id;
      }
    }
  } catch (e) {
    console.warn(`Drive folder search warning for '${cleanName}':`, e);
  }

  // Create missing folder
  const metadata: any = {
    name: cleanName,
    mimeType: 'application/vnd.google-apps.folder'
  };
  if (parentId) {
    metadata.parents = [parentId];
  }

  const createRes = await fetchWithBackoff(
    'https://www.googleapis.com/drive/v3/files?fields=id,name',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(metadata)
    },
    2,
    600
  );

  if (!createRes.ok) {
    const errText = await createRes.text();
    throw new Error(`Could not create Drive folder '${cleanName}': ${errText}`);
  }

  const created = await createRes.json();
  const createdId = created.id;
  if (createdId) {
    driveFolderHierarchyCache[cacheKey] = createdId;
    // Set public View-Only reader permission so new/upcoming users can view only, never edit in Drive
    makeFileReadableByAnyone(accessToken, createdId).catch(() => {});
  }
  return createdId;
}

// Resolve 3-level (or 4-level with submissionFolder) Drive Hierarchy:
// Area Root Folder -> City Sub-folder -> Equipment ID Sub-folder -> [Optional Individual Submission Timestamp Folder]
export async function resolveAssetDriveFolderHierarchy(
  accessToken: string,
  options: {
    area?: string;
    city?: string;
    equipmentId?: string;
    submissionFolder?: string;
    baseAreaFolderId?: string;
  }
): Promise<{ areaFolderId: string; cityFolderId: string; assetFolderId: string; submissionFolderId?: string }> {
  const cleanArea = (options.area || 'GENERAL').trim().toUpperCase();
  const cleanCity = (options.city || 'Unassigned_City').trim().replace(/[<>:"/\\|?*]/g, '_');
  const cleanEqId = (options.equipmentId || `ASSET_${Date.now()}`).trim().replace(/[<>:"/\\|?*]/g, '_');
  const cleanSubFolder = options.submissionFolder
    ? options.submissionFolder.trim().replace(/[<>:"/\\|?*]/g, '_')
    : '';

  // Level 1: Area Main Folder ("PEA Cable Asset Images - {AREA}")
  let areaFolderId = options.baseAreaFolderId ? String(options.baseAreaFolderId).trim() : '';
  if (!areaFolderId) {
    // Also check Central / Sector config before creating a duplicate Area folder
    try {
      const map = await getMasterSpreadsheetsMap(accessToken);
      if (map.folders?.[cleanArea]) {
        areaFolderId = map.folders[cleanArea];
      }
    } catch (e) {}
  }
  if (!areaFolderId) {
    areaFolderId = await findOrCreateDriveFolder(accessToken, `PEA Cable Asset Images - ${cleanArea}`);
  }

  // Level 2: City Sub-folder inside the Area Folder
  const cityFolderId = await findOrCreateDriveFolder(accessToken, cleanCity, areaFolderId);

  // Level 3: Asset Sub-folder (named by Equipment ID) inside the City Folder
  const assetFolderId = await findOrCreateDriveFolder(accessToken, cleanEqId, cityFolderId);

  // Level 4 (Optional): Individual timestamped submission folder inside the Equipment ID Folder
  let submissionFolderId: string | undefined;
  if (cleanSubFolder) {
    submissionFolderId = await findOrCreateDriveFolder(accessToken, cleanSubFolder, assetFolderId);
  }

  return { areaFolderId, cityFolderId, assetFolderId, submissionFolderId };
}

// Persistent backend file repository upload fallback (when no Google Drive proxy token is active yet)
export async function uploadFileToServerFallback(
  file: File,
  hierarchy?: { area?: string; city?: string; equipmentId?: string; submissionFolder?: string }
): Promise<string> {
  const base64Data: string = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve((reader.result as string) || '');
    reader.onerror = () => reject(new Error('Failed to read file for server upload'));
    reader.readAsDataURL(file);
  });

  if (!base64Data) {
    throw new Error('Empty file payload for upload');
  }

  const authHeaders = await getAuthHeadersForApi();
  const resp = await fetch('/api/files/upload', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders
    },
    body: JSON.stringify({
      fileName: file.name,
      mimeType: file.type || 'application/octet-stream',
      base64Data,
      area: hierarchy?.area || 'GENERAL',
      city: hierarchy?.city || 'Unassigned',
      equipmentId: hierarchy?.equipmentId || 'ASSET',
      submissionFolder: hierarchy?.submissionFolder || undefined
    })
  });

  const data = await resp.json();
  if (!resp.ok || !data?.success || !data?.url) {
    const errMsg = data?.error || `Server file upload failed (${resp.status})`;
    const err: any = new Error(errMsg);
    err.status = resp.status;
    throw err;
  }

  if (typeof window !== 'undefined' && data.url.startsWith('/')) {
    return `${window.location.origin}${data.url}`;
  }
  return data.url;
}

// Last-resort image compressor ensuring any fallback Data URL stays safely under Google Sheets' 50,000-char cell limit
async function compressImageToCompactDataUrl(file: File, maxChars = 42000): Promise<string> {
  try {
    const rawDataUrl: string = await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve((reader.result as string) || '');
      reader.onerror = () => resolve('');
      reader.readAsDataURL(file);
    });
    if (!rawDataUrl || rawDataUrl.length <= maxChars) return rawDataUrl;

    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = rawDataUrl;
    });

    const maxDim = 480;
    const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    for (const q of [0.65, 0.45, 0.3, 0.18]) {
      const compressed = canvas.toDataURL('image/jpeg', q);
      if (compressed.length <= maxChars) return compressed;
    }
    return '';
  } catch (e) {
    return '';
  }
}

// Guard against Google Sheets' strict 50,000 characters-per-cell limit
export function sanitizeCellForSheets(val: any): any {
  if (val === undefined || val === null) return '';
  if (typeof val === 'string' && val.length > 48000) {
    if (val.startsWith('data:image/')) {
      return '';
    }
    return val.slice(0, 48000);
  }
  return val;
}

export function sanitizeRowForSheets(row: any[]): any[] {
  return (row || []).map(sanitizeCellForSheets);
}

// Upload file to Google Drive via Option 1 Central Admin Drive Proxy (Area -> City -> Equipment ID -> [Submission Folder], strictly View-Only for Anyone)
// Only approved registered users are authorized by backend /api/drive/upload; new/unregistered/guest users are rejected with 403.
export async function uploadFileToDrive(
  accessToken: string | null | undefined,
  folderId: string,
  file: File,
  hierarchy?: { area?: string; city?: string; equipmentId?: string; submissionFolder?: string }
): Promise<string> {
  if (!file) {
    throw new Error('Missing file for upload');
  }

  const isImage = file.type?.startsWith('image/') || /\.(jpg|jpeg|png|gif|webp|bmp|svg|heic|heif|avif|tif|tiff)$/i.test(file.name);
  const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
  let cleanFolderId = folderId ? String(folderId).trim() : '';

  // Tier 1 (Option 1 Primary): Central Backend Drive Proxy using Admin Service Account or Delegated Admin Token
  try {
    const base64Data: string = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve((reader.result as string) || '');
      reader.onerror = () => reject(new Error('Failed to read file for Drive upload'));
      reader.readAsDataURL(file);
    });

    if (base64Data) {
      const authHeaders = await getAuthHeadersForApi();
      const proxyRes = await fetch('/api/drive/upload', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders
        },
        body: JSON.stringify({
          fileName: file.name,
          mimeType: file.type || (isPdf ? 'application/pdf' : 'application/octet-stream'),
          base64Data,
          area: hierarchy?.area || 'GENERAL',
          city: hierarchy?.city || 'Unassigned',
          equipmentId: hierarchy?.equipmentId || 'ASSET',
          submissionFolder: hierarchy?.submissionFolder || undefined,
          baseAreaFolderId: cleanFolderId || undefined
        })
      });

      const proxyData = await proxyRes.json().catch(() => ({}));

      // Strict 403 block: View-Only / Pending / Unregistered users must NEVER bypass via client fallbacks
      if (proxyRes.status === 403) {
        const forbiddenErr: any = new Error(
          proxyData?.error || 'View-Only Access: Only Admin-approved registered users can upload files.'
        );
        forbiddenErr.status = 403;
        throw forbiddenErr;
      }

      if (proxyRes.ok && proxyData?.success && proxyData?.url) {
        return proxyData.url;
      }

      console.warn(`Central Drive proxy returned ${proxyRes.status}:`, proxyData?.error || 'Unavailable');
    }
  } catch (proxyErr: any) {
    if (proxyErr?.status === 403) {
      throw proxyErr;
    }
    console.warn('Central Drive proxy attempt fell back:', proxyErr?.message || proxyErr);
  }

  // Tier 2 (Fallback when SA/Delegated Proxy token is not configured yet): Direct OAuth upload for Admin/Operator with valid Google token
  const token = getEffectiveGoogleToken(accessToken);
  if (!token) {
    try {
      return await uploadFileToServerFallback(file, hierarchy);
    } catch (serverErr: any) {
      if (serverErr?.status === 403) {
        throw serverErr;
      }
      console.warn('Server file upload fallback unavailable without Google token:', serverErr);
      if (isImage) {
        return compressImageToCompactDataUrl(file);
      }
      throw new Error(serverErr?.message || 'Missing active Google Drive proxy token and server upload fallback failed.');
    }
  }

  // Automatically resolve 3-level (or 4-level with submissionFolder) Drive folder hierarchy: Area -> City -> Equipment ID -> [Submission Folder]
  if (hierarchy && (hierarchy.area || hierarchy.city || hierarchy.equipmentId || hierarchy.submissionFolder)) {
    try {
      const resolvedHierarchy = await resolveAssetDriveFolderHierarchy(token, {
        area: hierarchy.area,
        city: hierarchy.city,
        equipmentId: hierarchy.equipmentId,
        submissionFolder: hierarchy.submissionFolder,
        baseAreaFolderId: cleanFolderId || undefined
      });
      if (resolvedHierarchy.submissionFolderId) {
        cleanFolderId = resolvedHierarchy.submissionFolderId;
      } else if (resolvedHierarchy.assetFolderId) {
        cleanFolderId = resolvedHierarchy.assetFolderId;
      }
    } catch (hierErr) {
      console.warn('Could not build Drive folder hierarchy (Area/City/Asset/Submission), continuing with base folder:', hierErr);
    }
  }

  const metadata: any = {
    name: `${Date.now()}_${file.name}`,
    mimeType: file.type || (isPdf ? 'application/pdf' : 'application/octet-stream')
  };

  if (cleanFolderId) {
    metadata.parents = [cleanFolderId];
  }

  const formData = new FormData();
  formData.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
  formData.append('file', file);

  let res = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`
    },
    body: formData
  });

  if (!res.ok && metadata.parents) {
    console.warn(`Drive upload to parent folder '${cleanFolderId}' failed with HTTP ${res.status}. Retrying upload to Google Drive root...`);
    delete metadata.parents;
    const retryFormData = new FormData();
    retryFormData.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
    retryFormData.append('file', file);

    res = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`
      },
      body: retryFormData
    });
  }

  if (!res.ok) {
    const errorBody = await res.text();
    console.error(`Google Drive upload failed (${res.status}):`, errorBody);

    try {
      const serverUrl = await uploadFileToServerFallback(file, hierarchy);
      if (serverUrl) return serverUrl;
    } catch (serverErr: any) {
      if (serverErr?.status === 403) throw serverErr;
      console.warn('Server file upload fallback also failed after Drive HTTP failure:', serverErr);
    }

    if (isImage) {
      return compressImageToCompactDataUrl(file);
    }

    throw new Error(`Failed to upload file to Google Drive (${res.status}): ${res.statusText || errorBody || 'Upload HTTP error'}`);
  }

  const data = await res.json();
  const fileId = data.id;

  // Enforce strict public View-Only (anyone: reader) permission on the uploaded file
  await makeFileReadableByAnyone(token, fileId);

  if (isPdf) {
    return `https://drive.google.com/file/d/${fileId}/view?usp=sharing`;
  }

  return `https://drive.google.com/thumbnail?id=${fileId}&sz=w1000`;
}

// Upload file to specific Google Drive Folder (Alias for backwards compatibility)
export async function uploadImageToDrive(
  accessToken: string | null | undefined,
  folderId: string,
  file: File,
  hierarchy?: { area?: string; city?: string; equipmentId?: string; submissionFolder?: string }
): Promise<string> {
  return uploadFileToDrive(accessToken, folderId, file, hierarchy);
}

export const STANDARD_GENERAL_HEADERS = [
  'Number', 'Timestamp', 'Name of user or admin', 'Voltage Level (kV)', 'City',
  'Equipment type', 'Product Manufacturer', 'Country of Origin', 'Location type',
  'Substation', 'Landmark Location', 'GPS', 'Year of registration', 'PEA Number (ID)',
  'Equipment Number ADS', 'Account Asset Number (AA)', 'Production Month', 'Installation Date',
  'WBS', 'Business Type', 'Cost Center', 'GISTAG', 'Class', 'Contract Number',
  'Feeder', 'Substation ID', 'Operate ID', 'Serial Number', 'Model', 'Work Order',
  'Size', 'Asset Value', 'Equipment ID', 'QR Document', 'Phase',
  'Registration Method', 'Material Code', 'Batch', 'PO Number', 'PO Item',
  'Maintenance Area', 'Warranty Update Indicator', 'Warranty Start Date', 'Warranty End Date'
];

export const STANDARD_ENGINEERING_HEADERS = [
  'Number', 'Timestamp', 'Name of user or admin', 'Equipment ID', 'Load current (Amps)',
  'Sheath Current(Amps)', 'Surface Temperature (Celsius)', 'External Discharge (pC)',
  'Online PD Result', 'Online PD amplitude (pC)', 'Insulation Resistance (GOhm)',
  'Tan Delta Result'
];

export const STANDARD_VISUAL_HEADERS = [
  'Number', 'Timestamp', 'Name of user or admin', 'Equipment ID', 'Visual Picture', 'Thermal image'
];

export const PD_DIAGNOSTIC_HEADERS = [
  'Number', 'Timestamp', 'Name of user or admin', 'Equipment ID', 'PEA Number (ID)',
  'Voltage Level (kV)', 'City', 'Equipment type', 'Location type', 'Substation',
  'Online PRPD Picture URL', 'Online PRPD Phase', 'Online PD Amplitude (mV / pC)',
  'Online PD Pulse Rate (pps)', 'Online PD Phase Range', 'Online PD Defect Classification', 'Online PD Severity',
  'Offline PDF Report URL', 'Offline PDF Report Name', 'Offline Test Voltage (kV)',
  'Offline Max Discharge Qmax (nC)', 'Offline TDR Defect Location (m)', 'Offline Inception Voltage (kV)',
  'Offline Defect Classification', 'Offline IEEE 400.2 Status', '3x3 Failure Risk Level', 'Diagnostic & Maintenance Summary',
  // Extended Offline Measurement Columns (Columns AB to AQ)
  'Offline Test Date',
  'Offline Cable Length (m)',
  'Offline Cable Topology JSON',
  'Offline Number of Defects',
  'TD Stage 1 Voltage (0.5 U0 kV)',
  'TD Stage 1 Mean (E-3)',
  'TD Stage 1 SDTD (E-3)',
  'TD Stage 2 Voltage (1.0 U0 kV)',
  'TD Stage 2 Mean (E-3)',
  'TD Stage 2 SDTD (E-3)',
  'TD Stage 3 Voltage (1.5 U0 kV)',
  'TD Stage 3 Mean (E-3)',
  'TD Stage 3 SDTD (E-3)',
  'TD Delta Tip-Up (E-3)',
  'TD IEEE 400.2-2024 Criteria',
  'Offline Individual Defects JSON',
  // Extended Online Measurement Columns (Columns AR to AS)
  'Online PRPD Channel',
  'Online PD Avg Amplitude (mV / pC)'
];

export function getSheetColumnLetter(colIdx: number): string {
  let temp = colIdx;
  let letter = '';
  while (temp >= 0) {
    letter = String.fromCharCode((temp % 26) + 65) + letter;
    temp = Math.floor(temp / 26) - 1;
  }
  return letter || 'A';
}

// Helper to format date into DD/MM/YYYY
export function formatToDDMMYYYY(val: any): string {
  if (val === null || val === undefined) return '';
  const str = String(val).trim();
  if (!str || str.toLowerCase() === 'n/a' || str === '-') return '';

  // Check if it is numeric Excel / Sheets date serial number (e.g. 30000 - 60000)
  if (/^\d{4,6}$/.test(str)) {
    const serial = parseFloat(str);
    if (serial > 30000 && serial < 60000) {
      const date = new Date(Math.round((serial - 25569) * 86400 * 1000));
      if (!isNaN(date.getTime())) {
        const day = String(date.getUTCDate()).padStart(2, '0');
        const month = String(date.getUTCMonth() + 1).padStart(2, '0');
        const year = date.getUTCFullYear();
        return `${day}/${month}/${year}`;
      }
    }
  }

  // DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY
  const dmyMatch = str.match(/^(\d{1,2})[/.–-](\d{1,2})[/.–-](\d{2,4})/);
  if (dmyMatch) {
    const p1 = parseInt(dmyMatch[1], 10);
    const p2 = parseInt(dmyMatch[2], 10);
    let y = dmyMatch[3];
    if (y.length === 2) {
      y = parseInt(y, 10) > 50 ? '19' + y : '20' + y;
    } else if (parseInt(y, 10) > 2400) {
      y = String(parseInt(y, 10) - 543);
    }
    const d = String(p1).padStart(2, '0');
    const m = String(p2).padStart(2, '0');
    return `${d}/${m}/${y}`;
  }

  // YYYY-MM-DD or YYYY/MM/DD
  const ymdMatch = str.match(/^(\d{4})[/.–-](\d{1,2})[/.–-](\d{1,2})/);
  if (ymdMatch) {
    let y = ymdMatch[1];
    const m = String(parseInt(ymdMatch[2], 10)).padStart(2, '0');
    const d = String(parseInt(ymdMatch[3], 10)).padStart(2, '0');
    if (parseInt(y, 10) > 2400) {
      y = String(parseInt(y, 10) - 543);
    }
    return `${d}/${m}/${y}`;
  }

  // Standard Date parse
  const parsed = new Date(str);
  if (!isNaN(parsed.getTime()) && parsed.getFullYear() > 1900 && parsed.getFullYear() < 2100) {
    const day = String(parsed.getDate()).padStart(2, '0');
    const month = String(parsed.getMonth() + 1).padStart(2, '0');
    const year = parsed.getFullYear();
    return `${day}/${month}/${year}`;
  }

  return str;
}

// Helper to normalize sheet headers
export function normalizeHeader(h: string): string {
  if (!h) return '';
  return String(h).toLowerCase().trim().replace(/[^a-z0-9]/g, '');
}

// Helper to align data object with current spreadsheet headers
export function alignRowWithHeaders(
  headers: string[],
  data: Record<string, any>,
  defaultValues: any[] = [],
  sheetType?: 'general' | 'engineering' | 'visual' | 'pd'
): any[] {
  const normHeaders = headers.map(normalizeHeader);
  const hasPdMarker = normHeaders.some(
    (n) =>
      n.startsWith('onlineprpd') ||
      n === 'onlinepdamplitudemvpc' ||
      n === 'onlinepdavgamplitudemvpc' ||
      n.startsWith('offlinepdf') ||
      n.startsWith('offlinetest') ||
      n.startsWith('tdstage') ||
      n.startsWith('tdieee') ||
      n === '3x3failurerisklevel' ||
      n === 'diagnosticmaintenancesummary'
  );
  const hasEngMarker = normHeaders.some(
    (n) =>
      n === 'loadcurrentamps' ||
      n === 'loadcurrent' ||
      n === 'sheathcurrentamps' ||
      n === 'insulationresistancegohm'
  );
  const hasVisMarker = normHeaders.some(
    (n) =>
      n === 'visualpicture' ||
      n === 'visualpictureurl' ||
      n === 'thermalimage' ||
      n === 'thermalimageurl'
  );
  const hasGenMarker = normHeaders.some(
    (n) =>
      n === 'wbs' ||
      n === 'costcenter' ||
      n === 'gistag' ||
      n === 'installationdate' ||
      n === 'yearofregistration' ||
      n === 'productmanufacturer' ||
      n === 'phase'
  );

  const isPdSheet = sheetType === 'pd' || (!sheetType && hasPdMarker);
  const isEngSheet = sheetType === 'engineering' || (!sheetType && !isPdSheet && hasEngMarker);
  const isVisSheet = sheetType === 'visual' || (!sheetType && !isPdSheet && !isEngSheet && hasVisMarker);
  const isGeneralSheet =
    sheetType === 'general' ||
    (!sheetType && !isPdSheet && !isEngSheet && !isVisSheet && (hasGenMarker || headers.length >= 30));

  const hasVal = (v: any) => v !== undefined && v !== null && v !== '';

  return headers.map((header, idx) => {
    const norm = normHeaders[idx] || normalizeHeader(header);

    // 1. Common Identity & Metadata Header Names (all tabs)
    if (norm === 'number' || norm === 'no' || idx === 0) return data.number ?? defaultValues[idx] ?? '';
    if (norm === 'timestamp' || norm === 'date' || norm === 'time' || idx === 1) {
      const rawTs = data.timestamp ?? defaultValues[idx] ?? '';
      return rawTs ? getBangkokTimestamp(rawTs) : getBangkokTimestamp();
    }
    if (norm === 'nameofuseroradmin' || norm === 'operatorname' || norm === 'operator' || idx === 2) {
      return data.operatorName ?? defaultValues[idx] ?? '';
    }

    // 2. Tab 4: PD & Diagnostic Data (Columns D to AS, indices 3 to 44)
    if (isPdSheet) {
      if (norm === 'equipmentid' || idx === 3) return data.equipmentId ?? defaultValues[idx] ?? '';
      if (norm === 'peanumberid' || norm === 'peanumber' || idx === 4) return data.peaNumber ?? defaultValues[idx] ?? '';
      if (norm === 'voltagelevelkv' || norm === 'voltagelevel' || norm === 'voltage' || idx === 5) return data.voltageLevel ?? defaultValues[idx] ?? '';
      if (norm === 'city' || norm === 'province' || idx === 6) return data.city ?? defaultValues[idx] ?? '';
      if (norm === 'equipmenttype' || idx === 7) return data.equipmentType ?? defaultValues[idx] ?? '';
      if (norm === 'locationtype' || idx === 8) return data.locationType ?? defaultValues[idx] ?? '';
      if (norm === 'substation' || norm === 'substationname' || idx === 9) return data.substation ?? data.substationName ?? defaultValues[idx] ?? '';

      if (norm === 'onlineprpdpictururl' || norm === 'onlineprpdpictureurl' || norm === 'onlineprpdimageurl' || idx === 10) {
        return sanitizeCellForSheets(data.onlinePrpdImageUrl ?? defaultValues[idx] ?? '');
      }
      if (norm === 'onlineprpdphase' || idx === 11) return data.onlinePrpdPhase ?? defaultValues[idx] ?? '';
      if (norm === 'onlinepdamplitudemvpc' || norm === 'onlinepdamplitude' || idx === 12) {
        if (hasVal(data.onlinePrpdAmplitude)) return data.onlinePrpdAmplitude;
        if (hasVal(data.onlinePrpdPeakCharge)) return data.onlinePrpdPeakCharge;
        return defaultValues[idx] ?? '';
      }
      if (norm === 'onlinepdpulseratepps' || norm === 'onlinepdrepetitionrate' || norm === 'onlinepdpulserate' || idx === 13) {
        if (hasVal(data.onlinePrpdRepetitionRate)) return data.onlinePrpdRepetitionRate;
        if (hasVal(data.onlinePrpdPulseRate)) return data.onlinePrpdPulseRate;
        return defaultValues[idx] ?? '';
      }
      if (norm === 'onlinepdphaserange' || idx === 14) return data.onlinePrpdPhaseRange ?? defaultValues[idx] ?? '';
      if (norm === 'onlinepddefectclassification' || norm === 'onlinepddefecttype' || idx === 15) return data.onlinePrpdDefectType ?? defaultValues[idx] ?? '';
      if (norm === 'onlinepdseverity' || idx === 16) return data.onlinePrpdSeverity ?? defaultValues[idx] ?? '';

      if (norm === 'offlinepdfreporturl' || norm === 'offlinetestresultpdfreporturl' || norm === 'offlinereporturl' || norm === 'offlinepdfurl' || idx === 17) {
        return sanitizeCellForSheets(data.offlinePdfReportUrl ?? data.offlinePdfUrl ?? defaultValues[idx] ?? '');
      }
      if (norm === 'offlinepdfreportname' || norm === 'offlinereportname' || norm === 'offlinepdfname' || idx === 18) {
        return data.offlinePdfReportName ?? data.offlinePdfName ?? defaultValues[idx] ?? '';
      }
      if (norm === 'offlinetestvoltagekv' || norm === 'offlinetestvoltage' || idx === 19) return data.offlineTestVoltage ?? defaultValues[idx] ?? '';
      if (norm === 'offlinemaxdischargeqmaxnc' || norm === 'offlinemaxdischarge' || norm === 'offlinemaxapparentcharge' || idx === 20) {
        if (hasVal(data.offlineMaxDischarge)) return data.offlineMaxDischarge;
        if (hasVal(data.offlineMaxApparentCharge)) return data.offlineMaxApparentCharge;
        return defaultValues[idx] ?? '';
      }
      if (norm === 'offlinetdrdefectlocationm' || norm === 'offlinedefectlocation' || idx === 21) return data.offlineDefectLocation ?? defaultValues[idx] ?? '';
      if (norm === 'offlineinceptionvoltagekv' || norm === 'offlineinceptionvoltage' || idx === 22) {
        return hasVal(data.offlineInceptionVoltage) ? data.offlineInceptionVoltage : (defaultValues[idx] ?? '');
      }
      if (norm === 'offlinedefectclassification' || norm === 'offlinedefecttype' || idx === 23) {
        return data.offlineDefectClassification ?? data.offlineDefectType ?? defaultValues[idx] ?? '';
      }
      if (norm === 'offlineieee4002status' || norm === 'offlineieeeverdict' || norm === 'offlineieeestatus' || idx === 24) {
        return data.offlineIeeeVerdict ?? data.offlineIeeeStatus ?? defaultValues[idx] ?? '';
      }
      if (norm === '3x3failurerisklevel' || norm === 'offlinerisklevel' || norm === 'risklevel' || norm === 'offlineriskmatrixlevel' || idx === 25) {
        return data.offlineRiskLevel ?? data.offlineRiskMatrixLevel ?? defaultValues[idx] ?? '';
      }
      if (norm === 'diagnosticmaintenancesummary' || norm === 'diagnosticsummary' || norm === 'summaryanalysis' || idx === 26) {
        return sanitizeCellForSheets(data.diagnosticSummary ?? data.summaryAnalysis ?? data.diagnosticNotes ?? defaultValues[idx] ?? '');
      }

      // Extended Offline Measurement Columns (AB to AQ, indices 27 to 42)
      if (norm === 'offlinetestdate' || idx === 27) return data.offlineTestDate ?? defaultValues[idx] ?? '';
      if (norm === 'offlinecablelengthm' || norm === 'offlinecablelength' || idx === 28) {
        return hasVal(data.offlineCableLengthM) ? data.offlineCableLengthM : (defaultValues[idx] ?? '');
      }
      if (norm === 'offlinecabletopologyjson' || norm === 'offlinetopologyjson' || idx === 29) {
        return sanitizeCellForSheets(data.offlineTopologyJson ?? (data.offlineTopology ? JSON.stringify(data.offlineTopology) : (defaultValues[idx] ?? '')));
      }
      if (norm === 'offlinenumberofdefects' || norm === 'offlinedefectcount' || idx === 30) {
        return hasVal(data.offlineNumberOfDefects) ? data.offlineNumberOfDefects : (defaultValues[idx] ?? '');
      }
      if (norm === 'tdstage1voltage05u0kv' || norm === 'tdstage1voltagekv' || idx === 31) {
        return hasVal(data.tdStage1VoltageKv) ? data.tdStage1VoltageKv : (defaultValues[idx] ?? '');
      }
      if (norm === 'tdstage1meane3' || norm === 'tdstage1mean' || idx === 32) {
        return hasVal(data.tdStage1Mean) ? data.tdStage1Mean : (defaultValues[idx] ?? '');
      }
      if (norm === 'tdstage1sdtde3' || norm === 'tdstage1sdtd' || idx === 33) {
        return hasVal(data.tdStage1Sdtd) ? data.tdStage1Sdtd : (defaultValues[idx] ?? '');
      }
      if (norm === 'tdstage2voltage10u0kv' || norm === 'tdstage2voltagekv' || idx === 34) {
        return hasVal(data.tdStage2VoltageKv) ? data.tdStage2VoltageKv : (defaultValues[idx] ?? '');
      }
      if (norm === 'tdstage2meane3' || norm === 'tdstage2mean' || idx === 35) {
        return hasVal(data.tdStage2Mean) ? data.tdStage2Mean : (defaultValues[idx] ?? '');
      }
      if (norm === 'tdstage2sdtde3' || norm === 'tdstage2sdtd' || idx === 36) {
        return hasVal(data.tdStage2Sdtd) ? data.tdStage2Sdtd : (defaultValues[idx] ?? '');
      }
      if (norm === 'tdstage3voltage15u0kv' || norm === 'tdstage3voltagekv' || idx === 37) {
        return hasVal(data.tdStage3VoltageKv) ? data.tdStage3VoltageKv : (defaultValues[idx] ?? '');
      }
      if (norm === 'tdstage3meane3' || norm === 'tdstage3mean' || idx === 38) {
        return hasVal(data.tdStage3Mean) ? data.tdStage3Mean : (defaultValues[idx] ?? '');
      }
      if (norm === 'tdstage3sdtde3' || norm === 'tdstage3sdtd' || idx === 39) {
        return hasVal(data.tdStage3Sdtd) ? data.tdStage3Sdtd : (defaultValues[idx] ?? '');
      }
      if (norm === 'tddeltatipupe3' || norm === 'tddeltatipup' || idx === 40) {
        return hasVal(data.tdDeltaTipUp) ? data.tdDeltaTipUp : (defaultValues[idx] ?? '');
      }
      if (norm === 'tdieee40022024criteria' || norm === 'tdieee4002criteria' || idx === 41) {
        return data.tdIeee4002Criteria ?? defaultValues[idx] ?? '';
      }
      if (norm === 'offlineindividualdefectsjson' || norm === 'offlinedefectsjson' || idx === 42) {
        return sanitizeCellForSheets(data.offlineIndividualDefectsJson ?? (data.offlineIndividualDefects ? JSON.stringify(data.offlineIndividualDefects) : (defaultValues[idx] ?? '')));
      }
      // Extended Online Measurement Columns (AR to AS, indices 43 to 44)
      if (norm === 'onlineprpdchannel' || norm === 'onlinepdchannel' || idx === 43) {
        return data.onlinePrpdChannel ?? defaultValues[idx] ?? '';
      }
      if (norm === 'onlinepdavgamplitudemvpc' || norm === 'onlinepdavgamplitude' || norm === 'onlineprpdavgamplitude' || idx === 44) {
        return hasVal(data.onlinePrpdAvgAmplitude) ? data.onlinePrpdAvgAmplitude : (defaultValues[idx] ?? '');
      }
    }

    // 3. Tab 1: Standard General Information (guarded by isGeneralSheet for positional fallbacks!)
    if (norm === 'voltagelevelkv' || norm === 'voltagelevel' || norm === 'voltage' || (isGeneralSheet && idx === 3)) return data.voltageLevel ?? defaultValues[idx] ?? '';
    if (norm === 'city' || norm === 'province' || (isGeneralSheet && idx === 4)) return data.city ?? defaultValues[idx] ?? '';
    if (norm === 'equipmenttype' || (isGeneralSheet && idx === 5)) return data.equipmentType ?? defaultValues[idx] ?? '';
    if (norm === 'productmanufacturer' || norm === 'manufacturer' || norm === 'brand' || (isGeneralSheet && idx === 6)) return data.manufacturer ?? defaultValues[idx] ?? '';
    if (norm === 'countryoforigin' || norm === 'country' || (isGeneralSheet && idx === 7)) return normalizeCountryToFullName(data.country ?? defaultValues[idx] ?? '');
    if (norm === 'locationtype' || (isGeneralSheet && idx === 8)) return data.locationType ?? defaultValues[idx] ?? '';
    if (norm === 'substation' || norm === 'substationname' || (isGeneralSheet && idx === 9)) return data.substationName ?? data.substation ?? defaultValues[idx] ?? '';
    if (norm === 'landmarklocation' || norm === 'landmark' || (isGeneralSheet && idx === 10)) return data.landmark ?? defaultValues[idx] ?? '';
    if (norm === 'gps' || norm === 'coordinates' || (isGeneralSheet && idx === 11)) {
      if (data.gps) {
        if (typeof data.gps === 'string') return data.gps;
        return `${data.gps.lat}, ${data.gps.lng}`;
      }
      return defaultValues[idx] ?? '';
    }
    if (norm === 'yearofregistration' || norm === 'registrationyear' || (isGeneralSheet && idx === 12)) return data.yearOfRegistration ?? defaultValues[idx] ?? '';
    if (norm === 'peanumberid' || norm === 'peanumber' || (isGeneralSheet && idx === 13)) return data.peaNumber ?? defaultValues[idx] ?? '';
    if (norm === 'equipmentnumberads' || norm === 'assetnumber' || (isGeneralSheet && idx === 14)) return data.assetNumber ?? defaultValues[idx] ?? '';
    if (norm === 'accountassetnumberaa' || norm === 'adsnumber' || norm === 'aanumber' || (isGeneralSheet && idx === 15)) return data.adsNumber ?? defaultValues[idx] ?? '';
    if (norm === 'productionmonth' || (isGeneralSheet && idx === 16)) return data.productionMonth ?? defaultValues[idx] ?? '';
    if (norm === 'installationdate' || (isGeneralSheet && idx === 17)) return (data.installationDate ? formatToDDMMYYYY(data.installationDate) : (defaultValues[idx] ?? ''));
    if (norm === 'wbs' || norm === 'wbscode' || (isGeneralSheet && idx === 18)) return data.wbs ?? defaultValues[idx] ?? '';
    if (norm === 'businesstype' || (isGeneralSheet && idx === 19)) return data.businessType ?? defaultValues[idx] ?? '';
    if (norm === 'costcenter' || (isGeneralSheet && idx === 20)) return data.costCenter ?? defaultValues[idx] ?? '';
    if (norm === 'gistag' || (isGeneralSheet && idx === 21)) return data.gistag ?? defaultValues[idx] ?? '';
    if (norm === 'class' || (isGeneralSheet && idx === 22)) {
      let val = data.class ?? defaultValues[idx] ?? '';
      if (val === 'Z_RU' || !val) {
        val = getDefaultClassForEquipmentType(data.equipmentType || '');
      }
      return val;
    }
    if (norm === 'contractnumber' || (isGeneralSheet && idx === 23)) return data.contractNumber ?? defaultValues[idx] ?? '';
    if (norm === 'feeder' || (isGeneralSheet && idx === 24)) return data.feeder ?? defaultValues[idx] ?? '';
    if (norm === 'substationid' || (isGeneralSheet && idx === 25)) return data.substationId ?? defaultValues[idx] ?? '';
    if (norm === 'operateid' || (isGeneralSheet && idx === 26)) return data.operateId ?? defaultValues[idx] ?? '';
    if (norm === 'serialnumber' || (isGeneralSheet && idx === 27)) return data.serialNumber ?? defaultValues[idx] ?? '';
    if (norm === 'model' || (isGeneralSheet && idx === 28)) return data.model ?? defaultValues[idx] ?? '';
    if (norm === 'workorder' || (isGeneralSheet && idx === 29)) return data.workOrder ?? defaultValues[idx] ?? '';
    if (norm === 'size' || (isGeneralSheet && idx === 30)) return data.size ?? defaultValues[idx] ?? '';
    if (norm === 'assetvalue' || norm === 'value' || (isGeneralSheet && idx === 31)) return data.assetValue ?? defaultValues[idx] ?? '';
    if (norm === 'equipmentid' || (isGeneralSheet && idx === 32) || ((isEngSheet || isVisSheet) && idx === 3)) return data.equipmentId ?? defaultValues[idx] ?? '';
    if (norm === 'qrdocument' || norm === 'qrdocumenturl' || norm === 'qrdocumentlink' || (isGeneralSheet && idx === 33)) return data.qrDocument ?? defaultValues[idx] ?? '';
    if (norm === 'phase' || (isGeneralSheet && idx === 34)) return data.phase ?? defaultValues[idx] ?? '';
    if (norm === 'registrationmethod' || norm === 'regmethod' || norm === 'registrationmode' || (isGeneralSheet && idx === 35)) {
      return normalizeRegistrationMethod(data.registrationMethod ?? defaultValues[idx] ?? REG_METHOD_ZPMC001);
    }
    if (norm === 'materialcode' || (isGeneralSheet && idx === 36)) return data.materialCode ?? defaultValues[idx] ?? '';
    if (norm === 'batch' || (isGeneralSheet && idx === 37)) return data.batch ?? defaultValues[idx] ?? '';
    if (norm === 'ponumber' || (isGeneralSheet && idx === 38)) return data.poNumber ?? defaultValues[idx] ?? '';
    if (norm === 'poitem' || (isGeneralSheet && idx === 39)) return data.poItem ?? defaultValues[idx] ?? '';
    if (norm === 'maintenancearea' || (isGeneralSheet && idx === 40)) return data.maintenanceArea ?? defaultValues[idx] ?? '';
    if (norm === 'warrantyupdateindicator' || norm === 'warrantyindicator' || (isGeneralSheet && idx === 41)) return data.warrantyUpdateIndicator ?? defaultValues[idx] ?? '';
    if (norm === 'warrantystartdate' || norm === 'warrantystart' || (isGeneralSheet && idx === 42)) return data.warrantyStartDate ?? defaultValues[idx] ?? '';
    if (norm === 'warrantyenddate' || norm === 'warrantyend' || (isGeneralSheet && idx === 43)) return data.warrantyEndDate ?? defaultValues[idx] ?? '';

    // 4. Tab 2: Standard Engineering Information
    if (norm === 'loadcurrentamps' || norm === 'loadcurrent' || (isEngSheet && idx === 4)) return data.loadCurrent ?? defaultValues[idx] ?? '';
    if (norm === 'sheathcurrentamps' || norm === 'sheathcurrent' || (isEngSheet && idx === 5)) return data.sheathCurrent ?? defaultValues[idx] ?? '';
    if (norm === 'surfacetemperaturecelsius' || norm === 'surfacetemperature' || (isEngSheet && idx === 6)) return data.surfaceTemperature ?? defaultValues[idx] ?? '';
    if (norm === 'externaldischargepc' || norm === 'externaldischarge' || (isEngSheet && idx === 7)) return data.externalDischarge ?? defaultValues[idx] ?? '';
    if (norm === 'onlinepdresult' || norm === 'pdresult' || (isEngSheet && idx === 8)) return data.pdResult ?? defaultValues[idx] ?? '';
    if (norm === 'onlinepdamplitudepc' || norm === 'onlinepdamplitude' || (isEngSheet && idx === 9)) return data.onlinePdAmplitude ?? defaultValues[idx] ?? '';
    if (norm === 'insulationresistancegohm' || norm === 'insulationresistance' || (isEngSheet && idx === 10)) return data.insulationResistance ?? defaultValues[idx] ?? '';
    if (norm === 'tandeltaresult' || norm === 'tandelta' || (isEngSheet && idx === 11)) return data.tanDelta ?? defaultValues[idx] ?? '';
    if (norm === 'tandeltaamplitude') return '';

    // 5. Tab 3: Visual & Thermal Images
    if (norm === 'visualpicture' || norm === 'visualpictureurl' || (isVisSheet && idx === 4)) return sanitizeCellForSheets(data.visualPictureUrl ?? defaultValues[idx] ?? '');
    if (norm === 'thermalimage' || norm === 'thermalimageurl' || (isVisSheet && idx === 5)) return sanitizeCellForSheets(data.thermalImageUrl ?? defaultValues[idx] ?? '');

    // Custom properties / newly added columns
    if (data.customFields && data.customFields[header]) return sanitizeCellForSheets(data.customFields[header]);
    if (data.customFields && data.customFields[norm]) return sanitizeCellForSheets(data.customFields[norm]);
    if (data[header] !== undefined) return sanitizeCellForSheets(data[header]);
    if (data[norm] !== undefined) return sanitizeCellForSheets(data[norm]);

    return defaultValues[idx] ?? '';
  });
}

export async function fetchWithRetry(url: string, options: RequestInit, retries = 4, initialDelayMs = 1500): Promise<Response> {
  let delay = initialDelayMs;
  for (let i = 0; i < retries; i++) {
    const res = await fetch(url, options);
    if (res.status === 429) {
      console.warn(`Google API rate limit (429) encountered. Retrying after ${delay}ms... (Attempt ${i + 1}/${retries})`);
      await new Promise(resolve => setTimeout(resolve, delay));
      delay *= 2.5;
      continue;
    }
    return res;
  }
  return fetch(url, options);
}

// RFC-4180 Compliant CSV parser that handles quotes and embedded commas correctly
export function parseCSVRows(csvText: string): string[][] {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = '';
  let insideQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const char = csvText[i];
    const nextChar = csvText[i + 1];

    if (char === '"') {
      if (insideQuotes && nextChar === '"') {
        currentCell += '"';
        i++;
      } else {
        insideQuotes = !insideQuotes;
      }
    } else if (char === ',' && !insideQuotes) {
      currentRow.push(currentCell.trim());
      currentCell = '';
    } else if ((char === '\r' || char === '\n') && !insideQuotes) {
      if (char === '\r' && nextChar === '\n') {
        i++;
      }
      currentRow.push(currentCell.trim());
      if (currentRow.some(c => c !== '')) {
        rows.push(currentRow);
      }
      currentRow = [];
      currentCell = '';
    } else {
      currentCell += char;
    }
  }

  if (currentCell.length > 0 || currentRow.length > 0) {
    currentRow.push(currentCell.trim());
    if (currentRow.some(c => c !== '')) {
      rows.push(currentRow);
    }
  }

  return rows;
}

// Fetch single sheet tab as CSV directly from Google Sheets (Client-side)
export async function fetchSheetCsvTabClient(spreadsheetId: string, tabNames: string[]): Promise<string[][]> {
  for (const tab of tabNames) {
    try {
      const url = `https://docs.google.com/spreadsheets/d/${spreadsheetId}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(tab)}`;
      const resp = await fetch(url);
      if (resp.ok) {
        const text = await resp.text();
        if (text && !text.includes('<!DOCTYPE html>') && text.length > 5) {
          const parsed = parseCSVRows(text);
          if (parsed.length > 0) return parsed;
        }
      }
    } catch (e) {
      // try next candidate
    }
  }
  return [];
}

// Fetch all sheets from the spreadsheet, join columns and output parsed CableAsset array
export async function fetchSheetsData(accessToken: string | null, spreadsheetId: string, runMaintenance = false): Promise<CableAsset[]> {
  // Determine if this spreadsheet is targeted to a specific PEA area via its title and inspect its sheet tabs
  let allowedArea: string | null = null;
  let sheetsMeta: any[] = [];
  let valueRanges: any[] = [];
  let genRows: any[][] = [];
  let engRows: any[][] = [];
  let visRows: any[][] = [];
  let pdRows: any[][] = [];

  if (accessToken) {
    try {
      const metaRes = await fetchWithRetry(`https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}?fields=properties.title,sheets.properties`, {
        headers: { Authorization: `Bearer ${accessToken}` }
      });
      if (metaRes.ok) {
        const meta = await metaRes.json();
        sheetsMeta = meta.sheets || [];
        const title = meta.properties?.title || '';
        const match = title.match(/PEA\s+Cable\s+Asset\s+Database\s*-\s*([A-Za-z0-9]+)/i) || 
                      title.match(/PEA\s+Cable\s+Asset\s+Database\s+([A-Za-z0-9]+)/i);
        if (match) {
          allowedArea = match[1].trim().toUpperCase();
        }
      } else {
        clearExpiredGoogleTokenIf401(metaRes.status, accessToken);
      }
    } catch (err) {
      console.warn("Failed to fetch spreadsheet title metadata:", err);
    }

    // Find actual tab names present in this spreadsheet to prevent HTTP 400 'Unable to parse range' on missing tabs
    const genSheet = sheetsMeta.find((s: any) => /general/i.test(s.properties?.title || '')) || sheetsMeta[0];
    const engSheet = sheetsMeta.find((s: any) => /engineering/i.test(s.properties?.title || '')) || (sheetsMeta.length > 1 ? sheetsMeta[1] : null);
    const visSheet = sheetsMeta.find((s: any) => /(visual|thermal|image)/i.test(s.properties?.title || '')) || (sheetsMeta.length > 2 ? sheetsMeta[2] : null);
    const pdSheet = sheetsMeta.find((s: any) => /(pd|diagnostic)/i.test(s.properties?.title || ''));

    const rangesToFetch: string[] = [];
    const rangeIndexMap: { gen?: number; eng?: number; vis?: number; pd?: number } = {};

    if (genSheet?.properties?.title) {
      rangeIndexMap.gen = rangesToFetch.length;
      rangesToFetch.push(`'${genSheet.properties.title}'!A1:AZ`);
    } else {
      rangeIndexMap.gen = rangesToFetch.length;
      rangesToFetch.push("'General Information'!A1:AZ");
    }

    if (engSheet?.properties?.title) {
      rangeIndexMap.eng = rangesToFetch.length;
      rangesToFetch.push(`'${engSheet.properties.title}'!A1:AZ`);
    }

    if (visSheet?.properties?.title) {
      rangeIndexMap.vis = rangesToFetch.length;
      rangesToFetch.push(`'${visSheet.properties.title}'!A1:AZ`);
    }

    if (pdSheet?.properties?.title) {
      rangeIndexMap.pd = rangesToFetch.length;
      rangesToFetch.push(`'${pdSheet.properties.title}'!A1:AZ`);
    }

    try {
      const res = await fetchWithRetry(`https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchGet?${rangesToFetch.map(r => `ranges=${encodeURIComponent(r)}`).join('&')}`, {
        headers: { Authorization: `Bearer ${accessToken}` }
      });

      if (res.ok) {
        const data = await res.json();
        valueRanges = data.valueRanges || [];
        genRows = rangeIndexMap.gen !== undefined ? (valueRanges[rangeIndexMap.gen]?.values || []) : [];
        engRows = rangeIndexMap.eng !== undefined ? (valueRanges[rangeIndexMap.eng]?.values || []) : [];
        visRows = rangeIndexMap.vis !== undefined ? (valueRanges[rangeIndexMap.vis]?.values || []) : [];
        pdRows = rangeIndexMap.pd !== undefined ? (valueRanges[rangeIndexMap.pd]?.values || []) : [];
      } else {
        clearExpiredGoogleTokenIf401(res.status, accessToken);
      }
    } catch (apiErr) {
      console.warn("Google Sheets API batchGet error, falling back to proxy:", apiErr);
    }
  }

  // Fallback to backend Sheets proxy when accessToken is null or direct API failed
  if (genRows.length === 0) {
    try {
      const proxyRes = await fetch(`/api/sheets/data?spreadsheetId=${encodeURIComponent(spreadsheetId)}&_t=${Date.now()}`);
      if (proxyRes.ok) {
        const proxyData = await proxyRes.json();
        if (proxyData.valueRanges && Array.isArray(proxyData.valueRanges)) {
          genRows = proxyData.valueRanges[0]?.values || [];
          engRows = proxyData.valueRanges[1]?.values || [];
          visRows = proxyData.valueRanges[2]?.values || [];
          pdRows = proxyData.valueRanges[3]?.values || [];
        }
      }
    } catch (proxyErr) {
      console.warn("Proxy sheet fetch failed:", proxyErr);
    }
  }

  // Fallback to direct client-side GViz CSV fetch across all 4 tabs if backend proxy was unavailable (e.g. on Vercel)
  if (genRows.length === 0) {
    try {
      const [csvGen, csvEng, csvVis, csvPd] = await Promise.all([
        fetchSheetCsvTabClient(spreadsheetId, ['General Information', 'General', 'Sheet1']),
        fetchSheetCsvTabClient(spreadsheetId, ['Engineering Information', 'Engineering', 'Sheet2']),
        fetchSheetCsvTabClient(spreadsheetId, ['Visual & Thermal Images', 'Visual & Thermal', 'Visual Images', 'Sheet3']),
        fetchSheetCsvTabClient(spreadsheetId, ['PD & Diagnostic Data', 'PD & Diagnostic', 'PD Data', 'Sheet4'])
      ]);
      genRows = csvGen;
      engRows = csvEng;
      visRows = csvVis;
      pdRows = csvPd;
    } catch (gvizErr) {
      console.warn("Direct GViz CSV fetch failed:", gvizErr);
    }
  }

  if (genRows.length === 0) {
    return [];
  }

  // Trigger background maintenance only if explicitly requested and token is present
  if (runMaintenance && accessToken) {
    convertExistingSheetTimestampsToUTC7(accessToken, spreadsheetId).catch(() => {});
    migrateExistingSheetEquipmentIds(accessToken, spreadsheetId).catch(() => {});
  }

  const genHeaders = genRows[0] || [];
  const engHeaders = engRows[0] || [];
  const visHeaders = visRows[0] || [];
  const pdHeaders = pdRows[0] || [];

  const genDataRows = genRows.slice(1);
  const engDataRows = engRows.slice(1);
  const visDataRows = visRows.slice(1);
  const pdDataRows = pdRows.slice(1);

  const cleanStr = (val: any) => (val === undefined || val === null) ? '' : String(val).trim();

  const fixDriveUrl = (url: string) => {
    if (!url) return url;
    if (url.includes('drive.google.com/uc?export=view&id=')) {
      return url.replace('uc?export=view&id=', 'thumbnail?id=') + '&sz=w1000';
    }
    return url;
  };

  // Filter to valid non-blank rows
  const isValidRow = (r: any[]) => r && r.length > 0 && r.some((cell: any) => cell !== undefined && cell !== null && String(cell).trim() !== '');
  const validGenDataRows = genDataRows.filter(isValidRow);

  // Parse Page 1: General Information (Dynamic & Header-driven)
  const generals: GeneralInformation[] = validGenDataRows.map((row: any[], index: number) => {
    const getVal = (headerName: string) => {
      const target = normalizeHeader(headerName);
      const idx = genHeaders.findIndex((h: string) => {
        const n = normalizeHeader(h);
        return n === target || n.startsWith(target) || n.includes(target);
      });
      return idx !== -1 && idx < row.length ? cleanStr(row[idx]) : '';
    };

    const city = getVal('city') || getVal('province');
    const defaultArea = getAreaFromCity(city) || 'C1';

    // Column L (12th column, index 11) is GPS (Latitude, Longitude) in the standard Google Sheet template
    let gpsString = '';
    if (row.length > 11 && row[11] && cleanStr(row[11])) {
      const rawColL = cleanStr(row[11]);
      if (/[\d.]+[,\s]+[\d.]+/.test(rawColL)) {
        gpsString = rawColL;
      }
    }
    if (!gpsString) {
      const gpsHeaderIdx = genHeaders.findIndex((h: string) => {
        const n = normalizeHeader(h);
        return n === 'gps' || n === 'coordinates' || n.includes('gps') || n.includes('coordinate') || n.includes('latlng');
      });
      if (gpsHeaderIdx !== -1 && gpsHeaderIdx < row.length) {
        gpsString = cleanStr(row[gpsHeaderIdx]);
      }
    }
    if (!gpsString) {
      gpsString = getVal('gps') || getVal('coordinates') || '';
    }

    let lat = 0;
    let lng = 0;
    if (gpsString) {
      const parts = gpsString.split(/[,\s]+/).map((c: string) => parseFloat(c.trim())).filter((n: number) => !isNaN(n));
      if (parts.length >= 2 && (parts[0] !== 0 || parts[1] !== 0)) {
        lat = parts[0];
        lng = parts[1];
      }
    }

    if (lat === 0 && lng === 0) {
      const center = getCityGpsCenter(city, defaultArea);
      lat = center.lat;
      lng = center.lng;
    }

    const number = parseInt(getVal('number') || getVal('no')) || parseInt(row[0], 10) || (index + 1);
    const rawTs = getVal('timestamp') || getVal('date') || getVal('time') || cleanStr(row[1]);
    const timestamp = rawTs ? getBangkokTimestamp(rawTs) : getBangkokTimestamp();
    const operatorName = getVal('nameofuseroradmin') || getVal('operatorname') || getVal('operator') || cleanStr(row[2]);
    const voltageLevel = getVal('voltagelevelkv') || getVal('voltagelevel') || getVal('voltage') || cleanStr(row[3]);
    const equipmentType = (getVal('equipmenttype') || cleanStr(row[5])) as EquipmentType;
    const manufacturer = getVal('productmanufacturer') || getVal('manufacturer') || getVal('brand') || cleanStr(row[6]);
    const country = normalizeCountryToFullName(getVal('countryoforigin') || getVal('country') || cleanStr(row[7]));
    const locationType = (getVal('locationtype') || cleanStr(row[8])) as LocationType;
    const substationName = getVal('substation') || getVal('substationname') || cleanStr(row[9]);
    const landmark = getVal('landmarklocation') || getVal('landmark') || cleanStr(row[10]);
    const yearOfRegistration = parseInt(getVal('yearofregistration') || getVal('registrationyear')) || parseInt(row[12], 10) || new Date().getFullYear();
    const peaNumber = getVal('peanumberid') || getVal('peanumber') || cleanStr(row[13]);
    const assetNumber = getVal('equipmentnumberads') || getVal('assetnumber') || cleanStr(row[14]);
    const adsNumber = getVal('accountassetnumberaa') || getVal('adsnumber') || getVal('aanumber') || cleanStr(row[15]);
    const productionMonth = getVal('productionmonth') || cleanStr(row[16]);
    const installationDate = formatToDDMMYYYY(getVal('installationdate') || cleanStr(row[17]));
    const wbs = getVal('wbs') || getVal('wbscode') || cleanStr(row[18]);
    const businessType = getVal('businesstype') || cleanStr(row[19]);
    const costCenter = getVal('costcenter') || cleanStr(row[20]);
    const gistag = getVal('gistag') || cleanStr(row[21]);
    const rawClass = getVal('class') || cleanStr(row[22]);
    const contractNumber = getVal('contractnumber') || cleanStr(row[23]);
    const feeder = getVal('feeder') || cleanStr(row[24]);
    const substationId = getVal('substationid') || cleanStr(row[25]);
    const operateId = getVal('operateid') || cleanStr(row[26]);
    const serialNumber = getVal('serialnumber') || cleanStr(row[27]);
    const model = getVal('model') || cleanStr(row[28]);
    const workOrder = getVal('workorder') || cleanStr(row[29]);
    const size = getVal('size') || getVal('crosssection') || cleanStr(row[30]);
    const assetValue = getVal('assetvalue') || getVal('value') || cleanStr(row[31]);
    let equipmentId = getVal('equipmentid') || cleanStr(row[32]);
    const qrDocument = getVal('qrdocument') || getVal('qrdocumenturl') || getVal('qrdocumentlink') || cleanStr(row[33]);
    const phase = getVal('phase') || cleanStr(row[34]);
    const registrationMethod = normalizeRegistrationMethod(
      getVal('registrationmethod') || getVal('regmethod') || getVal('registrationmode') || cleanStr(row[35])
    );
    const materialCode = getVal('materialcode') || cleanStr(row[36]);
    const batch = getVal('batch') || cleanStr(row[37]);
    const poNumber = getVal('ponumber') || cleanStr(row[38]);
    const poItem = getVal('poitem') || cleanStr(row[39]);
    const maintenanceArea = getVal('maintenancearea') || cleanStr(row[40]);
    const warrantyUpdateIndicator = getVal('warrantyupdateindicator') || getVal('warrantyindicator') || cleanStr(row[41]);
    const warrantyStartDate = getVal('warrantystartdate') || getVal('warrantystart') || cleanStr(row[42]);
    const warrantyEndDate = getVal('warrantyenddate') || getVal('warrantyend') || cleanStr(row[43]);

    // Fallbacks if equipmentid didn't match directly
    if (!equipmentId) {
      if (row.length > 32) {
        equipmentId = cleanStr(row[32]);
      } else if (row.length > 31) {
        const col31 = cleanStr(row[31]);
        if (col31.includes('-') && (col31.includes('kV') || col31.split('-').length >= 3)) {
          equipmentId = col31;
        } else {
          equipmentId = cleanStr(row[32]) || col31;
        }
      } else {
        const col15 = cleanStr(row[15]);
        const col16 = cleanStr(row[16]);
        const col15IsEqId = col15.includes('-') && (col15.includes('kV') || col15.split('-').length >= 3);
        const col16IsEqId = col16.includes('-') && (col16.includes('kV') || col16.split('-').length >= 3);
        if (col16IsEqId) {
          equipmentId = col16;
        } else if (col15IsEqId) {
          equipmentId = col15;
        } else {
          equipmentId = col16 || col15 || '';
        }
      }
    }

    const parsedEq = equipmentId ? parseEquipmentIdDetails(equipmentId) : {};

    let resolvedCity = city;
    if (resolvedCity && CITY_ABBREVIATION_TO_NAME[resolvedCity.toUpperCase()]) {
      resolvedCity = CITY_ABBREVIATION_TO_NAME[resolvedCity.toUpperCase()];
    } else if (!resolvedCity && parsedEq.city) {
      resolvedCity = parsedEq.city;
    }

    const resolvedArea = allowedArea || parsedEq.area || getAreaFromCity(resolvedCity) || (equipmentId ? equipmentId.split('-')[0].toUpperCase() : null) || defaultArea;
    const resolvedVoltage = (voltageLevel ? String(voltageLevel).replace(/[^0-9.]/g, '') : '') || parsedEq.voltageLevel || (resolvedArea === 'S2' || resolvedArea === 'S3' ? '33' : '115');
    const resolvedLocType = (locationType || parsedEq.locationType || 'Substation') as LocationType;
    const resolvedEqType = (equipmentType || parsedEq.equipmentType || 'Underground Cable') as EquipmentType;
    const resolvedYear = yearOfRegistration || parsedEq.year || new Date().getFullYear();

    let cls = rawClass;
    if (cls === 'Z_RU' || !cls) {
      cls = getDefaultClassForEquipmentType(resolvedEqType);
    }

    // Now gather all other columns that do NOT match standard headers into customFields
    const standardKeys = [
      'number', 'no', 'timestamp', 'date', 'time', 'nameofuseroradmin', 'operatorname', 'operator',
      'voltagelevelkv', 'voltagelevel', 'voltage', 'city', 'province', 'equipmenttype',
      'productmanufacturer', 'manufacturer', 'brand', 'countryoforigin', 'country', 'locationtype',
      'substation', 'substationname', 'landmarklocation', 'landmark', 'gps', 'coordinates',
      'yearofregistration', 'registrationyear', 'peanumberid', 'peanumber', 'equipmentnumberads',
      'assetnumber', 'accountassetnumberaa', 'adsnumber', 'aanumber', 'productionmonth',
      'installationdate', 'wbs', 'wbscode', 'businesstype', 'costcenter', 'gistag', 'class',
      'contractnumber', 'feeder', 'substationid', 'operateid', 'serialnumber', 'model',
      'workorder', 'size', 'assetvalue', 'value', 'equipmentid', 'qrdocument', 'qrdocumenturl', 'qrdocumentlink', 'phase',
      'registrationmethod', 'regmethod', 'registrationmode', 'materialcode', 'batch', 'ponumber', 'poitem',
      'maintenancearea', 'warrantyupdateindicator', 'warrantyindicator', 'warrantystartdate', 'warrantystart',
      'warrantyenddate', 'warrantyend'
    ];

    const customFields: Record<string, string> = {};
    genHeaders.forEach((header: string, colIdx: number) => {
      const norm = normalizeHeader(header);
      if (norm && !standardKeys.includes(norm) && colIdx < row.length) {
        customFields[header] = cleanStr(row[colIdx]);
      }
    });

    return {
      number,
      timestamp,
      operatorName,
      voltageLevel: resolvedVoltage,
      city: resolvedCity,
      area: resolvedArea,
      equipmentType: resolvedEqType,
      manufacturer,
      country,
      locationType: resolvedLocType,
      substationName,
      landmark,
      gps: { lat, lng },
      yearOfRegistration: resolvedYear,
      peaNumber,
      assetNumber,
      adsNumber,
      productionMonth,
      installationDate,
      wbs,
      businessType,
      costCenter,
      gistag,
      class: cls,
      contractNumber,
      feeder,
      substationId,
      operateId,
      serialNumber,
      model,
      workOrder,
      size,
      assetValue,
      equipmentId,
      qrDocument,
      phase,
      registrationMethod,
      materialCode,
      batch,
      poNumber,
      poItem,
      maintenanceArea,
      warrantyUpdateIndicator,
      warrantyStartDate,
      warrantyEndDate,
      customFields
    };
  });

  // Parse Page 2: Engineering Information (Dynamic & Header-driven, keeping both latest map and timestamp history)
  const engineerings: Record<string, EngineeringInformation> = {};
  const engineeringsHistory: Record<string, EngineeringInformation[]> = {};
  engDataRows.forEach((row: any[], index: number) => {
    const getVal = (headerName: string) => {
      const idx = engHeaders.findIndex((h: string) => normalizeHeader(h) === normalizeHeader(headerName));
      return idx !== -1 && idx < row.length ? cleanStr(row[idx]) : '';
    };

    let eqId = getVal('equipmentid');
    if (!eqId) {
      eqId = cleanStr(row[3]);
    }
    if (!eqId) return;

    const loadCurrent = parseFloat(getVal('loadcurrentamps') || getVal('loadcurrent') || cleanStr(row[4])) || 0;
    const sheathCurrent = parseFloat(getVal('sheathcurrentamps') || getVal('sheathcurrent') || cleanStr(row[5])) || 0;
    const surfaceTemperature = parseFloat(getVal('surfacetemperaturecelsius') || getVal('surfacetemperature') || cleanStr(row[6])) || 0;
    const externalDischarge = parseFloat(getVal('externaldischargepc') || getVal('externaldischarge') || cleanStr(row[7])) || 0;
    const pdResult = (getVal('onlinepdresult') || getVal('pdresult') || cleanStr(row[8]) || 'None') as PDResultType;
    const onlinePdAmplitude = parseFloat(getVal('onlinepdamplitudepc') || getVal('onlinepdamplitude') || cleanStr(row[9])) || 0;
    const insulationResistance = parseFloat(getVal('insulationresistancegohm') || getVal('insulationresistance') || cleanStr(row[10]) || cleanStr(row[9])) || 0;
    const tanDelta = (getVal('tandeltaresult') || getVal('tandelta') || cleanStr(row[11]) || cleanStr(row[10]) || 'No record') as TanDeltaResult;
    const tanDeltaAmplitudeHeader = getVal('tandeltaamplitude');
    const tanDeltaAmplitude = tanDeltaAmplitudeHeader ? (parseFloat(tanDeltaAmplitudeHeader) || 0) : 0;

    const standardEngKeys = [
      'number', 'no', 'timestamp', 'nameofuseroradmin', 'operatorname', 'operator', 'equipmentid',
      'loadcurrentamps', 'loadcurrent', 'sheathcurrentamps', 'sheathcurrent', 'surfacetemperaturecelsius',
      'surfacetemperature', 'externaldischargepc', 'externaldischarge', 'onlinepdresult', 'pdresult',
      'onlinepdamplitudepc', 'onlinepdamplitude', 'insulationresistancegohm', 'insulationresistance',
      'tandeltaresult', 'tandelta', 'tandeltaamplitude'
    ];

    const customFields: Record<string, string> = {};
    engHeaders.forEach((header: string, colIdx: number) => {
      const norm = normalizeHeader(header);
      if (norm && !standardEngKeys.includes(norm) && colIdx < row.length) {
        customFields[header] = cleanStr(row[colIdx]);
      }
    });

    const engRawTs = getVal('timestamp') || cleanStr(row[1]);
    const engRecord: EngineeringInformation = {
      number: parseInt(getVal('number') || getVal('no')) || (index + 1),
      timestamp: engRawTs ? getBangkokTimestamp(engRawTs) : getBangkokTimestamp(),
      operatorName: getVal('nameofuseroradmin') || getVal('operatorname') || getVal('operator') || cleanStr(row[2]),
      equipmentId: eqId,
      loadCurrent,
      sheathCurrent,
      surfaceTemperature,
      externalDischarge,
      pdResult,
      onlinePdAmplitude,
      insulationResistance,
      tanDelta,
      tanDeltaAmplitude,
      customFields
    };
    const engKey = eqId.trim().toLowerCase();
    engineerings[eqId] = engRecord;
    engineerings[engKey] = engRecord;
    if (!engineeringsHistory[engKey]) engineeringsHistory[engKey] = [];
    engineeringsHistory[engKey].push(engRecord);
  });

  // Parse Page 3: Visual & Thermal Images (Dynamic & Header-driven)
  const visuals: Record<string, VisualInformation> = {};
  const visualsHistory: Record<string, VisualInformation[]> = {};
  visDataRows.forEach((row: any[], index: number) => {
    const getVal = (headerName: string) => {
      const idx = visHeaders.findIndex((h: string) => normalizeHeader(h) === normalizeHeader(headerName));
      return idx !== -1 && idx < row.length ? cleanStr(row[idx]) : '';
    };

    let eqId = getVal('equipmentid');
    if (!eqId) {
      eqId = cleanStr(row[3]);
    }
    if (!eqId) return;

    const visRawTs = getVal('timestamp') || cleanStr(row[1]);
    const visRecord: VisualInformation = {
      number: parseInt(getVal('number') || getVal('no')) || (index + 1),
      timestamp: visRawTs ? getBangkokTimestamp(visRawTs) : getBangkokTimestamp(),
      operatorName: getVal('nameofuseroradmin') || getVal('operatorname') || getVal('operator') || cleanStr(row[2]),
      equipmentId: eqId,
      visualPictureUrl: fixDriveUrl(getVal('visualpictureurl') || getVal('visualpicture') || cleanStr(row[4])),
      thermalImageUrl: fixDriveUrl(getVal('thermalimageurl') || getVal('thermalimage') || cleanStr(row[5]))
    };
    const visKey = eqId.trim().toLowerCase();
    visuals[eqId] = visRecord;
    visuals[visKey] = visRecord;
    if (!visualsHistory[visKey]) visualsHistory[visKey] = [];
    visualsHistory[visKey].push(visRecord);
  });

  // Parse Page 4: PD & Diagnostic Data (Dynamic & Header-driven, keeping both latest map and full history)
  const pdDiagnostics: Record<string, PDDiagnosticInformation> = {};
  const pdDiagnosticsHistory: Record<string, PDDiagnosticInformation[]> = {};
  pdDataRows.forEach((row: any[], index: number) => {
    const getVal = (headerName: string) => {
      const idx = pdHeaders.findIndex((h: string) => normalizeHeader(h) === normalizeHeader(headerName));
      return idx !== -1 && idx < row.length ? cleanStr(row[idx]) : '';
    };

    let eqId = getVal('equipmentid');
    if (!eqId) {
      eqId = cleanStr(row[3]);
    }
    if (!eqId) return;

    const pdRawTs = getVal('timestamp') || cleanStr(row[1]);
    const onlinePrpdAmplitudeVal = parseFloat(getVal('onlinepdamplitudemvpc') || getVal('onlinepdamplitude') || cleanStr(row[12]));
    const onlinePrpdAvgAmplitudeVal = parseFloat(getVal('onlinepdavgamplitudemvpc') || getVal('onlinepdavgamplitude') || getVal('onlineprpdavgamplitude') || cleanStr(row[44]));
    const onlinePrpdRepetitionRateVal = parseFloat(getVal('onlinepdpulseratepps') || getVal('onlinepdrepetitionrate') || getVal('onlinepdpulserate') || cleanStr(row[13]));
    const offlineMaxDischargeVal = parseFloat(getVal('offlinemaxdischargeqmaxnc') || getVal('offlinemaxdischarge') || cleanStr(row[20]));
    const offlineInceptionVoltageVal = parseFloat(getVal('offlineinceptionvoltagekv') || getVal('offlineinceptionvoltage') || cleanStr(row[22]));

    // Parse Extended Offline Measurement Columns (AB to AQ, indices 27 to 42)
    const offlineTestDateVal = getVal('offlinetestdate') || cleanStr(row[27]);
    const offlineCableLengthVal = parseFloat(getVal('offlinecablelengthm') || getVal('offlinecablelength') || cleanStr(row[28]));
    const offlineTopologyJsonVal = getVal('offlinecabletopologyjson') || getVal('offlinetopologyjson') || cleanStr(row[29]);
    const offlineNumDefectsVal = parseInt(getVal('offlinenumberofdefects') || getVal('offlinedefectcount') || cleanStr(row[30]), 10);

    const tdStage1VoltageVal = parseFloat(getVal('tdstage1voltage05u0kv') || getVal('tdstage1voltagekv') || cleanStr(row[31]));
    const tdStage1MeanVal = parseFloat(getVal('tdstage1meane3') || getVal('tdstage1mean') || cleanStr(row[32]));
    const tdStage1SdtdVal = parseFloat(getVal('tdstage1sdtde3') || getVal('tdstage1sdtd') || cleanStr(row[33]));

    const tdStage2VoltageVal = parseFloat(getVal('tdstage2voltage10u0kv') || getVal('tdstage2voltagekv') || cleanStr(row[34]));
    const tdStage2MeanVal = parseFloat(getVal('tdstage2meane3') || getVal('tdstage2mean') || cleanStr(row[35]));
    const tdStage2SdtdVal = parseFloat(getVal('tdstage2sdtde3') || getVal('tdstage2sdtd') || cleanStr(row[36]));

    const tdStage3VoltageVal = parseFloat(getVal('tdstage3voltage15u0kv') || getVal('tdstage3voltagekv') || cleanStr(row[37]));
    const tdStage3MeanVal = parseFloat(getVal('tdstage3meane3') || getVal('tdstage3mean') || cleanStr(row[38]));
    const tdStage3SdtdVal = parseFloat(getVal('tdstage3sdtde3') || getVal('tdstage3sdtd') || cleanStr(row[39]));

    const tdDeltaTipUpVal = parseFloat(getVal('tddeltatipupe3') || getVal('tddeltatipup') || cleanStr(row[40]));
    const tdIeee4002CriteriaVal = getVal('tdieee40022024criteria') || getVal('tdieee4002criteria') || cleanStr(row[41]);
    const offlineDefectsJsonVal = getVal('offlineindividualdefectsjson') || getVal('offlinedefectsjson') || cleanStr(row[42]);

    let parsedTopology: any[] | undefined = undefined;
    if (offlineTopologyJsonVal) {
      try {
        const parsed = JSON.parse(offlineTopologyJsonVal);
        if (Array.isArray(parsed)) parsedTopology = parsed;
      } catch (e) {}
    }

    let parsedDefects: any[] | undefined = undefined;
    if (offlineDefectsJsonVal) {
      try {
        const parsed = JSON.parse(offlineDefectsJsonVal);
        if (Array.isArray(parsed)) parsedDefects = parsed;
      } catch (e) {}
    }

    const pdRecord: PDDiagnosticInformation = {
      number: parseInt(getVal('number') || getVal('no')) || (index + 1),
      timestamp: pdRawTs ? getBangkokTimestamp(pdRawTs) : getBangkokTimestamp(),
      operatorName: getVal('nameofuseroradmin') || getVal('operatorname') || getVal('operator') || cleanStr(row[2]),
      equipmentId: eqId,
      peaNumber: getVal('peanumberid') || getVal('peanumber') || cleanStr(row[4]),
      voltageLevel: getVal('voltagelevelkv') || getVal('voltagelevel') || cleanStr(row[5]),
      city: getVal('city') || cleanStr(row[6]),
      equipmentType: getVal('equipmenttype') || cleanStr(row[7]),
      locationType: getVal('locationtype') || cleanStr(row[8]),
      substation: getVal('substation') || cleanStr(row[9]),
      onlinePrpdImageUrl: fixDriveUrl(getVal('onlineprpdpictururl') || getVal('onlineprpdpictureurl') || getVal('onlineprpdimageurl') || cleanStr(row[10])),
      onlinePrpdChannel: getVal('onlineprpdchannel') || getVal('onlinepdchannel') || cleanStr(row[43]) || undefined,
      onlinePrpdPhase: getVal('onlineprpdphase') || cleanStr(row[11]),
      onlinePrpdAmplitude: !isNaN(onlinePrpdAmplitudeVal) ? onlinePrpdAmplitudeVal : undefined,
      onlinePrpdAvgAmplitude: !isNaN(onlinePrpdAvgAmplitudeVal) ? onlinePrpdAvgAmplitudeVal : undefined,
      onlinePrpdRepetitionRate: !isNaN(onlinePrpdRepetitionRateVal) ? onlinePrpdRepetitionRateVal : undefined,
      onlinePrpdPhaseRange: getVal('onlinepdphaserange') || cleanStr(row[14]),
      onlinePrpdDefectType: getVal('onlinepddefectclassification') || getVal('onlinepddefecttype') || cleanStr(row[15]),
      onlinePrpdSeverity: (getVal('onlinepdseverity') || cleanStr(row[16])) as any,
      offlinePdfReportUrl: getVal('offlinepdfreporturl') || getVal('offlinetestresultpdfreporturl') || cleanStr(row[17]),
      offlinePdfUrl: getVal('offlinepdfreporturl') || getVal('offlinetestresultpdfreporturl') || cleanStr(row[17]),
      offlinePdfReportName: getVal('offlinepdfreportname') || getVal('offlinereportname') || cleanStr(row[18]),
      offlinePdfName: getVal('offlinepdfreportname') || getVal('offlinereportname') || cleanStr(row[18]),
      offlineTestVoltage: getVal('offlinetestvoltagekv') || getVal('offlinetestvoltage') || cleanStr(row[19]),
      offlineMaxDischarge: !isNaN(offlineMaxDischargeVal) ? offlineMaxDischargeVal : undefined,
      offlineDefectLocation: getVal('offlinetdrdefectlocationm') || getVal('offlinedefectlocation') || cleanStr(row[21]),
      offlineInceptionVoltage: !isNaN(offlineInceptionVoltageVal) ? offlineInceptionVoltageVal : undefined,
      offlineDefectClassification: getVal('offlinedefectclassification') || cleanStr(row[23]),
      offlineDefectType: getVal('offlinedefectclassification') || cleanStr(row[23]),
      offlineIeeeVerdict: getVal('offlineieee4002status') || getVal('offlineieeeverdict') || cleanStr(row[24]),
      offlineIeeeStatus: getVal('offlineieee4002status') || getVal('offlineieeeverdict') || cleanStr(row[24]),
      offlineRiskLevel: (getVal('3x3failurerisklevel') || getVal('offlinerisklevel') || cleanStr(row[25])) as any,
      offlineRiskMatrixLevel: (getVal('3x3failurerisklevel') || getVal('offlinerisklevel') || cleanStr(row[25])) as any,
      diagnosticSummary: getVal('diagnosticmaintenancesummary') || getVal('diagnosticsummary') || cleanStr(row[26]),
      // Extended Offline Measurement Parameters
      offlineTestDate: offlineTestDateVal || undefined,
      offlineCableLengthM: !isNaN(offlineCableLengthVal) ? offlineCableLengthVal : undefined,
      offlineTopologyJson: offlineTopologyJsonVal || undefined,
      offlineTopology: parsedTopology,
      offlineNumberOfDefects: !isNaN(offlineNumDefectsVal) ? offlineNumDefectsVal : (parsedDefects ? parsedDefects.length : undefined),
      tdStage1VoltageKv: !isNaN(tdStage1VoltageVal) ? tdStage1VoltageVal : undefined,
      tdStage1Mean: !isNaN(tdStage1MeanVal) ? tdStage1MeanVal : undefined,
      tdStage1Sdtd: !isNaN(tdStage1SdtdVal) ? tdStage1SdtdVal : undefined,
      tdStage2VoltageKv: !isNaN(tdStage2VoltageVal) ? tdStage2VoltageVal : undefined,
      tdStage2Mean: !isNaN(tdStage2MeanVal) ? tdStage2MeanVal : undefined,
      tdStage2Sdtd: !isNaN(tdStage2SdtdVal) ? tdStage2SdtdVal : undefined,
      tdStage3VoltageKv: !isNaN(tdStage3VoltageVal) ? tdStage3VoltageVal : undefined,
      tdStage3Mean: !isNaN(tdStage3MeanVal) ? tdStage3MeanVal : undefined,
      tdStage3Sdtd: !isNaN(tdStage3SdtdVal) ? tdStage3SdtdVal : undefined,
      tdDeltaTipUp: !isNaN(tdDeltaTipUpVal) ? tdDeltaTipUpVal : undefined,
      tdIeee4002Criteria: tdIeee4002CriteriaVal || undefined,
      offlineIndividualDefectsJson: offlineDefectsJsonVal || undefined,
      offlineIndividualDefects: parsedDefects
    };
    const pdKey = eqId.trim().toLowerCase();
    pdDiagnostics[eqId] = pdRecord;
    pdDiagnostics[pdKey] = pdRecord;
    if (!pdDiagnosticsHistory[pdKey]) pdDiagnosticsHistory[pdKey] = [];
    pdDiagnosticsHistory[pdKey].push(pdRecord);
  });

  const normEqKey = (id?: string) => (id || '').trim().toLowerCase();
  const getDayKey = (ts?: string) => (ts ? getBangkokTimestamp(ts).slice(0, 10) : '');

  const getTsMsSafe = (ts?: string) => {
    if (!ts) return 0;
    const norm = getBangkokTimestamp(ts);
    const iso = norm.match(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/) ? `${norm.replace(' ', 'T')}+07:00` : norm;
    const d = new Date(iso);
    return isNaN(d.getTime()) ? 0 : d.getTime();
  };

  const buildJoinedAsset = (
    gen: GeneralInformation,
    eng: Partial<EngineeringInformation>,
    vis: Partial<VisualInformation>,
    pd: Partial<PDDiagnosticInformation>,
    pdList: PDDiagnosticInformation[]
  ): CableAsset => {
    const { score, status } = calculateHealth(eng);

    let latestBy = gen.operatorName || 'System';
    let latestAt = gen.timestamp || '';
    let maxMs = getTsMsSafe(latestAt);

    const engMs = getTsMsSafe(eng.timestamp || '');
    if (engMs >= maxMs && eng.timestamp) {
      latestBy = eng.operatorName || latestBy;
      latestAt = eng.timestamp;
      maxMs = engMs;
    }

    const visMs = getTsMsSafe(vis.timestamp || '');
    if (visMs >= maxMs && vis.timestamp) {
      latestBy = vis.operatorName || latestBy;
      latestAt = vis.timestamp;
      maxMs = visMs;
    }

    const pdMs = getTsMsSafe(pd.timestamp || '');
    if (pdMs >= maxMs && pd.timestamp) {
      latestBy = pd.operatorName || latestBy;
      latestAt = pd.timestamp;
      maxMs = pdMs;
    }

    return {
      ...gen,
      ...eng,
      ...vis,
      ...pd,
      number: gen.number || eng.number || pd.number || vis.number || 1,
      peaNumber: gen.peaNumber || pd.peaNumber || '',
      voltageLevel: gen.voltageLevel || pd.voltageLevel || '',
      city: gen.city || pd.city || '',
      equipmentType: gen.equipmentType || pd.equipmentType || 'Underground Cable',
      locationType: gen.locationType || pd.locationType || 'Substation',
      substationName: gen.substationName || pd.substation || 'Main Station',
      timestamp: eng.timestamp || pd.timestamp || vis.timestamp || gen.timestamp,
      operatorName: eng.operatorName || pd.operatorName || vis.operatorName || gen.operatorName,
      pdDiagnostics: Object.keys(pd).length > 0 ? (pd as PDDiagnosticInformation) : undefined,
      pdDiagnosticsHistory: pdList.length > 0 ? pdList : undefined,
      healthScore: score,
      healthStatus: status,
      latestUpdatedBy: latestBy,
      latestUpdatedAt: latestAt,
      spreadsheetId,
      customFields: {
        ...(gen.customFields || {}),
        ...(eng.customFields || {})
      }
    } as CableAsset;
  };

  // Group General Information row indices by normalized equipmentId
  const genIndicesByEqKey: Record<string, number[]> = {};
  const baseGeneralByEqKey: Record<string, GeneralInformation> = {};
  generals.forEach((g, idx) => {
    const eqKey = normEqKey(g.equipmentId);
    if (!eqKey) return;
    if (!baseGeneralByEqKey[eqKey]) {
      baseGeneralByEqKey[eqKey] = g;
    }
    if (!genIndicesByEqKey[eqKey]) genIndicesByEqKey[eqKey] = [];
    genIndicesByEqKey[eqKey].push(idx);
  });

  // Two-pass pairing helper per equipmentId:
  // Pass 1 claims ALL exact-timestamp, minute-timestamp, and row-number matches across ALL General rows first
  // so an older Tab 1 baseline lacking a Tab 2/3 entry can NEVER steal newer rows via positional shift.
  // Pass 2 aligns only genuinely unmatched General rows with remaining unused Tab 2/3/4 items.
  const pairTabRowsForEquipment = <T extends { timestamp?: string; number?: number }>(
    genRowsForEq: GeneralInformation[],
    tabList: T[]
  ): { matchedIdxForGen: number[]; usedTabIndices: Set<number> } => {
    const matchedIdxForGen = new Array<number>(genRowsForEq.length).fill(-1);
    const usedTabIndices = new Set<number>();
    if (genRowsForEq.length === 0 || tabList.length === 0) {
      return { matchedIdxForGen, usedTabIndices };
    }

    // Pass 1A: Exact Bangkok timestamp or minute-key timestamp
    genRowsForEq.forEach((gen, k) => {
      const genNormTs = gen.timestamp ? getBangkokTimestamp(gen.timestamp) : '';
      const genMinKey = gen.timestamp ? getTimestampMinuteKey(gen.timestamp) : '';

      let matchIdx = genNormTs
        ? tabList.findIndex((item, i) => !usedTabIndices.has(i) && item.timestamp && getBangkokTimestamp(item.timestamp) === genNormTs)
        : -1;
      if (matchIdx === -1 && genMinKey) {
        matchIdx = tabList.findIndex((item, i) => !usedTabIndices.has(i) && item.timestamp && getTimestampMinuteKey(item.timestamp) === genMinKey);
      }
      if (matchIdx !== -1) {
        matchedIdxForGen[k] = matchIdx;
        usedTabIndices.add(matchIdx);
      }
    });

    // Pass 1B: Row number match (preferring same calendar date first) among remaining rows
    genRowsForEq.forEach((gen, k) => {
      if (matchedIdxForGen[k] !== -1 || gen.number === undefined) return;
      const genDay = getDayKey(gen.timestamp);
      let matchIdx = genDay
        ? tabList.findIndex(
            (item, i) =>
              !usedTabIndices.has(i) &&
              item.number === gen.number &&
              (!item.timestamp || getDayKey(item.timestamp) === genDay)
          )
        : -1;
      if (matchIdx === -1) {
        matchIdx = tabList.findIndex((item, i) => !usedTabIndices.has(i) && item.number === gen.number);
      }
      if (matchIdx !== -1) {
        matchedIdxForGen[k] = matchIdx;
        usedTabIndices.add(matchIdx);
      }
    });

    // Pass 2: Same calendar date, then tail-aligned positional pairing only among remaining unmatched entries
    const unmatchedGenPos: number[] = [];
    genRowsForEq.forEach((_, k) => {
      if (matchedIdxForGen[k] === -1) unmatchedGenPos.push(k);
    });

    if (unmatchedGenPos.length > 0 && usedTabIndices.size < tabList.length) {
      for (const k of unmatchedGenPos) {
        const genDay = getDayKey(genRowsForEq[k].timestamp);
        if (!genDay) continue;
        const sameDayIdx = tabList.findIndex(
          (item, i) => !usedTabIndices.has(i) && item.timestamp && getDayKey(item.timestamp) === genDay
        );
        if (sameDayIdx !== -1) {
          matchedIdxForGen[k] = sameDayIdx;
          usedTabIndices.add(sameDayIdx);
        }
      }

      const stillUnmatchedGen = unmatchedGenPos.filter(k => matchedIdxForGen[k] === -1);
      const unusedTab: number[] = [];
      tabList.forEach((_, i) => {
        if (!usedTabIndices.has(i)) unusedTab.push(i);
      });

      const pairCount = Math.min(stillUnmatchedGen.length, unusedTab.length);
      for (let p = 0; p < pairCount; p++) {
        const gPos = stillUnmatchedGen[stillUnmatchedGen.length - 1 - p];
        const tIdx = unusedTab[unusedTab.length - 1 - p];
        matchedIdxForGen[gPos] = tIdx;
        usedTabIndices.add(tIdx);
      }
    }

    return { matchedIdxForGen, usedTabIndices };
  };

  const results: CableAsset[] = new Array(generals.length);
  const consumedEngIndices: Record<string, Set<number>> = {};
  const consumedVisIndices: Record<string, Set<number>> = {};
  const consumedPdIndices: Record<string, Set<number>> = {};
  const resultIndicesByEqKey: Record<string, number[]> = {};

  Object.entries(genIndicesByEqKey).forEach(([eqKey, genIndices]) => {
    const genRowsForEq = genIndices.map(i => generals[i]);
    const engList = engineeringsHistory[eqKey] || [];
    const visList = visualsHistory[eqKey] || [];
    const pdList = pdDiagnosticsHistory[eqKey] || [];

    const engPairing = pairTabRowsForEquipment(genRowsForEq, engList);
    const visPairing = pairTabRowsForEquipment(genRowsForEq, visList);
    const pdPairing = pairTabRowsForEquipment(genRowsForEq, pdList);

    consumedEngIndices[eqKey] = engPairing.usedTabIndices;
    consumedVisIndices[eqKey] = visPairing.usedTabIndices;
    consumedPdIndices[eqKey] = pdPairing.usedTabIndices;
    resultIndicesByEqKey[eqKey] = [];

    genIndices.forEach((globalIdx, k) => {
      const gen = generals[globalIdx];
      const engIdx = engPairing.matchedIdxForGen[k];
      const visIdx = visPairing.matchedIdxForGen[k];
      const pdIdx = pdPairing.matchedIdxForGen[k];

      const eng = (engIdx !== -1
        ? engList[engIdx]
        : (genIndices.length === 1 && engList.length === 1 ? engineerings[eqKey] || {} : {})) as Partial<EngineeringInformation>;
      const vis = (visIdx !== -1
        ? visList[visIdx]
        : (genIndices.length === 1 && visList.length === 1 ? visuals[eqKey] || {} : {})) as Partial<VisualInformation>;
      const pd = (pdIdx !== -1
        ? pdList[pdIdx]
        : (genIndices.length === 1 && pdList.length === 1 ? pdDiagnostics[eqKey] || {} : {})) as Partial<PDDiagnosticInformation>;

      results[globalIdx] = buildJoinedAsset(gen, eng, vis, pd, pdList);
      resultIndicesByEqKey[eqKey].push(globalIdx);
    });
  });

  // Preserve any generals rows with empty equipmentId cleanly
  generals.forEach((gen, idx) => {
    if (!results[idx]) {
      results[idx] = buildJoinedAsset(gen, {}, {}, {}, []);
    }
  });

  // Helper to pick the nearest engineering/visual baseline when a Tab 4-only entry lacks matching Tab 2/3 rows
  const pickNearestByTimestamp = <T extends { timestamp?: string }>(list: T[], targetTs?: string): Partial<T> => {
    if (!list || list.length === 0) return {};
    if (!targetTs) return list[list.length - 1];
    const targetMs = getTsMsSafe(targetTs);
    if (!targetMs) return list[list.length - 1];
    let best = list[list.length - 1];
    let bestDiff = Infinity;
    for (const item of list) {
      const ms = getTsMsSafe(item.timestamp);
      if (!ms) continue;
      const diff = Math.abs(targetMs - ms);
      if (diff < bestDiff) {
        bestDiff = diff;
        best = item;
      }
    }
    return best;
  };

  // Attach or preserve any extra chronological Tab 2 / Tab 3 / Tab 4 inspection rows that lacked a duplicate Tab 1 row
  Object.keys(baseGeneralByEqKey).forEach(eqKey => {
    const baseGen = baseGeneralByEqKey[eqKey];
    const engList = engineeringsHistory[eqKey] || [];
    const visList = visualsHistory[eqKey] || [];
    const pdList = pdDiagnosticsHistory[eqKey] || [];

    const remEng = engList.filter((_, i) => !consumedEngIndices[eqKey]?.has(i));
    const remVis = visList.filter((_, i) => !consumedVisIndices[eqKey]?.has(i));
    let remPd = pdList.filter((_, i) => !consumedPdIndices[eqKey]?.has(i));

    // If an extra Tab 4 row matches an existing joined row for this asset that currently has no pdDiagnostics, attach it there first
    if (remEng.length === 0 && remVis.length === 0 && remPd.length > 0) {
      const stillUnattachedPd: PDDiagnosticInformation[] = [];
      const eqResultIdxs = resultIndicesByEqKey[eqKey] || [];
      for (const pd of remPd) {
        const pdDay = getDayKey(pd.timestamp);
        const targetResIdx = eqResultIdxs.find(rIdx => {
          const existing = results[rIdx];
          if (!existing || existing.pdDiagnostics) return false;
          if (pd.number !== undefined && existing.number === pd.number) return true;
          return Boolean(pdDay && getDayKey(existing.timestamp) === pdDay);
        });
        if (targetResIdx !== undefined) {
          const existing = results[targetResIdx];
          results[targetResIdx] = {
            ...existing,
            ...pd,
            equipmentType: existing.equipmentType,
            locationType: existing.locationType,
            timestamp: existing.timestamp || pd.timestamp || baseGen.timestamp,
            operatorName: existing.operatorName || pd.operatorName || baseGen.operatorName,
            pdDiagnostics: pd,
            pdDiagnosticsHistory: pdList.length > 0 ? pdList : undefined
          } as CableAsset;
        } else {
          stillUnattachedPd.push(pd);
        }
      }
      remPd = stillUnattachedPd;
    }

    const extraCount = Math.max(remEng.length, remVis.length, remPd.length);
    for (let k = 0; k < extraCount; k++) {
      const pd = (remPd[k] || {}) as Partial<PDDiagnosticInformation>;
      const refTs = remEng[k]?.timestamp || remVis[k]?.timestamp || pd.timestamp;
      const eng = (remEng[k] || (Object.keys(pd).length > 0 ? pickNearestByTimestamp(engList, refTs) : {})) as Partial<EngineeringInformation>;
      const vis = (remVis[k] || (Object.keys(pd).length > 0 ? pickNearestByTimestamp(visList, refTs) : {})) as Partial<VisualInformation>;
      results.push(buildJoinedAsset(baseGen, eng, vis, pd, pdList));
    }
  });

  // Ensure each asset entry in General Information is preserved and assigned regional sector metadata
  const mappedResults: CableAsset[] = results.map((asset, idx) => {
    let assetArea = '';
    if (asset.equipmentId) {
      const parts = asset.equipmentId.split('-');
      if (parts.length > 0) {
        const candidate = parts[0].trim().toUpperCase();
        if (['N1', 'N2', 'N3', 'C1', 'C2', 'C3', 'S1', 'S2', 'S3', 'NE1', 'NE2', 'NE3'].includes(candidate)) {
          assetArea = candidate;
        }
      }
    }
    if (!assetArea && asset.peaNumber) {
      const parts = asset.peaNumber.split('-');
      if (parts.length > 1) {
        const candidate = parts[1].trim().toUpperCase();
        if (['N1', 'N2', 'N3', 'C1', 'C2', 'C3', 'S1', 'S2', 'S3', 'NE1', 'NE2', 'NE3'].includes(candidate)) {
          assetArea = candidate;
        }
      }
    }

    const finalArea = assetArea || allowedArea || asset.city || 'C1';

    return {
      ...asset,
      peaArea: finalArea,
      history: [asset]
    } as CableAsset;
  });

  return mappedResults;
}

// Helper function for fetching with exponential backoff on HTTP 429 / Rate Limit
export async function fetchWithBackoff(url: string, options: RequestInit = {}, maxRetries = 5, initialDelayMs = 2000): Promise<Response> {
  let delay = initialDelayMs;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const res = await fetch(url, options);
      if (res.status === 429 || res.status === 503) {
        if (attempt === maxRetries) return res; // Last attempt, return response
        console.warn(`[Google Sheets API 429 Rate Limit] Retrying attempt ${attempt + 1}/${maxRetries} after ${delay}ms...`);
        await new Promise(r => setTimeout(r, delay));
        delay *= 2; // Exponential backoff: 2s, 4s, 8s, 16s...
        continue;
      }
      return res;
    } catch (err) {
      if (attempt === maxRetries) throw err;
      await new Promise(r => setTimeout(r, delay));
      delay *= 2;
    }
  }
  return fetch(url, options);
}

// Universal write helpers that support direct Google OAuth write AND backend proxy fallback
export async function executeUniversalSheetAppend(
  accessToken: string | null | undefined,
  spreadsheetId: string,
  sheetName: string,
  values: any[][]
): Promise<void> {
  const cleanSpreadsheetId = normalizeSpreadsheetId(spreadsheetId);
  if (!cleanSpreadsheetId) {
    throw new Error(`Google Sheets append failed for "${sheetName}": Target Spreadsheet ID is missing or empty.`);
  }
  const sanitizedValues = (values || []).map(row => sanitizeRowForSheets(row));
  let token = getEffectiveGoogleToken(accessToken);
  let directErrorDetail: string | null = null;

  // 1. If client token is available, attempt direct Google Sheets API write
  if (token) {
    try {
      const range = `'${sheetName}'!A1`;
      const res = await fetchWithBackoff(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(cleanSpreadsheetId)}/values/${encodeURIComponent(range)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          range,
          majorDimension: 'ROWS',
          values: sanitizedValues
        })
      });
      if (res.ok) return;
      const directErrJson = await res.json().catch(() => ({}));
      const googleMsg = directErrJson?.error?.message || res.statusText || 'Rejected by Google Sheets API';
      directErrorDetail = `Direct Google API HTTP ${res.status} (${googleMsg})`;
      if (clearExpiredGoogleTokenIf401(res.status, token)) {
        token = null;
      }
      console.warn(`Direct Google Sheets append failed (${res.status}): ${googleMsg}. Trying server proxy fallback...`);
    } catch (e: any) {
      directErrorDetail = `Direct Google API network error (${e?.message || 'Fetch failed'})`;
      console.warn('Direct Google Sheets append error, trying server proxy fallback:', e);
    }
  } else {
    directErrorDetail = 'No active Google OAuth access token in current browser session';
  }

  // 2. Fallback to Express backend proxy (server falls back to Admin delegated token / Service Account on 401/403)
  try {
    const authHeaders = await getAuthHeadersForApi().catch(() => ({} as Record<string, string>));
    const proxyRes = await fetch('/api/sheets/append-row', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders
      },
      body: JSON.stringify({
        spreadsheetId: cleanSpreadsheetId,
        sheetName,
        values: sanitizedValues,
        token: token || undefined,
        userEmail: authHeaders['x-pea-user-email'] || undefined
      })
    });
    const rawText = await proxyRes.text().catch(() => '');
    let proxyData: any = {};
    try {
      proxyData = rawText ? JSON.parse(rawText) : {};
    } catch (e) {
      proxyData = {};
    }
    if (proxyRes.ok && proxyData.success) {
      return;
    }
    const cleanTextSnippet = !proxyData.error && rawText
      ? rawText.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 180)
      : '';
    const defaultErr =
      proxyRes.status === 404 && !proxyData.error
        ? `Backend API endpoint /api/sheets/append-row returned HTTP 404 (app server needs republish/restart or spreadsheet "${cleanSpreadsheetId}" not found).`
        : `Server proxy returned HTTP ${proxyRes.status} while appending to Google Sheets.${cleanTextSnippet ? ` (${cleanTextSnippet})` : ''}`;
    const baseMsg = proxyData.error || defaultErr;
    throw new Error(directErrorDetail ? `${baseMsg} [${directErrorDetail}]` : baseMsg);
  } catch (proxyErr: any) {
    console.error(`[Universal Sheet Append Error]:`, proxyErr);
    throw new Error(`Google Sheets append failed for "${sheetName}": ${proxyErr.message || 'Authorization error'}`);
  }
}

export async function executeUniversalSheetUpdate(
  accessToken: string | null | undefined,
  spreadsheetId: string,
  sheetName: string,
  rowIndex: number,
  values: any[][],
  maxColLetter: string = 'AH'
): Promise<void> {
  const cleanSpreadsheetId = normalizeSpreadsheetId(spreadsheetId);
  if (!cleanSpreadsheetId) {
    throw new Error(`Google Sheets update failed for "${sheetName}" row ${rowIndex}: Target Spreadsheet ID is missing or empty.`);
  }
  const sanitizedValues = (values || []).map(row => sanitizeRowForSheets(row));
  let token = getEffectiveGoogleToken(accessToken);
  const range = `'${sheetName}'!A${rowIndex}:${maxColLetter}${rowIndex}`;
  let directErrorDetail: string | null = null;

  // 1. Direct Google Sheets API if token available
  if (token) {
    try {
      const res = await fetchWithBackoff(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(cleanSpreadsheetId)}/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          range,
          majorDimension: 'ROWS',
          values: sanitizedValues
        })
      });
      if (res.ok) return;
      const directErrJson = await res.json().catch(() => ({}));
      const googleMsg = directErrJson?.error?.message || res.statusText || 'Rejected by Google Sheets API';
      directErrorDetail = `Direct Google API HTTP ${res.status} (${googleMsg})`;
      if (clearExpiredGoogleTokenIf401(res.status, token)) {
        token = null;
      }
      console.warn(`Direct Google Sheets update failed (${res.status}): ${googleMsg}. Trying server proxy fallback...`);
    } catch (e: any) {
      directErrorDetail = `Direct Google API network error (${e?.message || 'Fetch failed'})`;
      console.warn('Direct Google Sheets update error, trying server proxy fallback:', e);
    }
  } else {
    directErrorDetail = 'No active Google OAuth access token in current browser session';
  }

  // 2. Server proxy fallback
  try {
    const authHeaders = await getAuthHeadersForApi().catch(() => ({} as Record<string, string>));
    const proxyRes = await fetch('/api/sheets/update-row', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders
      },
      body: JSON.stringify({
        spreadsheetId: cleanSpreadsheetId,
        range,
        values: sanitizedValues,
        token: token || undefined,
        userEmail: authHeaders['x-pea-user-email'] || undefined
      })
    });
    const rawText = await proxyRes.text().catch(() => '');
    let proxyData: any = {};
    try {
      proxyData = rawText ? JSON.parse(rawText) : {};
    } catch (e) {
      proxyData = {};
    }
    if (proxyRes.ok && proxyData.success) {
      return;
    }
    const cleanTextSnippet = !proxyData.error && rawText
      ? rawText.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 180)
      : '';
    const defaultErr =
      proxyRes.status === 404 && !proxyData.error
        ? `Backend API endpoint /api/sheets/update-row returned HTTP 404 (app server needs republish/restart or spreadsheet "${cleanSpreadsheetId}" not found).`
        : `Server proxy returned HTTP ${proxyRes.status} while updating Google Sheets.${cleanTextSnippet ? ` (${cleanTextSnippet})` : ''}`;
    const baseMsg = proxyData.error || defaultErr;
    throw new Error(directErrorDetail ? `${baseMsg} [${directErrorDetail}]` : baseMsg);
  } catch (proxyErr: any) {
    console.error(`[Universal Sheet Update Error]:`, proxyErr);
    throw new Error(`Google Sheets update failed for "${sheetName}" row ${rowIndex}: ${proxyErr.message || 'Authorization error'}`);
  }
}

// Append new general row
export async function appendGeneralRow(
  accessToken: string | null | undefined,
  spreadsheetId: string,
  rowOrData: any[] | Record<string, any>,
  options?: { skipTab4Sync?: boolean }
) {
  const token = getEffectiveGoogleToken(accessToken);
  let rowValues: any[];
  if (Array.isArray(rowOrData)) {
    rowValues = rowOrData;
  } else {
    // If object, fetch headers or use default
    let headers: string[] = [];
    if (token) {
      try {
        const resHeaders = await fetchWithBackoff(`https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/%27General%20Information%27%21A1:AZ1`, {
          headers: { Authorization: `Bearer ${token}` }
        });
        if (resHeaders.ok) {
          const dataHeaders = await resHeaders.json();
          headers = dataHeaders.values?.[0] || [];
        }
      } catch (e) {}
    }
    if (headers.length === 0) {
      headers = STANDARD_GENERAL_HEADERS;
    } else if (headers.length >= 33 && headers.length < STANDARD_GENERAL_HEADERS.length && normalizeHeader(headers[32]) === 'equipmentid') {
      headers = [...headers, ...STANDARD_GENERAL_HEADERS.slice(headers.length)];
    }
    rowValues = alignRowWithHeaders(headers, rowOrData, [], 'general');
  }

  await executeUniversalSheetAppend(accessToken, spreadsheetId, 'General Information', [sanitizeRowForSheets(rowValues)]);

  // Automatically sync and link Tab 4 Columns A-J from Tab 1 ONLY when caller is not explicitly writing Tab 4 immediately afterwards
  if (token && !options?.skipTab4Sync) {
    syncSingleSpreadsheetTab4FromTab1(token, spreadsheetId).catch(err => {
      console.warn(`[Auto-Link Tab 4] Post-append sync notice for spreadsheet ${spreadsheetId}:`, err);
    });
  }
}

// Append multiple general rows in a SINGLE API call (Batch Append to avoid 60 requests/min rate limit)
export async function appendGeneralRowsBatch(accessToken: string | null | undefined, spreadsheetId: string, rowsValues: any[][]) {
  if (!rowsValues || rowsValues.length === 0) return;
  const sanitizedRows = rowsValues.map(sanitizeRowForSheets);
  await executeUniversalSheetAppend(accessToken, spreadsheetId, 'General Information', sanitizedRows);

  const token = getEffectiveGoogleToken(accessToken);
  if (token) {
    syncSingleSpreadsheetTab4FromTab1(token, spreadsheetId).catch(err => {
      console.warn(`[Auto-Link Tab 4] Post-batch append sync notice for spreadsheet ${spreadsheetId}:`, err);
    });
  }
}

// Fetch highest number in Column A of General Information sheet
export async function fetchLastSheetNumber(accessToken: string | null | undefined, spreadsheetId: string): Promise<number> {
  const parseMaxFromRows = (rows: any[][]): number => {
    let maxNum = 0;
    for (const r of rows) {
      if (r && r[0] !== undefined && r[0] !== null) {
        const val = parseInt(String(r[0]).replace(/[^0-9]/g, ''), 10);
        if (!isNaN(val) && val > maxNum && val < 100000) {
          maxNum = val;
        }
      }
    }
    return maxNum;
  };

  let token = getEffectiveGoogleToken(accessToken);
  if (token) {
    try {
      const res = await fetchWithBackoff(`https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/%27General%20Information%27%21A2:A`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        const data = await res.json();
        return parseMaxFromRows(data.values || []);
      }
      clearExpiredGoogleTokenIf401(res.status, token);
    } catch (err) {
      console.warn("Direct fetchLastSheetNumber error, trying proxy:", err);
    }
  }

  // Fallback to backend read proxy when token is absent or rejected
  try {
    const proxyRes = await fetch(`/api/sheets/data?spreadsheetId=${encodeURIComponent(spreadsheetId)}&_t=${Date.now()}`);
    if (proxyRes.ok) {
      const proxyData = await proxyRes.json().catch(() => ({}));
      const genRows: any[][] = proxyData?.valueRanges?.[0]?.values || [];
      if (genRows.length > 1) {
        return parseMaxFromRows(genRows.slice(1));
      }
    }
  } catch (err) {
    console.warn("Proxy fetchLastSheetNumber fallback error:", err);
  }
  return 0;
}

// Append new engineering row
export async function appendEngineeringRow(accessToken: string | null | undefined, spreadsheetId: string, rowOrData: any[] | Record<string, any>) {
  const token = getEffectiveGoogleToken(accessToken);
  let rowValues: any[];
  if (Array.isArray(rowOrData)) {
    rowValues = rowOrData;
  } else {
    let headers: string[] = [];
    if (token) {
      try {
        const resHeaders = await fetchWithBackoff(`https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/%27Engineering%20Information%27%21A1:AZ1`, {
          headers: { Authorization: `Bearer ${token}` }
        });
        if (resHeaders.ok) {
          const dataHeaders = await resHeaders.json();
          headers = dataHeaders.values?.[0] || [];
        }
      } catch (e) {}
    }
    if (headers.length === 0) headers = STANDARD_ENGINEERING_HEADERS;
    rowValues = alignRowWithHeaders(headers, rowOrData, [], 'engineering');
  }

  await executeUniversalSheetAppend(accessToken, spreadsheetId, 'Engineering Information', [sanitizeRowForSheets(rowValues)]);
}

// Append multiple engineering rows in a SINGLE API call
export async function appendEngineeringRowsBatch(accessToken: string | null | undefined, spreadsheetId: string, rowsValues: any[][]) {
  if (!rowsValues || rowsValues.length === 0) return;
  await executeUniversalSheetAppend(accessToken, spreadsheetId, 'Engineering Information', rowsValues.map(sanitizeRowForSheets));
}

// Append new visual images row
export async function appendVisualRow(accessToken: string | null | undefined, spreadsheetId: string, rowOrData: any[] | Record<string, any>) {
  const rowValues = Array.isArray(rowOrData)
    ? rowOrData
    : alignRowWithHeaders(STANDARD_VISUAL_HEADERS, rowOrData, [], 'visual');
  await executeUniversalSheetAppend(accessToken, spreadsheetId, 'Visual & Thermal Images', [sanitizeRowForSheets(rowValues)]);
}

// Append multiple visual rows in a SINGLE API call
export async function appendVisualRowsBatch(accessToken: string | null | undefined, spreadsheetId: string, rowsValues: any[][]) {
  if (!rowsValues || rowsValues.length === 0) return;
  await executeUniversalSheetAppend(accessToken, spreadsheetId, 'Visual & Thermal Images', rowsValues.map(sanitizeRowForSheets));
}

// Ensure 'PD & Diagnostic Data' sheet exists on the spreadsheet, creating it, formatting headers, and backfilling rows if missing
export async function ensurePdDiagnosticsSheetExists(
  accessToken: string, 
  spreadsheetId: string, 
  autoBackfillExistingAssets: boolean = true
): Promise<{ created: boolean; backfilledCount: number }> {
  try {
    const metaRes = await fetchWithRetry(`https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}?fields=sheets.properties`, {
      headers: { Authorization: `Bearer ${accessToken}` }
    });
    if (!metaRes.ok) return { created: false, backfilledCount: 0 };
    const meta = await metaRes.json();
    const sheets = meta.sheets || [];
    let pdSheetObj = sheets.find((s: any) => {
      const title = (s.properties?.title || '').toLowerCase().trim();
      return title.includes('pd') && title.includes('diagnostic');
    });

    let isCreated = false;
    let pdSheetId = pdSheetObj?.properties?.sheetId;

    if (!pdSheetObj) {
      // 1. Add sheet tab
      const addSheetRes = await fetchWithBackoff(`https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}:batchUpdate`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          requests: [
            {
              addSheet: {
                properties: {
                  title: 'PD & Diagnostic Data',
                  gridProperties: {
                    frozenRowCount: 1,
                    columnCount: Math.max(52, PD_DIAGNOSTIC_HEADERS.length + 5)
                  }
                }
              }
            }
          ]
        })
      });

      if (!addSheetRes.ok) {
        console.warn(`Could not create PD & Diagnostic Data sheet on ${spreadsheetId}`);
        return { created: false, backfilledCount: 0 };
      }

      const addSheetData = await addSheetRes.json();
      pdSheetId = addSheetData.replies?.[0]?.addSheet?.properties?.sheetId;
      isCreated = true;
    } else {
      // Sheet already exists: ensure its column count is at least 52 so columns AB-AS fit cleanly
      const currentCols = pdSheetObj?.properties?.gridProperties?.columnCount || 26;
      const requiredCols = Math.max(52, PD_DIAGNOSTIC_HEADERS.length + 5);
      if (pdSheetId !== undefined && currentCols < requiredCols) {
        await fetchWithBackoff(`https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}:batchUpdate`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            requests: [
              {
                appendDimension: {
                  sheetId: pdSheetId,
                  dimension: 'COLUMNS',
                  length: requiredCols - currentCols
                }
              }
            ]
          })
        }).catch(() => {});
      }
    }

    const pdTitle = pdSheetObj?.properties?.title || 'PD & Diagnostic Data';
    const pdEndCol = getSheetColumnLetter(PD_DIAGNOSTIC_HEADERS.length - 1);
    const pdHeaderRange = `'${pdTitle}'!A1:${pdEndCol}1`;

    // Always ensure all 45 headers (A1:AS1) are written and formatted on 'PD & Diagnostic Data'
    await fetchWithBackoff(`https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(pdHeaderRange)}?valueInputOption=USER_ENTERED`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        range: pdHeaderRange,
        majorDimension: 'ROWS',
        values: [PD_DIAGNOSTIC_HEADERS]
      })
    }).catch(() => {});

    // Format header row: Purple header, bold white text, centered
    if (pdSheetId !== undefined) {
      await fetchWithBackoff(`https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}:batchUpdate`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          requests: [
            {
              repeatCell: {
                range: {
                  sheetId: pdSheetId,
                  startRowIndex: 0,
                  endRowIndex: 1,
                  startColumnIndex: 0,
                  endColumnIndex: PD_DIAGNOSTIC_HEADERS.length
                },
                cell: {
                  userEnteredFormat: {
                    backgroundColor: { red: 0.23, green: 0.05, blue: 0.39 }, // Deep purple #3B0D63
                    textFormat: {
                      foregroundColor: { red: 1.0, green: 1.0, blue: 1.0 },
                      fontSize: 10,
                      bold: true
                    },
                    horizontalAlignment: 'CENTER',
                    verticalAlignment: 'MIDDLE',
                    wrapStrategy: 'CLIP'
                  }
                },
                fields: 'userEnteredFormat(backgroundColor,textFormat,horizontalAlignment,verticalAlignment,wrapStrategy)'
              }
            },
            {
              updateSheetProperties: {
                properties: {
                  sheetId: pdSheetId,
                  gridProperties: {
                    frozenRowCount: 1
                  }
                },
                fields: 'gridProperties.frozenRowCount'
              }
            }
          ]
        })
      }).catch(err => console.warn("Could not format PD header row:", err));
    }

    // Tab 4 is kept blank for user-registered assets (no simulated mock rows)
    return { created: isCreated, backfilledCount: 0 };
  } catch (err) {
    console.warn("Failed to ensure PD & Diagnostic Data sheet tab:", err);
    return { created: false, backfilledCount: 0 };
  }
}

// Clear all example/data rows from Tab 4 (PD & Diagnostic Data) in a spreadsheet, keeping only headers
export async function clearPdDiagnosticsSheetData(accessToken: string, spreadsheetId: string): Promise<boolean> {
  try {
    const metaRes = await fetchWithRetry(`https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}?fields=sheets.properties`, {
      headers: { Authorization: `Bearer ${accessToken}` }
    });
    if (!metaRes.ok) return false;
    const meta = await metaRes.json();
    const pdSheet = (meta.sheets || []).find((s: any) => {
      const title = (s.properties?.title || '').toLowerCase().trim();
      return title.includes('pd') && title.includes('diagnostic');
    });
    if (!pdSheet) return true; // Tab doesn't exist, nothing to clear

    const title = pdSheet.properties.title || 'PD & Diagnostic Data';
    // Clear data rows starting from row 2 downwards (A2:ZZ)
    const clearRes = await fetchWithBackoff(`https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${encodeURIComponent(`'${title}'!A2:ZZ`)}:clear`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json'
      }
    });
    return clearRes.ok;
  } catch (e) {
    console.warn(`Could not clear PD Diagnostic sheet for spreadsheet ${spreadsheetId}:`, e);
    return false;
  }
}

// Per-spreadsheet serialization lock to prevent concurrent Tab 4 reads/writes from racing
const tab4WriteLocks = new Map<string, Promise<any>>();

async function withTab4WriteLock<T>(spreadsheetId: string, fn: () => Promise<T>): Promise<T> {
  const key = normalizeSpreadsheetId(spreadsheetId) || '__default__';
  const prev = tab4WriteLocks.get(key) || Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>(resolve => {
    release = resolve;
  });
  const chained = prev.catch(() => {}).then(() => current);
  tab4WriteLocks.set(key, chained);
  await prev.catch(() => {});
  try {
    return await fn();
  } finally {
    release();
    if (tab4WriteLocks.get(key) === chained) {
      tab4WriteLocks.delete(key);
    }
  }
}

async function resolveTabTitles(accessToken: string | null | undefined, spreadsheetId: string): Promise<{ genTitle: string; pdTitle: string }> {
  let genTitle = 'General Information';
  let pdTitle = 'PD & Diagnostic Data';
  if (!accessToken) return { genTitle, pdTitle };
  try {
    const metaRes = await fetchWithBackoff(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}?fields=sheets.properties.title`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (metaRes.ok) {
      const meta = await metaRes.json();
      const titles: string[] = (meta.sheets || []).map((s: any) => s?.properties?.title).filter(Boolean);
      const foundGen = titles.find(t => /general/i.test(t)) || titles[0];
      const foundPd = titles.find(t => {
        const lower = t.toLowerCase().trim();
        return (lower.includes('pd') && lower.includes('diagnostic')) || lower === 'pd data' || lower === 'sheet4';
      });
      if (foundGen) genTitle = foundGen;
      if (foundPd) pdTitle = foundPd;
    }
  } catch (e) {}
  return { genTitle, pdTitle };
}

// Synchronize Tab 4 ("PD & Diagnostic Data") Columns A through J ONLY using data in Tab 1 ("General Information").
// Strictly non-destructive: never overwrites Columns K–AS and never calls :clear over existing diagnostic rows.
export async function syncSingleSpreadsheetTab4FromTab1(accessToken: string, spreadsheetId: string): Promise<{
  success: boolean;
  syncedRowsCount: number;
}> {
  const cleanId = normalizeSpreadsheetId(spreadsheetId);
  if (!accessToken || !cleanId) return { success: false, syncedRowsCount: 0 };

  return withTab4WriteLock(cleanId, async () => {
    try {
      // 1. Ensure Tab 4 exists with standard headers (never backfill mock rows)
      await ensurePdDiagnosticsSheetExists(accessToken, cleanId, false);
      const { genTitle, pdTitle } = await resolveTabTitles(accessToken, cleanId);

      // 2. Fetch Tab 1 and Tab 4
      const ranges = [`'${genTitle}'!A1:AZ`, `'${pdTitle}'!A1:AZ`];
      const fetchRes = await fetchWithBackoff(
        `https://sheets.googleapis.com/v4/spreadsheets/${cleanId}/values:batchGet?${ranges.map(r => `ranges=${encodeURIComponent(r)}`).join('&')}`,
        { headers: { Authorization: `Bearer ${accessToken}` } }
      );

      if (!fetchRes.ok) {
        console.warn(`Failed to fetch sheets for Tab 4 sync on spreadsheet ${cleanId}`);
        return { success: false, syncedRowsCount: 0 };
      }

      const data = await fetchRes.json();
      const valueRanges = data.valueRanges || [];
      const genRows: any[][] = valueRanges[0]?.values || [];
      const pdRows: any[][] = valueRanges[1]?.values || [];

      if (genRows.length <= 1) {
        return { success: true, syncedRowsCount: 0 };
      }

      const genHeaders = genRows[0] || [];
      const genDataRows = genRows.slice(1);
      const pdHeaders = pdRows[0] || PD_DIAGNOSTIC_HEADERS;
      const pdDataRows = pdRows.slice(1);
      const cleanStr = (val: any) => (val === undefined || val === null) ? '' : String(val).trim();

      const getPdVal = (row: any[], headerName: string) => {
        const idx = pdHeaders.findIndex((h: string) => normalizeHeader(h) === normalizeHeader(headerName));
        return idx !== -1 && idx < row.length ? cleanStr(row[idx]) : '';
      };

      // Build per-inspection lookup indices for existing Tab 4 rows (no cross-row Eq-only cloning)
      const pdRowByExactTs = new Map<string, number>();
      const pdRowByMinTs = new Map<string, number>();
      const pdRowByNumber = new Map<string, number>();
      const pdRowsByEq = new Map<string, number[]>();
      const usedPdIndices = new Set<number>();

      pdDataRows.forEach((row, rowIdx) => {
        let eqId = getPdVal(row, 'equipmentid') || cleanStr(row[3]);
        if ((!eqId || /^\d+(\.\d+)?$/.test(eqId)) && row.length > 32 && /[A-Z]{1,2}\d-\d+/i.test(cleanStr(row[32]))) {
          eqId = cleanStr(row[32]);
        }
        if (!eqId) return;
        const eqKey = eqId.toLowerCase().trim();
        const pdTs = getPdVal(row, 'timestamp') || cleanStr(row[1]);
        const pdNum = getPdVal(row, 'number') || getPdVal(row, 'no') || cleanStr(row[0]);
        const normTs = pdTs ? getBangkokTimestamp(pdTs) : '';
        const minKey = pdTs ? getTimestampMinuteKey(pdTs) : '';

        if (normTs && !pdRowByExactTs.has(`${eqKey}::${normTs}`)) {
          pdRowByExactTs.set(`${eqKey}::${normTs}`, rowIdx);
        }
        if (minKey && !pdRowByMinTs.has(`${eqKey}::${minKey}`)) {
          pdRowByMinTs.set(`${eqKey}::${minKey}`, rowIdx);
        }
        if (pdNum && !pdRowByNumber.has(`${eqKey}::${pdNum}`)) {
          pdRowByNumber.set(`${eqKey}::${pdNum}`, rowIdx);
        }
        const list = pdRowsByEq.get(eqKey) || [];
        list.push(rowIdx);
        pdRowsByEq.set(eqKey, list);
      });

      const getGenVal = (row: any[], headerName: string) => {
        const idx = genHeaders.findIndex((h: string) => normalizeHeader(h) === normalizeHeader(headerName));
        return idx !== -1 && idx < row.length ? cleanStr(row[idx]) : '';
      };

      const ajUpdates: { range: string; values: any[][] }[] = [];
      const rowsToAppend: any[][] = [];
      const genOccByEq = new Map<string, number>();

      genDataRows.forEach((genRow: any[], index: number) => {
        const hasContent = genRow.some(cell => cell !== undefined && cell !== null && String(cell).trim() !== '');
        if (!hasContent) return;

        const number = getGenVal(genRow, 'number') || getGenVal(genRow, 'no') || cleanStr(genRow[0]) || String(index + 1);
        const rawTs = getGenVal(genRow, 'timestamp') || getGenVal(genRow, 'date') || cleanStr(genRow[1]);
        const timestamp = rawTs ? getBangkokTimestamp(rawTs) : getBangkokTimestamp();
        const operatorName = getGenVal(genRow, 'nameofuseroradmin') || getGenVal(genRow, 'operatorname') || getGenVal(genRow, 'operator') || cleanStr(genRow[2]);

        let equipmentId = getGenVal(genRow, 'equipmentid');
        if (!equipmentId) {
          if (genRow.length > 32) equipmentId = cleanStr(genRow[32]);
          else if (genRow.length > 31) equipmentId = cleanStr(genRow[31]);
          else equipmentId = cleanStr(genRow[15]) || cleanStr(genRow[16]) || '';
        }

        const peaNumber = getGenVal(genRow, 'peanumberid') || getGenVal(genRow, 'peanumber') || cleanStr(genRow[13]) || '';
        const voltageLevel = getGenVal(genRow, 'voltagelevelkv') || getGenVal(genRow, 'voltagelevel') || cleanStr(genRow[3]) || '';
        const city = getGenVal(genRow, 'city') || getGenVal(genRow, 'province') || cleanStr(genRow[4]) || '';
        const equipmentType = getGenVal(genRow, 'equipmenttype') || cleanStr(genRow[5]) || '';
        const locationType = getGenVal(genRow, 'locationtype') || cleanStr(genRow[8]) || '';
        const substation = getGenVal(genRow, 'substation') || getGenVal(genRow, 'substationname') || cleanStr(genRow[9]) || '';

        const ajCols = [
          number,
          timestamp,
          operatorName,
          equipmentId,
          peaNumber,
          voltageLevel,
          city,
          equipmentType,
          locationType,
          substation
        ];

        const eqKey = equipmentId.toLowerCase().trim();
        const occ = genOccByEq.get(eqKey) || 0;
        genOccByEq.set(eqKey, occ + 1);

        const minKey = rawTs ? getTimestampMinuteKey(rawTs) : '';
        let matchedIdx: number | undefined = undefined;

        const exactCandidate = pdRowByExactTs.get(`${eqKey}::${timestamp}`);
        if (exactCandidate !== undefined && !usedPdIndices.has(exactCandidate)) {
          matchedIdx = exactCandidate;
        } else {
          const minCandidate = minKey ? pdRowByMinTs.get(`${eqKey}::${minKey}`) : undefined;
          if (minCandidate !== undefined && !usedPdIndices.has(minCandidate)) {
            matchedIdx = minCandidate;
          } else {
            const numCandidate = pdRowByNumber.get(`${eqKey}::${String(number).trim()}`);
            if (numCandidate !== undefined && !usedPdIndices.has(numCandidate)) {
              matchedIdx = numCandidate;
            } else {
              const eqList = pdRowsByEq.get(eqKey) || [];
              if (occ < eqList.length && !usedPdIndices.has(eqList[occ])) {
                matchedIdx = eqList[occ];
              }
            }
          }
        }

        if (matchedIdx !== undefined) {
          usedPdIndices.add(matchedIdx);
          const existingRow = pdDataRows[matchedIdx] || [];
          const existingNormTs = cleanStr(existingRow[1]) ? getTimestampMinuteKey(existingRow[1]) : '';
          const targetMinTs = getTimestampMinuteKey(timestamp);
          const needsAJUpdate =
            cleanStr(existingRow[0]) !== String(number).trim() ||
            (targetMinTs && existingNormTs !== targetMinTs) ||
            cleanStr(existingRow[2]) !== operatorName ||
            cleanStr(existingRow[3]) !== equipmentId ||
            cleanStr(existingRow[4]) !== peaNumber ||
            cleanStr(existingRow[5]) !== voltageLevel ||
            cleanStr(existingRow[6]) !== city ||
            cleanStr(existingRow[7]) !== equipmentType ||
            cleanStr(existingRow[8]) !== locationType ||
            cleanStr(existingRow[9]) !== substation;

          if (needsAJUpdate) {
            const sheetRowNumber = matchedIdx + 2;
            ajUpdates.push({
              range: `'${pdTitle}'!A${sheetRowNumber}:J${sheetRowNumber}`,
              values: [ajCols]
            });
          }
        } else {
          rowsToAppend.push(ajCols);
        }
      });

      let syncedCount = 0;
      if (ajUpdates.length > 0) {
        const CHUNK = 200;
        for (let i = 0; i < ajUpdates.length; i += CHUNK) {
          await batchUpdateSheetRows(accessToken, cleanId, ajUpdates.slice(i, i + CHUNK));
        }
        syncedCount += ajUpdates.length;
      }

      if (rowsToAppend.length > 0) {
        const CHUNK = 500;
        for (let i = 0; i < rowsToAppend.length; i += CHUNK) {
          await executeUniversalSheetAppend(accessToken, cleanId, pdTitle, rowsToAppend.slice(i, i + CHUNK));
        }
        syncedCount += rowsToAppend.length;
      }

      return {
        success: true,
        syncedRowsCount: syncedCount
      };
    } catch (err) {
      console.warn(`Error synchronizing Tab 4 from Tab 1 for spreadsheet ${cleanId}:`, err);
      return { success: false, syncedRowsCount: 0 };
    }
  });
}

// Synchronize Tab 4 Columns A-J across all 12 regional Google Sheets
export async function syncAll12SheetsTab4FromTab1(accessToken: string): Promise<{
  totalSyncedSheets: number;
  totalRowsSynced: number;
  results: Record<string, { success: boolean; rows: number }>;
}> {
  if (!accessToken) return { totalSyncedSheets: 0, totalRowsSynced: 0, results: {} };

  try {
    const masterMap = await getMasterSpreadsheetsMap(accessToken);
    const spreadsheetsByArea = masterMap.spreadsheets || {};
    const driveSheets = await listSpreadsheets(accessToken);
    const sheetMap: Record<string, string> = {};

    for (const area of PEA_AREAS) {
      if (spreadsheetsByArea[area]) {
        sheetMap[area] = spreadsheetsByArea[area];
      }
    }

    for (const file of driveSheets) {
      const match = file.name.match(/PEA\s+Cable\s+Asset\s+Database\s*[-_]?\s*(Area\s+)?([A-Za-z0-9]+)/i);
      if (match) {
        const parsedArea = (match[2] || match[1] || '').toUpperCase();
        if (PEA_AREAS.includes(parsedArea as any) && !sheetMap[parsedArea]) {
          sheetMap[parsedArea] = file.id;
        }
      }
    }

    let totalSyncedSheets = 0;
    let totalRowsSynced = 0;
    const results: Record<string, { success: boolean; rows: number }> = {};

    for (const [area, id] of Object.entries(sheetMap)) {
      const res = await syncSingleSpreadsheetTab4FromTab1(accessToken, id);
      results[area] = { success: res.success, rows: res.syncedRowsCount };
      if (res.success) {
        totalSyncedSheets++;
        totalRowsSynced += res.syncedRowsCount;
      }
    }

    return { totalSyncedSheets, totalRowsSynced, results };
  } catch (err) {
    console.warn("Error synchronizing Tab 4 across all 12 sheets:", err);
    return { totalSyncedSheets: 0, totalRowsSynced: 0, results: {} };
  }
}

// Clear example data across all 12 regional Google Sheets Tab 4
export async function clearAll12SheetsPdDiagnosticData(accessToken: string): Promise<{
  totalCleared: number;
  results: Record<string, boolean>;
}> {
  if (!accessToken) return { totalCleared: 0, results: {} };
  
  try {
    const masterMap = await getMasterSpreadsheetsMap(accessToken);
    const spreadsheetsByArea = masterMap.spreadsheets || {};
    const driveSheets = await listSpreadsheets(accessToken);
    const sheetMap: Record<string, string> = {};

    for (const area of PEA_AREAS) {
      if (spreadsheetsByArea[area]) {
        sheetMap[area] = spreadsheetsByArea[area];
      }
    }

    for (const file of driveSheets) {
      const match = file.name.match(/PEA\s+Cable\s+Asset\s+Database\s*[-_]?\s*(Area\s+)?([A-Za-z0-9]+)/i);
      if (match) {
        const parsedArea = (match[2] || match[1] || '').toUpperCase();
        if (PEA_AREAS.includes(parsedArea as any) && !sheetMap[parsedArea]) {
          sheetMap[parsedArea] = file.id;
        }
      }
    }

    let totalCleared = 0;
    const results: Record<string, boolean> = {};

    for (const [area, id] of Object.entries(sheetMap)) {
      const ok = await clearPdDiagnosticsSheetData(accessToken, id);
      results[area] = ok;
      if (ok) totalCleared++;
    }

    return { totalCleared, results };
  } catch (err) {
    console.warn("Error clearing PD Diagnostic data across sheets:", err);
    return { totalCleared: 0, results: {} };
  }
}

// Deterministically upsert a PD diagnostic row into Tab 4 (updates matching row via PUT if pre-synced, or appends full 45 columns via INSERT_ROWS)
export async function upsertPdDiagnosticRow(
  accessToken: string | null | undefined,
  spreadsheetId: string,
  rowOrData: any[] | Record<string, any>
) {
  const cleanSpreadsheetId = normalizeSpreadsheetId(spreadsheetId);
  if (!cleanSpreadsheetId) {
    throw new Error('Google Sheets write failed for "PD & Diagnostic Data": Target Spreadsheet ID is missing or empty.');
  }

  return withTab4WriteLock(cleanSpreadsheetId, async () => {
    const token = getEffectiveGoogleToken(accessToken);
    if (token) {
      await ensurePdDiagnosticsSheetExists(token, cleanSpreadsheetId, false);
    }

    const { pdTitle } = await resolveTabTitles(token, cleanSpreadsheetId);
    let pdRows: any[][] = [];

    if (token) {
      try {
        const resAll = await fetchWithBackoff(
          `https://sheets.googleapis.com/v4/spreadsheets/${cleanSpreadsheetId}/values/${encodeURIComponent(`'${pdTitle}'!A1:AZ`)}`,
          { headers: { Authorization: `Bearer ${token}` } }
        );
        if (resAll.ok) {
          const dataAll = await resAll.json();
          pdRows = dataAll?.values || [];
        }
      } catch (e) {}
    }

    if (pdRows.length === 0) {
      try {
        const proxyRes = await fetch(`/api/sheets/data?spreadsheetId=${encodeURIComponent(cleanSpreadsheetId)}`);
        if (proxyRes.ok) {
          const proxyData = await proxyRes.json();
          pdRows = proxyData?.valueRanges?.[3]?.values || [];
        }
      } catch (e) {}
    }

    const fetchedHeaders: string[] = pdRows[0] || [];
    const headers = fetchedHeaders.length >= PD_DIAGNOSTIC_HEADERS.length ? fetchedHeaders : PD_DIAGNOSTIC_HEADERS;
    const maxColLetter = getSheetColumnLetter(headers.length - 1);

    let rowValues: any[];
    if (Array.isArray(rowOrData)) {
      rowValues = rowOrData;
    } else {
      rowValues = alignRowWithHeaders(headers, rowOrData, [], 'pd');
    }

    const cleanStr = (v: any) => (v === undefined || v === null ? '' : String(v).trim());
    const targetNumber = Array.isArray(rowOrData) ? cleanStr(rowOrData[0]) : cleanStr(rowOrData.number);
    const targetRawTs = Array.isArray(rowOrData) ? cleanStr(rowOrData[1]) : cleanStr(rowOrData.timestamp);
    const targetNormTs = targetRawTs ? getBangkokTimestamp(targetRawTs) : '';
    const targetMinTs = targetRawTs ? getTimestampMinuteKey(targetRawTs) : '';
    const targetEqId = (Array.isArray(rowOrData) ? cleanStr(rowOrData[3]) : cleanStr(rowOrData.equipmentId)).toLowerCase();

    let matchedSheetRowIndex = -1;
    if (targetEqId && pdRows.length > 1) {
      const pdDataRows = pdRows.slice(1);
      const eqColIdx = headers.findIndex(h => normalizeHeader(h) === 'equipmentid');
      const resolvedEqCol = eqColIdx !== -1 ? eqColIdx : 3;

      for (let i = pdDataRows.length - 1; i >= 0; i--) {
        const row = pdDataRows[i] || [];
        const rowEq = cleanStr(row[resolvedEqCol]).toLowerCase();
        if (!rowEq || rowEq !== targetEqId) continue;

        const rowNum = cleanStr(row[0]);
        const rowRawTs = cleanStr(row[1]);
        const rowNormTs = rowRawTs ? getBangkokTimestamp(rowRawTs) : '';
        const rowMinTs = rowRawTs ? getTimestampMinuteKey(rowRawTs) : '';

        const tsMatches =
          (targetNormTs && rowNormTs && targetNormTs === rowNormTs) ||
          (targetMinTs && rowMinTs && targetMinTs === rowMinTs);
        const numMatches = Boolean(targetNumber && rowNum && rowNum === targetNumber);

        if (tsMatches || numMatches) {
          matchedSheetRowIndex = i + 2;
          break;
        }
      }
    }

    const sanitized = sanitizeRowForSheets(rowValues);
    if (matchedSheetRowIndex > 1) {
      await executeUniversalSheetUpdate(accessToken, cleanSpreadsheetId, pdTitle, matchedSheetRowIndex, [sanitized], maxColLetter);
    } else {
      await executeUniversalSheetAppend(accessToken, cleanSpreadsheetId, pdTitle, [sanitized]);
    }
  });
}

// Append new PD diagnostic row
export async function appendPdDiagnosticRow(accessToken: string | null | undefined, spreadsheetId: string, rowOrData: any[] | Record<string, any>) {
  await upsertPdDiagnosticRow(accessToken, spreadsheetId, rowOrData);
}

// Append multiple PD diagnostic rows in a SINGLE API call
export async function appendPdDiagnosticRowsBatch(accessToken: string | null | undefined, spreadsheetId: string, rowsValues: any[][]) {
  if (!rowsValues || rowsValues.length === 0) return;
  const cleanSpreadsheetId = normalizeSpreadsheetId(spreadsheetId);
  await withTab4WriteLock(cleanSpreadsheetId, async () => {
    const token = getEffectiveGoogleToken(accessToken);
    if (token) {
      await ensurePdDiagnosticsSheetExists(token, cleanSpreadsheetId, false);
    }
    const { pdTitle } = await resolveTabTitles(token, cleanSpreadsheetId);
    await executeUniversalSheetAppend(accessToken, cleanSpreadsheetId, pdTitle, rowsValues.map(sanitizeRowForSheets));
  });
}

// Update specific spreadsheet row
export async function updateSheetRow(
  accessToken: string | null | undefined,
  spreadsheetId: string,
  sheetName: string,
  rowIndex: number,
  rowValuesOrData: any[] | Record<string, any>,
  columnRange: string,
  preloadedHeaders?: string[],
  preloadedExistingRow?: any[]
) {
  const cleanSpreadsheetId = normalizeSpreadsheetId(spreadsheetId);
  let token = getEffectiveGoogleToken(accessToken);
  const lowerSheet = sheetName.toLowerCase();
  const inferredSheetType: 'general' | 'engineering' | 'visual' | 'pd' | undefined =
    (lowerSheet.includes('pd') && lowerSheet.includes('diagnostic')) || lowerSheet === 'sheet4' ? 'pd'
    : lowerSheet.includes('general') || lowerSheet === 'sheet1' ? 'general'
    : lowerSheet.includes('engineering') || lowerSheet === 'sheet2' ? 'engineering'
    : (lowerSheet.includes('visual') || lowerSheet.includes('thermal') || lowerSheet === 'sheet3') ? 'visual'
    : undefined;

  if (token && inferredSheetType === 'pd') {
    await ensurePdDiagnosticsSheetExists(token, cleanSpreadsheetId, false);
  }

  let rowValues: any[];
  let maxColLetter = columnRange.split(':')[1] || 'AI';

  if (Array.isArray(rowValuesOrData)) {
    rowValues = rowValuesOrData;
  } else {
    let headers: string[] = Array.isArray(preloadedHeaders) && preloadedHeaders.length > 0 ? [...preloadedHeaders] : [];
    if (headers.length === 0 && token) {
      try {
        const resHeaders = await fetchWithBackoff(
          `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(cleanSpreadsheetId)}/values/${encodeURIComponent(`'${sheetName}'!A1:AZ1`)}`,
          { headers: { Authorization: `Bearer ${token}` } }
        );
        if (resHeaders.ok) {
          const dataHeaders = await resHeaders.json();
          headers = dataHeaders.values?.[0] || [];
        } else if (clearExpiredGoogleTokenIf401(resHeaders.status, token)) {
          token = null;
        }
      } catch (e) {}
    }

    if (headers.length === 0) {
      if (inferredSheetType === 'pd') headers = PD_DIAGNOSTIC_HEADERS;
      else if (inferredSheetType === 'general') headers = STANDARD_GENERAL_HEADERS;
      else if (inferredSheetType === 'engineering') headers = STANDARD_ENGINEERING_HEADERS;
      else if (inferredSheetType === 'visual') headers = STANDARD_VISUAL_HEADERS;
    } else if (inferredSheetType === 'pd' && headers.length < PD_DIAGNOSTIC_HEADERS.length) {
      headers = PD_DIAGNOSTIC_HEADERS;
    } else if (inferredSheetType === 'general' && headers.length >= 33 && headers.length < STANDARD_GENERAL_HEADERS.length && normalizeHeader(headers[32]) === 'equipmentid') {
      headers = [...headers, ...STANDARD_GENERAL_HEADERS.slice(headers.length)];
    }

    rowValues = alignRowWithHeaders(headers, rowValuesOrData, preloadedExistingRow || [], inferredSheetType);

    if (headers.length > 0) {
      maxColLetter = getSheetColumnLetter(headers.length - 1);
    }
  }

  await executeUniversalSheetUpdate(token || accessToken, cleanSpreadsheetId, sheetName, rowIndex, [rowValues], maxColLetter);

  if (token && inferredSheetType === 'general') {
    syncSingleSpreadsheetTab4FromTab1(token, cleanSpreadsheetId).catch(err => {
      console.warn(`[Auto-Link Tab 4] Post-update sync notice for spreadsheet ${cleanSpreadsheetId}:`, err);
    });
  }
}

// Batch update multiple rows/ranges on a single spreadsheet in a single API call
export async function batchUpdateSheetRows(
  accessToken: string | null | undefined,
  spreadsheetId: string,
  updates: { range: string; values: any[][] }[]
) {
  if (updates.length === 0) return;
  const sanitizedUpdates = updates.map(u => ({
    range: u.range,
    values: (u.values || []).map(sanitizeRowForSheets)
  }));
  let token = getEffectiveGoogleToken(accessToken);
  const cleanSpreadsheetId = normalizeSpreadsheetId(spreadsheetId);

  // 1. Direct API if token exists
  if (token) {
    try {
      const body = {
        valueInputOption: 'USER_ENTERED',
        data: sanitizedUpdates.map(u => ({
          range: u.range,
          majorDimension: 'ROWS',
          values: u.values
        }))
      };

      const res = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(cleanSpreadsheetId)}/values:batchUpdate`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(body)
      });

      if (res.ok) return;
      const errJson = await res.json().catch(() => ({}));
      if (clearExpiredGoogleTokenIf401(res.status, token)) {
        token = null;
      }
      console.warn(`Direct batch update returned HTTP ${res.status} (${errJson?.error?.message || ''}), falling back to server proxy / per-row update...`);
    } catch (e) {
      console.warn('Direct batch update network error, falling back to proxy:', e);
    }
  }

  // 2. Server proxy fallback
  try {
    const authHeaders = await getAuthHeadersForApi().catch(() => ({} as Record<string, string>));
    const proxyRes = await fetch('/api/sheets/batch-update', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders
      },
      body: JSON.stringify({
        spreadsheetId: normalizeSpreadsheetId(spreadsheetId),
        updates: sanitizedUpdates,
        token: token || undefined,
        userEmail: authHeaders['x-pea-user-email'] || undefined
      })
    });
    const rawText = await proxyRes.text().catch(() => '');
    let proxyData: any = {};
    try {
      proxyData = rawText ? JSON.parse(rawText) : {};
    } catch (e) {
      proxyData = {};
    }
    if (proxyRes.ok && proxyData.success) {
      return;
    }
    console.warn(`[Batch Update Proxy Notice] Server proxy returned (${proxyRes.status}): ${proxyData.error || 'Unavailable'}. Executing robust row-by-row update fallback...`);
  } catch (proxyErr: any) {
    console.warn(`[Batch Update Exception] Proxy call error: ${proxyErr.message}. Executing row-by-row fallback...`);
  }

  // 3. Robust Per-Row Fallback: update each range individually with auto-retry
  let failCount = 0;
  let lastError = '';
  for (const upd of updates) {
    try {
      // Parse sheetName and rowIndex from range like "'General Information'!A2:AH2"
      const match = upd.range.match(/^(?:'([^']+)'|([^!]+))!A(\d+):([A-Z]+)(\d+)?/i);
      const sheetName = match ? (match[1] || match[2] || 'General Information') : 'General Information';
      const rowIndex = match ? parseInt(match[3], 10) : 2;
      const maxCol = match ? (match[4] || 'AI') : 'AI';

      await executeUniversalSheetUpdate(
        accessToken,
        spreadsheetId,
        sheetName,
        rowIndex,
        upd.values,
        maxCol
      );
    } catch (rowErr: any) {
      failCount++;
      lastError = rowErr.message || 'Row update failed';
      console.warn(`[Per-Row Fallback Notice] Failed on range ${upd.range}:`, rowErr);
    }
  }

  if (failCount === updates.length && updates.length > 0) {
    throw new Error(`Failed to batch update spreadsheet ${spreadsheetId}: ${lastError}`);
  }
}

export interface ResolvedSheetRowIndices {
  genRowIndex: number;
  engRowIndex: number;
  visRowIndex: number;
  pdRowIndex: number;
  fetchSucceeded: boolean;
  genTitle: string;
  engTitle: string;
  visTitle: string;
  pdTitle: string;
  genHeaders: string[];
  engHeaders: string[];
  visHeaders: string[];
  pdHeaders: string[];
  genExistingRow: any[];
  engExistingRow: any[];
  visExistingRow: any[];
  genRowNumber?: any;
  engRowNumber?: any;
  visRowNumber?: any;
}

// Fetch row mappings for an equipmentId (optionally narrowed by timestamp / recordNumber) to support overwrite edits
export async function fetchSheetsRowIndices(
  accessToken: string | null | undefined,
  spreadsheetId: string,
  equipmentId: string,
  recordNumber?: number,
  recordTimestamp?: string
): Promise<ResolvedSheetRowIndices> {
  const cleanSpreadsheetId = normalizeSpreadsheetId(spreadsheetId);
  let token = getEffectiveGoogleToken(accessToken);

  let genTitle = 'General Information';
  let engTitle = 'Engineering Information';
  let visTitle = 'Visual & Thermal Images';
  let pdTitle = 'PD & Diagnostic Data';

  let genRows: any[][] = [];
  let engRows: any[][] = [];
  let visRows: any[][] = [];
  let pdRows: any[][] = [];
  let directSucceeded = false;

  // 1. Try Direct Google Sheets API dynamically using actual tab titles present in the spreadsheet
  if (token && cleanSpreadsheetId) {
    try {
      const metaRes = await fetchWithRetry(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(cleanSpreadsheetId)}?fields=properties.title,sheets.properties`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (metaRes.ok) {
        const meta = await metaRes.json();
        const sheetsMeta: any[] = meta.sheets || [];
        const genSheet = sheetsMeta.find((s: any) => /general/i.test(s.properties?.title || '') || (s.properties?.title || '').toLowerCase() === 'sheet1') || sheetsMeta[0];
        const engSheet = sheetsMeta.find((s: any) => /engineering/i.test(s.properties?.title || '') || (s.properties?.title || '').toLowerCase() === 'sheet2') || (sheetsMeta.length > 1 ? sheetsMeta[1] : null);
        const visSheet = sheetsMeta.find((s: any) => /(visual|thermal|image)/i.test(s.properties?.title || '') || (s.properties?.title || '').toLowerCase() === 'sheet3') || (sheetsMeta.length > 2 ? sheetsMeta[2] : null);
        const pdSheet = sheetsMeta.find((s: any) => /(pd|diagnostic)/i.test(s.properties?.title || '') || (s.properties?.title || '').toLowerCase() === 'sheet4');

        if (genSheet?.properties?.title) genTitle = genSheet.properties.title;
        if (engSheet?.properties?.title) engTitle = engSheet.properties.title;
        if (visSheet?.properties?.title) visTitle = visSheet.properties.title;
        if (pdSheet?.properties?.title) pdTitle = pdSheet.properties.title;

        const rangesToFetch: string[] = [`'${genTitle}'!A1:AZ`];
        const rangeIdx: { gen: number; eng?: number; vis?: number; pd?: number } = { gen: 0 };
        if (engSheet?.properties?.title) {
          rangeIdx.eng = rangesToFetch.length;
          rangesToFetch.push(`'${engTitle}'!A1:AZ`);
        }
        if (visSheet?.properties?.title) {
          rangeIdx.vis = rangesToFetch.length;
          rangesToFetch.push(`'${visTitle}'!A1:AZ`);
        }
        if (pdSheet?.properties?.title) {
          rangeIdx.pd = rangesToFetch.length;
          rangesToFetch.push(`'${pdTitle}'!A1:AZ`);
        }

        const res = await fetchWithRetry(
          `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(cleanSpreadsheetId)}/values:batchGet?${rangesToFetch.map(r => `ranges=${encodeURIComponent(r)}`).join('&')}`,
          { headers: { Authorization: `Bearer ${token}` } }
        );
        if (res.ok) {
          const data = await res.json();
          const valueRanges = data.valueRanges || [];
          genRows = valueRanges[rangeIdx.gen]?.values || [];
          engRows = rangeIdx.eng !== undefined ? (valueRanges[rangeIdx.eng]?.values || []) : [];
          visRows = rangeIdx.vis !== undefined ? (valueRanges[rangeIdx.vis]?.values || []) : [];
          pdRows = rangeIdx.pd !== undefined ? (valueRanges[rangeIdx.pd]?.values || []) : [];
          directSucceeded = true;
        } else if (clearExpiredGoogleTokenIf401(res.status, token)) {
          token = null;
        }
      } else {
        if (clearExpiredGoogleTokenIf401(metaRes.status, token)) {
          token = null;
        }
      }
    } catch (e) {
      console.warn('Direct fetchSheetsRowIndices failed, falling back to server Sheets resolver:', e);
    }
  }

  // 2. Live Server-Side Sheets v4 Row Resolver (handles Admin delegated token / Service Account cleanly without GViz CSV staleness)
  if (!directSucceeded && cleanSpreadsheetId) {
    try {
      const authHeaders = await getAuthHeadersForApi().catch(() => ({} as Record<string, string>));
      const resolveRes = await fetch('/api/sheets/resolve-row-indices', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders
        },
        body: JSON.stringify({
          spreadsheetId: cleanSpreadsheetId,
          equipmentId,
          recordNumber,
          recordTimestamp,
          token: token || undefined,
          userEmail: authHeaders['x-pea-user-email'] || undefined
        })
      });
      if (resolveRes.ok) {
        const resolved = await resolveRes.json().catch(() => null);
        if (resolved?.success) {
          return {
            genRowIndex: typeof resolved.genRowIndex === 'number' ? resolved.genRowIndex : -1,
            engRowIndex: typeof resolved.engRowIndex === 'number' ? resolved.engRowIndex : -1,
            visRowIndex: typeof resolved.visRowIndex === 'number' ? resolved.visRowIndex : -1,
            pdRowIndex: typeof resolved.pdRowIndex === 'number' ? resolved.pdRowIndex : -1,
            fetchSucceeded: true,
            genTitle: resolved.genTitle || genTitle,
            engTitle: resolved.engTitle || engTitle,
            visTitle: resolved.visTitle || visTitle,
            pdTitle: resolved.pdTitle || pdTitle,
            genHeaders: resolved.genHeaders || [],
            engHeaders: resolved.engHeaders || [],
            visHeaders: resolved.visHeaders || [],
            pdHeaders: resolved.pdHeaders || [],
            genExistingRow: resolved.genExistingRow || [],
            engExistingRow: resolved.engExistingRow || [],
            visExistingRow: resolved.visExistingRow || [],
            genRowNumber: resolved.genRowNumber,
            engRowNumber: resolved.engRowNumber,
            visRowNumber: resolved.visRowNumber
          };
        }
      }
    } catch (e) {
      console.warn('Server /api/sheets/resolve-row-indices fallback notice:', e);
    }
  }

  // 3. Fallback to /api/sheets/data proxy if both direct & server resolver were unavailable
  let proxySucceeded = false;
  if (!directSucceeded && cleanSpreadsheetId) {
    try {
      const proxyRes = await fetch(`/api/sheets/data?spreadsheetId=${encodeURIComponent(cleanSpreadsheetId)}&_t=${Date.now()}`);
      if (proxyRes.ok) {
        const proxyData = await proxyRes.json();
        if (proxyData.success && Array.isArray(proxyData.valueRanges)) {
          genRows = proxyData.valueRanges[0]?.values || [];
          engRows = proxyData.valueRanges[1]?.values || [];
          visRows = proxyData.valueRanges[2]?.values || [];
          pdRows = proxyData.valueRanges[3]?.values || [];
          if (genRows.length > 0 || engRows.length > 0) {
            proxySucceeded = true;
          }
        }
      }
    } catch (e) {
      console.error('Failed to fetch spreadsheet rows via proxy for index resolution:', e);
    }
  }

  const genHeaders = genRows[0] || [];
  const engHeaders = engRows[0] || [];
  const visHeaders = visRows[0] || [];
  const pdHeaders = pdRows[0] || [];

  const genDataRows = genRows.slice(1);
  const engDataRows = engRows.slice(1);
  const visDataRows = visRows.slice(1);
  const pdDataRows = pdRows.slice(1);

  const cleanStr = (val: any) => (val === undefined || val === null) ? '' : String(val).trim();
  const searchId = cleanStr(equipmentId).toLowerCase();

  const getColIdxOfEqId = (headers: string[]) => headers.findIndex(h => normalizeHeader(h) === 'equipmentid');
  const genEqIdIdx = getColIdxOfEqId(genHeaders);
  const engEqIdIdx = getColIdxOfEqId(engHeaders);
  const visEqIdIdx = getColIdxOfEqId(visHeaders);
  const pdEqIdIdx = getColIdxOfEqId(pdHeaders);

  const targetNormTs = recordTimestamp ? getBangkokTimestamp(recordTimestamp) : '';
  const targetMinKey = recordTimestamp ? getTimestampMinuteKey(recordTimestamp) : '';
  const matchesTimestamp = (row: any[]) => {
    if (!targetNormTs || !row?.[1]) return false;
    const rowNormTs = getBangkokTimestamp(row[1]);
    if (rowNormTs === targetNormTs) return true;
    const rowMinKey = getTimestampMinuteKey(row[1]);
    return Boolean(targetMinKey && rowMinKey && rowMinKey === targetMinKey);
  };

  const findLastMatchingIndex = (rows: any[][], predicate: (row: any[]) => boolean): number => {
    for (let i = rows.length - 1; i >= 0; i--) {
      if (predicate(rows[i])) return i;
    }
    return -1;
  };

  const resolveTabMatch = (
    rows: any[][],
    matchesEq: (row: any[]) => boolean
  ) => {
    // Strictly require matchesEq(row) on every strategy so another asset's row is never overwritten
    let idx = -1;
    if (targetNormTs) {
      idx = findLastMatchingIndex(rows, row => matchesEq(row) && matchesTimestamp(row));
    }
    if (idx === -1 && recordNumber !== undefined && recordNumber !== null && !isNaN(Number(recordNumber))) {
      const targetNum = Number(recordNumber);
      idx = findLastMatchingIndex(rows, row => matchesEq(row) && parseInt(String(row?.[0] || ''), 10) === targetNum);
    }
    if (idx === -1) {
      idx = findLastMatchingIndex(rows, matchesEq);
    }
    const existingRow = idx !== -1 ? rows[idx] : [];
    const rowNumber = existingRow.length > 0 && cleanStr(existingRow[0]) !== '' ? existingRow[0] : undefined;
    return {
      rowIndex: idx !== -1 ? idx + 2 : -1,
      existingRow,
      rowNumber
    };
  };

  const matchesGenEq = (row: any[]) => {
    if (!Array.isArray(row)) return false;
    if (genEqIdIdx !== -1 && row.length > genEqIdIdx && cleanStr(row[genEqIdIdx]).toLowerCase() === searchId) return true;
    if (row.length > 32 && cleanStr(row[32]).toLowerCase() === searchId) return true;
    if (row.length > 31 && cleanStr(row[31]).toLowerCase() === searchId) return true;
    return false;
  };
  const engTargetIdx = engEqIdIdx !== -1 ? engEqIdIdx : 3;
  const matchesEngEq = (row: any[]) => Array.isArray(row) && row.length > engTargetIdx && cleanStr(row[engTargetIdx]).toLowerCase() === searchId;
  const visTargetIdx = visEqIdIdx !== -1 ? visEqIdIdx : 3;
  const matchesVisEq = (row: any[]) => Array.isArray(row) && row.length > visTargetIdx && cleanStr(row[visTargetIdx]).toLowerCase() === searchId;
  const pdTargetIdx = pdEqIdIdx !== -1 ? pdEqIdIdx : 3;
  const matchesPdEq = (row: any[]) => Array.isArray(row) && row.length > pdTargetIdx && cleanStr(row[pdTargetIdx]).toLowerCase() === searchId;

  const genMatch = resolveTabMatch(genDataRows, matchesGenEq);
  const engMatch = resolveTabMatch(engDataRows, matchesEngEq);
  const visMatch = resolveTabMatch(visDataRows, matchesVisEq);
  const pdMatch = resolveTabMatch(pdDataRows, matchesPdEq);

  return {
    genRowIndex: genMatch.rowIndex,
    engRowIndex: engMatch.rowIndex,
    visRowIndex: visMatch.rowIndex,
    pdRowIndex: pdMatch.rowIndex,
    fetchSucceeded: directSucceeded || proxySucceeded,
    genTitle,
    engTitle,
    visTitle,
    pdTitle,
    genHeaders,
    engHeaders,
    visHeaders,
    pdHeaders,
    genExistingRow: genMatch.existingRow,
    engExistingRow: engMatch.existingRow,
    visExistingRow: visMatch.existingRow,
    genRowNumber: genMatch.rowNumber,
    engRowNumber: engMatch.rowNumber,
    visRowNumber: visMatch.rowNumber
  };
}

/**
 * Scans an existing Google Sheet file and converts any unformatted or ISO UTC timestamps
 * across all sheets into Bangkok, Hanoi, Jakarta (UTC+7) timezone format ("YYYY-MM-DD HH:mm:ss").
 * Performs batch updates to update the spreadsheet in place.
 */
export async function convertExistingSheetTimestampsToUTC7(accessToken: string, spreadsheetId: string): Promise<number> {
  if (!accessToken || !spreadsheetId) return 0;
  let convertedCount = 0;
  const sheetsToProcess = [
    'General Information',
    'Engineering Information',
    'Visual & Thermal Images'
  ];

  try {
    const ranges = sheetsToProcess.map(s => `'${s}'!A1:B`);
    const res = await fetchWithRetry(
      `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchGet?${ranges.map(r => `ranges=${encodeURIComponent(r)}`).join('&')}`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );

    if (!res.ok) return 0;
    const data = await res.json();
    const valueRanges = data.valueRanges || [];
    const updates: { range: string; values: any[][] }[] = [];

    valueRanges.forEach((rangeData: any, idx: number) => {
      const sheetName = sheetsToProcess[idx];
      const rows: any[][] = rangeData.values || [];
      if (rows.length <= 1) return; // Only header row or empty

      const headers = rows[0] || [];
      let tsColIdx = headers.findIndex((h: string) => {
        const norm = normalizeHeader(h);
        return norm === 'timestamp' || norm === 'date' || norm === 'time';
      });
      if (tsColIdx === -1) tsColIdx = 1; // Fallback to Column B

      const getColLetter = (colIdx: number) => String.fromCharCode(65 + colIdx);
      const colLetter = getColLetter(tsColIdx);

      rows.slice(1).forEach((row: any[], rowIdx: number) => {
        const currentTs = row[tsColIdx] ? String(row[tsColIdx]).trim() : '';
        if (currentTs) {
          const convertedTs = getBangkokTimestamp(currentTs);
          // If the timestamp changed (e.g. from ISO UTC string to Bangkok UTC+7 string), stage for batch update
          if (convertedTs !== currentTs) {
            const actualRowNumber = rowIdx + 2;
            updates.push({
              range: `'${sheetName}'!${colLetter}${actualRowNumber}`,
              values: [[convertedTs]]
            });
            convertedCount++;
          }
        }
      });
    });

    if (updates.length > 0) {
      await batchUpdateSheetRows(accessToken, spreadsheetId, updates);
      console.log(`Converted ${convertedCount} timestamp(s) in spreadsheet ${spreadsheetId} to Bangkok (UTC+7) time.`);
    }
  } catch (err) {
    console.warn("Error converting existing spreadsheet timestamps to UTC+7:", err);
  }

  return convertedCount;
}

/**
 * Scans an existing Google Sheet file and migrates all equipment IDs
 * across all 3 sheets ('General Information', 'Engineering Information', 'Visual & Thermal Images')
/**
 * Migrates Equipment IDs (Column AG / column index 32) in a given Google Sheet
 * to strictly conform to the latest PEA Equipment ID format:
 * "{AREA}-{VOLTAGE}{LOC_TYPE}{EQ_TYPE}-{YEAR}-{CITY_ABBR}#{RUNNING_NO}-{PEA_6DIGITS}"
 * (e.g., "C1-115TLTM-2020-AYU#00001-550009")
 */
export async function migrateExistingSheetEquipmentIds(
  accessToken: string,
  spreadsheetId: string,
  explicitArea?: string
): Promise<{ updatedCount: number; areaCode: string }> {
  if (!accessToken || !spreadsheetId) return { updatedCount: 0, areaCode: '' };
  let updatedCount = 0;
  let areaCode = (explicitArea || '').trim().toUpperCase();

  try {
    let title = '';
    try {
      const metaRes = await fetchWithRetry(`https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}?fields=properties.title`, {
        headers: { Authorization: `Bearer ${accessToken}` }
      });
      if (metaRes.ok) {
        const meta = await metaRes.json();
        title = meta.properties?.title || '';
        if (!areaCode) {
          const match = title.match(/PEA\s+Cable\s+Asset\s+Database\s*[-_]?\s*(Area\s+)?([A-Za-z0-9]+)/i) ||
                        title.match(/([A-Z]{1,2}\d{1})/i);
          if (match) {
            const found = (match[2] || match[1] || '').trim().toUpperCase();
            if (PEA_AREAS.includes(found as any)) {
              areaCode = found;
            }
          }
        }
      }
    } catch (err) {
      console.warn("Title fetch failed for migration area code:", err);
    }

    const ranges = [
      "'General Information'!A1:AZ",
      "'Engineering Information'!A1:AZ",
      "'Visual & Thermal Images'!A1:AZ"
    ];

    const res = await fetchWithRetry(
      `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchGet?${ranges.map(r => `ranges=${encodeURIComponent(r)}`).join('&')}`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );

    if (!res.ok) return { updatedCount: 0, areaCode };
    const data = await res.json();
    const valueRanges = data.valueRanges || [];

    const genRows = valueRanges[0]?.values || [];
    const engRows = valueRanges[1]?.values || [];
    const visRows = valueRanges[2]?.values || [];

    if (genRows.length <= 1) return { updatedCount: 0, areaCode };

    const genHeaders = genRows[0] || [];
    const engHeaders = engRows[0] || [];
    const visHeaders = visRows[0] || [];

    const cleanStr = (val: any) => (val === undefined || val === null) ? '' : String(val).trim();

    const findColIdx = (headers: string[], names: string[], fallbackIdx: number) => {
      const idx = headers.findIndex((h: string) => {
        const norm = normalizeHeader(h);
        return names.includes(norm);
      });
      return idx !== -1 ? idx : fallbackIdx;
    };

    const genEqIdIdx = findColIdx(genHeaders, ['equipmentid'], 32);
    const engEqIdIdx = findColIdx(engHeaders, ['equipmentid'], 3);
    const visEqIdIdx = findColIdx(visHeaders, ['equipmentid'], 3);

    const voltageIdx = findColIdx(genHeaders, ['voltagelevelkv', 'voltagelevel', 'voltage'], 3);
    const cityIdx = findColIdx(genHeaders, ['city', 'province'], 4);
    const eqTypeIdx = findColIdx(genHeaders, ['equipmenttype'], 5);
    const locTypeIdx = findColIdx(genHeaders, ['locationtype'], 8);
    const yearIdx = findColIdx(genHeaders, ['yearofregistration', 'registrationyear'], 12);
    const peaIdx = findColIdx(genHeaders, ['peanumberid', 'peanumber'], 13);

    // If areaCode is still empty, deduce from city in first valid row
    if (!areaCode) {
      for (const row of genRows.slice(1)) {
        const c = cityIdx < row.length ? cleanStr(row[cityIdx]) : '';
        const deduced = getAreaFromCity(c);
        if (deduced) {
          areaCode = deduced;
          break;
        }
      }
    }
    if (!areaCode || areaCode === 'ALL') areaCode = 'S2';

    const eqIdMap: Record<string, string> = {};
    const cityCounters: Record<string, number> = {};

    genRows.slice(1).forEach((row: any[]) => {
      let oldEqId = genEqIdIdx < row.length ? cleanStr(row[genEqIdIdx]) : '';
      if (!oldEqId && row.length > 31) oldEqId = cleanStr(row[31]);
      if (!oldEqId && row.length > 15) oldEqId = cleanStr(row[15]);

      const voltage = voltageIdx < row.length ? cleanStr(row[voltageIdx]) : '115';
      const city = cityIdx < row.length ? cleanStr(row[cityIdx]) : 'Trat';
      const eqType = eqTypeIdx < row.length ? cleanStr(row[eqTypeIdx]) : 'Underground Cable';
      const locType = locTypeIdx < row.length ? cleanStr(row[locTypeIdx]) : 'Transmission line';
      const year = yearIdx < row.length ? cleanStr(row[yearIdx]) : '2020';
      const peaNumber = peaIdx < row.length ? cleanStr(row[peaIdx]) : '';

      // Deduce row-specific area code if city explicitly maps to another area
      const rowArea = getAreaFromCity(city) || areaCode;

      const condParams = { area: rowArea, voltage, year, locationType: locType, equipmentType: eqType, city };
      const prefix = getEquipmentConditionPrefix(condParams);

      let cityIndex: number;
      const existingMatch = oldEqId ? oldEqId.match(new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}#(\\d{1,5})`, 'i')) : null;

      if (existingMatch && existingMatch[1]) {
        cityIndex = parseInt(existingMatch[1], 10);
        if (cityCounters[prefix] === undefined || cityIndex > cityCounters[prefix]) {
          cityCounters[prefix] = cityIndex;
        }
      } else {
        if (cityCounters[prefix] === undefined) {
          cityCounters[prefix] = 0;
        }
        cityCounters[prefix] += 1;
        cityIndex = cityCounters[prefix];
      }

      const newEqId = generateEquipmentId({
        ...condParams,
        cityIndex,
        peaNumber
      });

      let key = oldEqId;
      if (!key) {
        key = `${city}_${eqType}_${peaNumber || row[0]}`;
      }

      eqIdMap[key] = newEqId;
      if (oldEqId) {
        eqIdMap[oldEqId] = newEqId;
      }
    });

    const getColLetter = (colIdx: number) => {
      if (colIdx < 26) return String.fromCharCode(65 + colIdx);
      const first = String.fromCharCode(65 + Math.floor(colIdx / 26) - 1);
      const second = String.fromCharCode(65 + (colIdx % 26));
      return `${first}${second}`;
    };

    const updates: { range: string; values: any[][] }[] = [];

    // Ensure Column AG header is set to "Equipment ID"
    if (!genHeaders[genEqIdIdx] || normalizeHeader(genHeaders[genEqIdIdx]) !== 'equipmentid') {
      const letter = getColLetter(genEqIdIdx);
      updates.push({
        range: `'General Information'!${letter}1`,
        values: [['Equipment ID']]
      });
    }

    // 1. General Information updates
    const genLetter = getColLetter(genEqIdIdx);
    genRows.slice(1).forEach((row: any[], rIdx: number) => {
      const rowNum = rIdx + 2;
      let oldEqId = genEqIdIdx < row.length ? cleanStr(row[genEqIdIdx]) : '';
      if (!oldEqId && row.length > 31) oldEqId = cleanStr(row[31]);
      if (!oldEqId && row.length > 15) oldEqId = cleanStr(row[15]);

      const city = cityIdx < row.length ? cleanStr(row[cityIdx]) : 'Trat';
      const eqType = eqTypeIdx < row.length ? cleanStr(row[eqTypeIdx]) : 'Underground Cable';
      const peaNumber = peaIdx < row.length ? cleanStr(row[peaIdx]) : '';

      let key = oldEqId;
      if (!key) key = `${city}_${eqType}_${peaNumber || row[0]}`;

      const targetEqId = eqIdMap[key] || eqIdMap[oldEqId];
      if (targetEqId && oldEqId !== targetEqId) {
        updates.push({
          range: `'General Information'!${genLetter}${rowNum}`,
          values: [[targetEqId]]
        });
        updatedCount++;
      }
    });

    // 2. Engineering Information updates
    const engLetter = getColLetter(engEqIdIdx);
    engRows.slice(1).forEach((row: any[], rIdx: number) => {
      const rowNum = rIdx + 2;
      const oldEqId = engEqIdIdx < row.length ? cleanStr(row[engEqIdIdx]) : (row.length > 3 ? cleanStr(row[3]) : '');
      const targetEqId = eqIdMap[oldEqId];
      if (targetEqId && oldEqId !== targetEqId) {
        updates.push({
          range: `'Engineering Information'!${engLetter}${rowNum}`,
          values: [[targetEqId]]
        });
        updatedCount++;
      }
    });

    // 3. Visual & Thermal Images updates
    const visLetter = getColLetter(visEqIdIdx);
    visRows.slice(1).forEach((row: any[], rIdx: number) => {
      const rowNum = rIdx + 2;
      const oldEqId = visEqIdIdx < row.length ? cleanStr(row[visEqIdIdx]) : (row.length > 3 ? cleanStr(row[3]) : '');
      const targetEqId = eqIdMap[oldEqId];
      if (targetEqId && oldEqId !== targetEqId) {
        updates.push({
          range: `'Visual & Thermal Images'!${visLetter}${rowNum}`,
          values: [[targetEqId]]
        });
        updatedCount++;
      }
    });

    if (updates.length > 0) {
      await batchUpdateSheetRows(accessToken, spreadsheetId, updates);
      console.log(`[Equipment ID Migration] Updated ${updatedCount} cell(s) in spreadsheet ${spreadsheetId} (${areaCode}).`);
    }
  } catch (err) {
    console.warn("Error migrating spreadsheet equipment IDs:", err);
  }

  return { updatedCount, areaCode };
}

/**
 * Scans ALL 12 PEA Google Sheet files in Google Drive, checks column AG "Equipment ID"
 * on General Information (and corresponding Equipment IDs on Engineering Information and Visual Images),
 * verifies whether Equipment IDs match the area rules, and updates all mismatched Equipment IDs.
 */
export async function migrateAll12GoogleSheetsEquipmentIds(accessToken: string): Promise<{
  totalSpreadsheets: number;
  totalUpdates: number;
  areaBreakdown: Record<string, number>;
}> {
  if (!accessToken) return { totalSpreadsheets: 0, totalUpdates: 0, areaBreakdown: {} };

  console.log("Starting batch Equipment ID migration across all 12 PEA Google Sheets...");

  const masterMap = await getMasterSpreadsheetsMap(accessToken);
  const spreadsheetsByArea = masterMap.spreadsheets || {};

  let totalUpdates = 0;
  let totalSpreadsheets = 0;
  const areaBreakdown: Record<string, number> = {};

  // Process all mapped area spreadsheets
  for (const [area, spreadsheetId] of Object.entries(spreadsheetsByArea)) {
    if (!spreadsheetId) continue;
    try {
      const result = await migrateExistingSheetEquipmentIds(accessToken, spreadsheetId, area);
      totalSpreadsheets++;
      totalUpdates += result.updatedCount;
      if (result.updatedCount > 0) {
        areaBreakdown[area] = (areaBreakdown[area] || 0) + result.updatedCount;
      }
    } catch (err) {
      console.warn(`Error migrating Equipment IDs for Area ${area} (${spreadsheetId}):`, err);
    }
  }

  // Also search Drive for any other sheets containing "PEA Cable Asset Database"
  try {
    const list = await listSpreadsheets(accessToken);
    for (const file of list) {
      const alreadyProcessed = Object.values(spreadsheetsByArea).includes(file.id);
      if (!alreadyProcessed) {
        const match = file.name.match(/PEA\s+Cable\s+Asset\s+Database\s*[-_]?\s*(Area\s+)?([A-Za-z0-9]+)/i);
        const areaStr = match ? match[2] || match[1] : '';
        const result = await migrateExistingSheetEquipmentIds(accessToken, file.id, areaStr);
        totalSpreadsheets++;
        totalUpdates += result.updatedCount;
        if (result.areaCode && result.updatedCount > 0) {
          areaBreakdown[result.areaCode] = (areaBreakdown[result.areaCode] || 0) + result.updatedCount;
        }
      }
    }
  } catch (err) {
    console.warn("Drive search for remaining spreadsheets failed:", err);
  }

  console.log(`[Batch Equipment ID Migration Completed] Checked ${totalSpreadsheets} spreadsheets, updated ${totalUpdates} cell(s). Breakdown:`, areaBreakdown);

  return {
    totalSpreadsheets,
    totalUpdates,
    areaBreakdown
  };
}

export interface ColumnMRemovalSheetResult {
  spreadsheetId: string;
  title: string;
  status: 'removed' | 'already_clean' | 'error';
  removedColumnIndex?: number;
  message?: string;
}

/**
 * Removes legacy Column M ("Tan delta amplitude") from Tab 2 ("Engineering Information")
 * across all 12 regional Google Sheets files safely (verifying header match before deleting dimension).
 */
export async function removeColumnMFromAll12EngineeringSheets(
  accessToken?: string | null,
  knownSpreadsheetIds: string[] = []
): Promise<{
  totalChecked: number;
  removedCount: number;
  alreadyCleanCount: number;
  failedCount: number;
  results: ColumnMRemovalSheetResult[];
}> {
  const token = getEffectiveGoogleToken(accessToken);
  const candidateIds = new Set<string>(
    knownSpreadsheetIds.map(id => (id || '').trim()).filter(Boolean)
  );

  if (token) {
    try {
      const masterMap = await getMasterSpreadsheetsMap(token);
      Object.values(masterMap.spreadsheets || {}).forEach(id => {
        if (id && id.trim()) candidateIds.add(id.trim());
      });
    } catch (e) {
      console.warn('Could not read master spreadsheets map during Col M removal:', e);
    }

    try {
      const driveList = await listSpreadsheets(token);
      driveList.forEach(f => {
        if (f.id && /PEA\s+Cable\s+Asset\s+Database/i.test(f.name)) {
          candidateIds.add(f.id.trim());
        }
      });
    } catch (e) {
      console.warn('Could not list Drive spreadsheets during Col M removal:', e);
    }
  }

  // 1. Primary path: server-side proxy (supports Admin delegated token & Service Account + Firestore discovery of all 12 sheets)
  try {
    const authHeaders = await getAuthHeadersForApi().catch(() => ({} as Record<string, string>));
    const res = await fetch('/api/sheets/remove-engineering-col-m', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders
      },
      body: JSON.stringify({
        spreadsheetIds: Array.from(candidateIds),
        token: token || undefined,
        userEmail: authHeaders['x-pea-user-email'] || undefined
      })
    });

    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.success) {
      return {
        totalChecked: data.totalChecked ?? 0,
        removedCount: data.removedCount ?? 0,
        alreadyCleanCount: data.alreadyCleanCount ?? 0,
        failedCount: data.failedCount ?? 0,
        results: Array.isArray(data.results) ? data.results : []
      };
    }

    if (res.status === 403 || res.status === 401) {
      throw new Error(data?.error || 'Admin authorization required to modify regional spreadsheet columns.');
    }
    if (!token) {
      throw new Error(data?.error || `Server returned HTTP ${res.status} while removing Column M.`);
    }
  } catch (proxyErr: any) {
    if (!token) {
      throw proxyErr;
    }
    console.warn('Server Col M removal fallback to direct Sheets API:', proxyErr?.message);
  }

  // 2. Direct client Google Sheets API fallback when browser Google OAuth token is present
  if (!token) {
    throw new Error('No active Google OAuth token or Admin session available.');
  }

  const results: ColumnMRemovalSheetResult[] = [];
  for (const spId of Array.from(candidateIds)) {
    let spTitle = spId;
    try {
      const metaRes = await fetchWithBackoff(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spId)}?fields=properties.title,sheets.properties`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (!metaRes.ok) {
        const errData = await metaRes.json().catch(() => ({}));
        results.push({
          spreadsheetId: spId,
          title: spTitle,
          status: 'error',
          message: errData?.error?.message || `HTTP ${metaRes.status}`
        });
        continue;
      }

      const meta = await metaRes.json();
      spTitle = meta?.properties?.title || spId;
      const sheets = meta?.sheets || [];
      const engSheet = sheets.find((s: any) => {
        const t = (s?.properties?.title || '').toLowerCase().trim();
        return t.includes('engineering') || t === 'sheet2';
      });

      if (!engSheet?.properties) {
        results.push({
          spreadsheetId: spId,
          title: spTitle,
          status: 'error',
          message: 'Engineering Information tab not found'
        });
        continue;
      }

      const engTitle = engSheet.properties.title;
      const engSheetId = engSheet.properties.sheetId;

      const hdrRes = await fetchWithBackoff(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spId)}/values/${encodeURIComponent(`'${engTitle}'!A1:AZ1`)}`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      const hdrData = await hdrRes.json().catch(() => ({}));
      const headers: string[] = hdrData?.values?.[0] || [];
      const colIdx = headers.findIndex(h => normalizeHeader(h) === 'tandeltaamplitude');

      if (colIdx === -1) {
        results.push({
          spreadsheetId: spId,
          title: spTitle,
          status: 'already_clean',
          message: 'Column "Tan delta amplitude" already absent'
        });
        continue;
      }

      const delRes = await fetchWithBackoff(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spId)}:batchUpdate`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            requests: [
              {
                deleteDimension: {
                  range: {
                    sheetId: engSheetId,
                    dimension: 'COLUMNS',
                    startIndex: colIdx,
                    endIndex: colIdx + 1
                  }
                }
              }
            ]
          })
        }
      );

      if (!delRes.ok) {
        const delErr = await delRes.json().catch(() => ({}));
        results.push({
          spreadsheetId: spId,
          title: spTitle,
          status: 'error',
          message: delErr?.error?.message || `HTTP ${delRes.status}`
        });
        continue;
      }

      results.push({
        spreadsheetId: spId,
        title: spTitle,
        status: 'removed',
        removedColumnIndex: colIdx
      });
    } catch (err: any) {
      results.push({
        spreadsheetId: spId,
        title: spTitle,
        status: 'error',
        message: err?.message || 'Unexpected error'
      });
    }
  }

  return {
    totalChecked: results.length,
    removedCount: results.filter(r => r.status === 'removed').length,
    alreadyCleanCount: results.filter(r => r.status === 'already_clean').length,
    failedCount: results.filter(r => r.status === 'error').length,
    results
  };
}

export interface PhaseColumnEnsureResult {
  spreadsheetId: string;
  title: string;
  status: 'updated' | 'already_present' | 'error';
  message?: string;
}

/**
 * Ensures Column AI ("Phase") header and its 9 dropdown options
 * ("A", "B", "C", "A1", "B1", "C1", "A2", "B2", "C2") exist on
 * Tab 1 ("General Information") across all 12 regional Google Sheets files.
 */
export async function ensurePhaseColumnInAll12Sheets(
  accessToken?: string | null,
  knownSpreadsheetIds: string[] = []
): Promise<{
  totalChecked: number;
  updatedCount: number;
  alreadyPresentCount: number;
  failedCount: number;
  results: PhaseColumnEnsureResult[];
}> {
  const PHASE_VALUES = ['A', 'B', 'C', 'A1', 'B1', 'C1', 'A2', 'B2', 'C2'];
  const token = getEffectiveGoogleToken(accessToken);
  const candidateIds = new Set<string>(
    knownSpreadsheetIds.map(id => (id || '').trim()).filter(Boolean)
  );

  if (token) {
    try {
      const masterMap = await getMasterSpreadsheetsMap(token);
      Object.values(masterMap.spreadsheets || {}).forEach(id => {
        if (id && id.trim()) candidateIds.add(id.trim());
      });
    } catch (e) {
      console.warn('Could not read master spreadsheets map during Phase Col AI ensure:', e);
    }
  }

  try {
    const authHeaders = await getAuthHeadersForApi().catch(() => ({} as Record<string, string>));
    const res = await fetch('/api/sheets/ensure-general-phase-col-ai', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders
      },
      body: JSON.stringify({
        spreadsheetIds: Array.from(candidateIds),
        token: token || undefined,
        userEmail: authHeaders['x-pea-user-email'] || undefined
      })
    });

    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.success) {
      return {
        totalChecked: data.totalChecked ?? 0,
        updatedCount: data.updatedCount ?? 0,
        alreadyPresentCount: data.alreadyPresentCount ?? 0,
        failedCount: data.failedCount ?? 0,
        results: Array.isArray(data.results) ? data.results : []
      };
    }
  } catch (proxyErr) {
    console.warn('Server Phase Col AI ensure fallback to direct Sheets API:', proxyErr);
  }

  if (!token) {
    return {
      totalChecked: 0,
      updatedCount: 0,
      alreadyPresentCount: 0,
      failedCount: 0,
      results: []
    };
  }

  const results: PhaseColumnEnsureResult[] = [];
  for (const spId of Array.from(candidateIds)) {
    let spTitle = spId;
    try {
      const metaRes = await fetchWithBackoff(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spId)}?fields=properties.title,sheets.properties`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (!metaRes.ok) {
        results.push({ spreadsheetId: spId, title: spTitle, status: 'error', message: `HTTP ${metaRes.status}` });
        continue;
      }
      const meta = await metaRes.json();
      spTitle = meta?.properties?.title || spId;
      const genSheet = (meta?.sheets || []).find((s: any) => {
        const t = (s?.properties?.title || '').toLowerCase().trim();
        return t.includes('general') || t === 'sheet1';
      });
      if (!genSheet?.properties) {
        results.push({ spreadsheetId: spId, title: spTitle, status: 'error', message: 'General Information tab not found' });
        continue;
      }
      const genTitle = genSheet.properties.title;
      const genSheetId = genSheet.properties.sheetId;
      const currentCols = genSheet.properties.gridProperties?.columnCount || 26;
      if (currentCols < 40) {
        await fetchWithBackoff(
          `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spId)}:batchUpdate`,
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
              requests: [{
                updateSheetProperties: {
                  properties: { sheetId: genSheetId, gridProperties: { columnCount: 46 } },
                  fields: 'gridProperties.columnCount'
                }
              }]
            })
          }
        ).catch(() => {});
      }

      const hdrRes = await fetchWithBackoff(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spId)}/values/${encodeURIComponent(`'${genTitle}'!A1:AZ1`)}`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      const hdrData = hdrRes.ok ? await hdrRes.json() : {};
      const headers: string[] = hdrData?.values?.[0] || [];
      const existingPhaseIdx = headers.findIndex(h => normalizeHeader(h) === 'phase');
      const targetColIdx = existingPhaseIdx !== -1 ? existingPhaseIdx : 34;

      let updated = false;
      if (existingPhaseIdx === -1 && !String(headers[34] || '').trim()) {
        const putRes = await fetchWithBackoff(
          `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spId)}/values/${encodeURIComponent(`'${genTitle}'!AI1`)}?valueInputOption=USER_ENTERED`,
          {
            method: 'PUT',
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ range: `'${genTitle}'!AI1`, majorDimension: 'ROWS', values: [['Phase']] })
          }
        );
        if (putRes.ok) updated = true;
      }

      await fetchWithBackoff(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spId)}:batchUpdate`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            requests: [{
              setDataValidation: {
                range: { sheetId: genSheetId, startRowIndex: 1, startColumnIndex: targetColIdx, endColumnIndex: targetColIdx + 1 },
                rule: {
                  condition: { type: 'ONE_OF_LIST', values: PHASE_VALUES.map(v => ({ userEnteredValue: v })) },
                  showCustomUi: true,
                  strict: false
                }
              }
            }]
          })
        }
      ).catch(() => {});

      results.push({
        spreadsheetId: spId,
        title: spTitle,
        status: updated ? 'updated' : 'already_present'
      });
    } catch (err: any) {
      results.push({ spreadsheetId: spId, title: spTitle, status: 'error', message: err?.message || 'Error' });
    }
  }

  return {
    totalChecked: results.length,
    updatedCount: results.filter(r => r.status === 'updated').length,
    alreadyPresentCount: results.filter(r => r.status === 'already_present').length,
    failedCount: results.filter(r => r.status === 'error').length,
    results
  };
}

export interface Zmme020ColumnEnsureResult {
  spreadsheetId: string;
  title: string;
  status: 'updated' | 'already_present' | 'error';
  backfilledRows?: number;
  message?: string;
}

/**
 * Ensures Columns AJ-AR (Registration Method + 8 ZMME020 SerData columns) exist on Tab 1 ("General Information")
 * across all 12 regional Google Sheets, and sets any existing legacy rows with blank Col AJ to "ZPMC001 (No SerData)".
 */
export async function ensureZmme020ColumnsInAll12Sheets(
  accessToken?: string | null,
  knownSpreadsheetIds: string[] = []
): Promise<{
  totalChecked: number;
  updatedCount: number;
  alreadyPresentCount: number;
  failedCount: number;
  totalBackfilledRows: number;
  results: Zmme020ColumnEnsureResult[];
}> {
  const REG_METHOD_VALUES = ['ZPMC001 (No SerData)', 'ZMME020 (With SerData)'];
  const ZMME020_HEADERS = STANDARD_GENERAL_HEADERS.slice(35); // AJ..AR
  const token = getEffectiveGoogleToken(accessToken);
  const candidateIds = new Set<string>(
    knownSpreadsheetIds.map(id => (id || '').trim()).filter(Boolean)
  );

  if (token) {
    try {
      const masterMap = await getMasterSpreadsheetsMap(token);
      Object.values(masterMap.spreadsheets || {}).forEach(id => {
        if (id && id.trim()) candidateIds.add(id.trim());
      });
    } catch (e) {
      console.warn('Could not read master spreadsheets map during ZMME020 AJ-AR ensure:', e);
    }
  }

  try {
    const authHeaders = await getAuthHeadersForApi().catch(() => ({} as Record<string, string>));
    const res = await fetch('/api/sheets/ensure-general-zmme020-cols', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders
      },
      body: JSON.stringify({
        spreadsheetIds: Array.from(candidateIds),
        token: token || undefined,
        userEmail: authHeaders['x-pea-user-email'] || undefined
      })
    });

    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.success) {
      const serverTotal = data.totalChecked ?? 0;
      const serverFailed = data.failedCount ?? 0;
      // Only accept server result directly if at least one sheet succeeded or we don't have a client OAuth token to retry
      if (serverTotal > 0 && (serverFailed < serverTotal || !token)) {
        return {
          totalChecked: serverTotal,
          updatedCount: data.updatedCount ?? 0,
          alreadyPresentCount: data.alreadyPresentCount ?? 0,
          failedCount: serverFailed,
          totalBackfilledRows: data.totalBackfilledRows ?? 0,
          results: Array.isArray(data.results) ? data.results : []
        };
      }
      if (!token) {
        return {
          totalChecked: serverTotal,
          updatedCount: 0,
          alreadyPresentCount: 0,
          failedCount: serverFailed,
          totalBackfilledRows: 0,
          results: Array.isArray(data.results) ? data.results : []
        };
      }
    }
  } catch (proxyErr) {
    console.warn('Server ZMME020 AJ-AR ensure fallback to direct Sheets API:', proxyErr);
  }

  if (!token) {
    return {
      totalChecked: candidateIds.size,
      updatedCount: 0,
      alreadyPresentCount: 0,
      failedCount: candidateIds.size,
      totalBackfilledRows: 0,
      results: Array.from(candidateIds).map(id => ({
        spreadsheetId: id,
        title: id,
        status: 'error' as const,
        message: 'No active Google OAuth token. Please sign in / reconnect Google Sheets first.'
      }))
    };
  }

  const results: Zmme020ColumnEnsureResult[] = [];
  for (const spId of Array.from(candidateIds)) {
    let spTitle = spId;
    try {
      const metaRes = await fetchWithBackoff(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spId)}?fields=properties.title,sheets.properties`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (!metaRes.ok) {
        results.push({ spreadsheetId: spId, title: spTitle, status: 'error', message: `HTTP ${metaRes.status} (Google OAuth token expired or lacking Editor access)` });
        continue;
      }
      const meta = await metaRes.json();
      spTitle = meta?.properties?.title || spId;
      const genSheet = (meta?.sheets || []).find((s: any) => {
        const t = (s?.properties?.title || '').toLowerCase().trim();
        return t.includes('general') || t === 'sheet1';
      });
      if (!genSheet?.properties) {
        results.push({ spreadsheetId: spId, title: spTitle, status: 'error', message: 'General Information tab not found' });
        continue;
      }
      const genTitle = genSheet.properties.title;
      const genSheetId = genSheet.properties.sheetId;
      const currentCols = genSheet.properties.gridProperties?.columnCount || 26;
      if (currentCols < 52) {
        await fetchWithBackoff(
          `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spId)}:batchUpdate`,
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
              requests: [{
                updateSheetProperties: {
                  properties: { sheetId: genSheetId, gridProperties: { columnCount: 52 } },
                  fields: 'gridProperties.columnCount'
                }
              }]
            })
          }
        ).catch(() => {});
      }

      const hdrRes = await fetchWithBackoff(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spId)}/values/${encodeURIComponent(`'${genTitle}'!A1:AZ1`)}`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (!hdrRes.ok) {
        results.push({ spreadsheetId: spId, title: spTitle, status: 'error', message: `Could not read headers (HTTP ${hdrRes.status})` });
        continue;
      }
      const hdrData = await hdrRes.json();
      const headers: string[] = hdrData?.values?.[0] || [];
      const needsAi = !String(headers[34] || '').trim();
      const needsAjAr = ZMME020_HEADERS.some((_h, idx) => !String(headers[35 + idx] || '').trim());

      let updated = false;
      if (needsAi || needsAjAr) {
        const merged = [
          String(headers[34] || '').trim() || 'Phase',
          ...ZMME020_HEADERS.map((h, idx) => String(headers[35 + idx] || '').trim() || h)
        ];
        const putRes = await fetchWithBackoff(
          `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spId)}/values/${encodeURIComponent(`'${genTitle}'!AI1:AR1`)}?valueInputOption=USER_ENTERED`,
          {
            method: 'PUT',
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ range: `'${genTitle}'!AI1:AR1`, majorDimension: 'ROWS', values: [merged] })
          }
        );
        if (!putRes.ok) {
          const errTxt = await putRes.text().catch(() => '');
          results.push({ spreadsheetId: spId, title: spTitle, status: 'error', message: `Header write failed (HTTP ${putRes.status}): ${errTxt.slice(0, 120)}` });
          continue;
        }
        updated = true;
      }

      const batchReqs: any[] = [
        {
          setDataValidation: {
            range: { sheetId: genSheetId, startRowIndex: 1, startColumnIndex: 35, endColumnIndex: 36 },
            rule: {
              condition: { type: 'ONE_OF_LIST', values: REG_METHOD_VALUES.map(v => ({ userEnteredValue: v })) },
              showCustomUi: true,
              strict: false
            }
          }
        }
      ];
      if (updated) {
        batchReqs.push(
          {
            copyPaste: {
              source: { sheetId: genSheetId, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 34, endColumnIndex: 35 },
              destination: { sheetId: genSheetId, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 35, endColumnIndex: 44 },
              pasteType: 'PASTE_FORMAT'
            }
          },
          {
            autoResizeDimensions: {
              dimensions: { sheetId: genSheetId, dimension: 'COLUMNS', startIndex: 35, endIndex: 44 }
            }
          }
        );
      }

      await fetchWithBackoff(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spId)}:batchUpdate`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ requests: batchReqs })
        }
      ).catch(() => {});

      // Backfill blank Col AJ on populated rows
      let backfilledRows = 0;
      const rowsRes = await fetchWithBackoff(
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spId)}/values/${encodeURIComponent(`'${genTitle}'!A2:AJ`)}?majorDimension=ROWS`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (rowsRes.ok) {
        const rowsData = await rowsRes.json().catch(() => ({}));
        const rows: any[][] = rowsData?.values || [];
        if (rows.length > 0) {
          const ajVals: string[][] = [];
          let anyBlank = false;
          for (const r of rows) {
            const hasCore = Boolean(String(r?.[0] || '').trim() || String(r?.[13] || '').trim() || String(r?.[32] || '').trim());
            const existing = String(r?.[35] || '').trim();
            if (hasCore && !existing) {
              ajVals.push([REG_METHOD_ZPMC001]);
              anyBlank = true;
              backfilledRows++;
            } else {
              ajVals.push([existing]);
            }
          }
          if (anyBlank) {
            const endRow = 1 + rows.length;
            await fetchWithBackoff(
              `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spId)}/values/${encodeURIComponent(`'${genTitle}'!AJ2:AJ${endRow}`)}?valueInputOption=USER_ENTERED`,
              {
                method: 'PUT',
                headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({ range: `'${genTitle}'!AJ2:AJ${endRow}`, majorDimension: 'ROWS', values: ajVals })
              }
            ).catch(() => {});
          }
        }
      }

      results.push({
        spreadsheetId: spId,
        title: spTitle,
        status: updated || backfilledRows > 0 ? 'updated' : 'already_present',
        backfilledRows
      });
    } catch (err: any) {
      results.push({ spreadsheetId: spId, title: spTitle, status: 'error', message: err?.message || 'Error' });
    }
  }

  return {
    totalChecked: results.length,
    updatedCount: results.filter(r => r.status === 'updated').length,
    alreadyPresentCount: results.filter(r => r.status === 'already_present').length,
    failedCount: results.filter(r => r.status === 'error').length,
    totalBackfilledRows: results.reduce((sum, r) => sum + (r.backfilledRows || 0), 0),
    results
  };
}

/**
 * Ensures Tab 4 ("PD & Diagnostic Data") exists with all 45 standardized headers (A1:AS1)
 * and sufficient grid columns (>= 52) across all 12 regional Google Sheets without altering existing data rows.
 */
export async function ensurePdDiagnosticSchemaInAll12Sheets(
  accessToken?: string | null,
  knownSpreadsheetIds: string[] = []
): Promise<{
  totalChecked: number;
  updatedCount: number;
  alreadyPresentCount: number;
  failedCount: number;
}> {
  const token = getEffectiveGoogleToken(accessToken);
  const candidateIds = new Set<string>(
    knownSpreadsheetIds.map(id => (id || '').trim()).filter(Boolean)
  );

  if (token) {
    try {
      const masterMap = await getMasterSpreadsheetsMap(token);
      Object.values(masterMap.spreadsheets || {}).forEach(id => {
        if (id && id.trim()) candidateIds.add(id.trim());
      });
    } catch (e) {}
  }

  try {
    const authHeaders = await getAuthHeadersForApi().catch(() => ({} as Record<string, string>));
    const res = await fetch('/api/sheets/ensure-pd-diagnostic-schema', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders
      },
      body: JSON.stringify({
        spreadsheetIds: Array.from(candidateIds),
        token: token || undefined,
        userEmail: authHeaders['x-pea-user-email'] || undefined
      })
    });

    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.success) {
      return {
        totalChecked: data.totalChecked ?? 0,
        updatedCount: data.updatedCount ?? 0,
        alreadyPresentCount: data.alreadyPresentCount ?? 0,
        failedCount: data.failedCount ?? 0
      };
    }
  } catch (e) {}

  if (!token) {
    return { totalChecked: 0, updatedCount: 0, alreadyPresentCount: 0, failedCount: 0 };
  }

  let updatedCount = 0;
  let alreadyPresentCount = 0;
  let failedCount = 0;
  for (const spId of Array.from(candidateIds)) {
    try {
      const r = await ensurePdDiagnosticsSheetExists(token, spId, false);
      if (r.created) updatedCount++;
      else alreadyPresentCount++;
    } catch (e) {
      failedCount++;
    }
  }
  return {
    totalChecked: candidateIds.size,
    updatedCount,
    alreadyPresentCount,
    failedCount
  };
}

export interface RegionalSheetScanInfo {
  spreadsheetId: string;
  area: string;
  areaName: string;
  title: string;
  rowCount: number;
  status: 'scanned' | 'error';
  errorMessage?: string;
}

export async function scanRegionalSheetsAssetCounts(
  accessToken: string | null,
  spreadsheetIds: string[]
): Promise<RegionalSheetScanInfo[]> {
  const uniqueIds = Array.from(new Set(spreadsheetIds)).filter(id => id && id.trim().length > 0);
  
  const areaOrder = ['N1', 'N2', 'N3', 'C1', 'C2', 'C3', 'S1', 'S2', 'S3', 'NE1', 'NE2', 'NE3'];
  const results: RegionalSheetScanInfo[] = [];

  // If no accessToken, use server-side /api/sheets/scan endpoint first
  if (!accessToken) {
    try {
      const scanRes = await fetch('/api/sheets/scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ spreadsheetIds: uniqueIds })
      });
      if (scanRes.ok) {
        const scanData = await scanRes.json();
        if (scanData.scans && Array.isArray(scanData.scans)) {
          return scanData.scans.map((s: any, idx: number) => {
            const fallbackArea = areaOrder[idx] || `AREA_${idx + 1}`;
            return {
              spreadsheetId: s.spreadsheetId,
              area: fallbackArea,
              areaName: PEA_AREA_NAMES[fallbackArea] || fallbackArea,
              title: `PEA Cable Asset Database - ${fallbackArea}`,
              rowCount: s.rowCount || 0,
              status: s.status || 'scanned',
              errorMessage: s.errorMessage
            };
          });
        }
      }
    } catch (e) {
      console.warn("Backend sheets scan error, falling back to sequential scan:", e);
    }
  }

  for (let i = 0; i < uniqueIds.length; i++) {
    const sheetId = uniqueIds[i];
    const fallbackArea = areaOrder[i] || `AREA_${i + 1}`;

    // Add 150ms delay between consecutive scans to avoid rate limits
    if (i > 0) {
      await new Promise(resolve => setTimeout(resolve, 150));
    }

    try {
      let title = '';
      let area = fallbackArea;
      let generalTabTitle = 'General Information';
      if (accessToken) {
        try {
          const metaRes = await fetchWithRetry(`https://sheets.googleapis.com/v4/spreadsheets/${sheetId}?fields=properties.title,sheets.properties`, {
            headers: { Authorization: `Bearer ${accessToken}` }
          });
          if (metaRes.ok) {
            const meta = await metaRes.json();
            const sheets = meta.sheets || [];
            const genSheet = sheets.find((s: any) => /general/i.test(s.properties?.title || '')) || sheets[0];
            if (genSheet?.properties?.title) {
              generalTabTitle = genSheet.properties.title;
            }
            title = meta.properties?.title || '';
            const match = title.match(/PEA\s+Cable\s+Asset\s+Database\s*-\s*([A-Za-z0-9]+)/i) || 
                          title.match(/PEA\s+Cable\s+Asset\s+Database\s+([A-Za-z0-9]+)/i);
            if (match) {
              area = match[1].trim().toUpperCase();
            }
          }
        } catch (e) {}
      }

      let rowCount = 0;
      let isError = false;
      let errorMsg: string | undefined;

      if (accessToken) {
        const range = encodeURIComponent(`'${generalTabTitle}'!A2:A`);
        const valRes = await fetchWithRetry(`https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${range}?majorDimension=ROWS`, {
          headers: { Authorization: `Bearer ${accessToken}` }
        });

        isError = !valRes.ok;

        if (valRes.ok) {
          const valData = await valRes.json();
          const rows = (valData.values || []).filter((r: any[]) => r && r.length > 0 && r.some((c: any) => c !== undefined && c !== null && String(c).trim() !== ''));
          rowCount = rows.length;
        } else {
          errorMsg = valRes.status === 403 ? 'Access forbidden. Please share sheet with view/edit access.' : valRes.status === 404 ? 'Spreadsheet ID not found.' : 'Sheet unavailable';
        }
      } else {
        // Fallback row count via proxy or client-side CSV
        try {
          const proxyRes = await fetch(`/api/sheets/data?spreadsheetId=${encodeURIComponent(sheetId)}`);
          if (proxyRes.ok) {
            const pData = await proxyRes.json();
            const genRows = pData.valueRanges?.[0]?.values || [];
            rowCount = Math.max(0, genRows.length - 1);
          } else {
            const csvGen = await fetchSheetCsvTabClient(sheetId, ['General Information', 'General', 'Sheet1']);
            rowCount = Math.max(0, csvGen.length - 1);
          }
        } catch (pe) {
          try {
            const csvGen = await fetchSheetCsvTabClient(sheetId, ['General Information', 'General', 'Sheet1']);
            rowCount = Math.max(0, csvGen.length - 1);
          } catch (e) {}
        }
      }

      const areaName = PEA_AREA_NAMES[area] || area;

      results.push({
        spreadsheetId: sheetId,
        area,
        areaName,
        title: title || `PEA Cable Asset Database - ${area}`,
        rowCount,
        status: isError ? ('error' as const) : ('scanned' as const),
        errorMessage: errorMsg
      });
    } catch (err: any) {
      console.warn(`Scan error for sheet ${sheetId}:`, err);
      results.push({
        spreadsheetId: sheetId,
        area: fallbackArea,
        areaName: PEA_AREA_NAMES[fallbackArea] || fallbackArea,
        title: `PEA Cable Asset Database - ${fallbackArea}`,
        rowCount: 0,
        status: 'error' as const,
        errorMessage: err.message || 'Sheet unavailable or permission denied'
      });
    }
  }

  results.sort((a, b) => {
    const idxA = areaOrder.indexOf(a.area);
    const idxB = areaOrder.indexOf(b.area);
    if (idxA !== -1 && idxB !== -1) return idxA - idxB;
    if (idxA !== -1) return -1;
    if (idxB !== -1) return 1;
    return a.area.localeCompare(b.area);
  });

  return results;
}

export interface RegionalSheetUpgradeStatus {
  area: string;
  spreadsheetId: string;
  title: string;
  tabCreated: boolean;
  backfilledCount: number;
  status: 'pending' | 'upgrading' | 'completed' | 'error';
  errorMessage?: string;
}

export async function upgradeAll12GoogleSheetsWithPdTab(
  accessToken: string,
  onProgress?: (info: {
    current: number;
    total: number;
    area: string;
    message: string;
    statuses: RegionalSheetUpgradeStatus[];
  }) => void
): Promise<{
  totalSpreadsheets: number;
  totalCreatedTabs: number;
  totalBackfilled: number;
  details: RegionalSheetUpgradeStatus[];
}> {
  if (!accessToken) {
    throw new Error('Google OAuth token is required to upgrade Google Sheets.');
  }

  console.log("Starting 4-Tab Diagnostic Schema Upgrade across all 12 PEA Sector Google Sheets...");

  // 1. Gather all 12 area spreadsheet IDs
  const masterMap = await getMasterSpreadsheetsMap(accessToken);
  const spreadsheetsByArea = masterMap.spreadsheets || {};

  // Also query Drive to make sure no sheets are missed
  const driveSheets = await listSpreadsheets(accessToken);
  const sheetMap: Record<string, { id: string; title: string }> = {};

  for (const area of PEA_AREAS) {
    if (spreadsheetsByArea[area]) {
      sheetMap[area] = {
        id: spreadsheetsByArea[area],
        title: `PEA Cable Asset Database - ${area}`
      };
    }
  }

  for (const file of driveSheets) {
    const match = file.name.match(/PEA\s+Cable\s+Asset\s+Database\s*[-_]?\s*(Area\s+)?([A-Za-z0-9]+)/i);
    if (match) {
      const parsedArea = (match[2] || match[1] || '').toUpperCase();
      if (PEA_AREAS.includes(parsedArea as any) && !sheetMap[parsedArea]) {
        sheetMap[parsedArea] = { id: file.id, title: file.name };
      }
    }
  }

  const areasToProcess = Object.keys(sheetMap).sort((a, b) => {
    return PEA_AREAS.indexOf(a as any) - PEA_AREAS.indexOf(b as any);
  });

  const statuses: RegionalSheetUpgradeStatus[] = areasToProcess.map(area => ({
    area,
    spreadsheetId: sheetMap[area].id,
    title: sheetMap[area].title,
    tabCreated: false,
    backfilledCount: 0,
    status: 'pending'
  }));

  let totalCreatedTabs = 0;
  let totalBackfilled = 0;

  for (let i = 0; i < areasToProcess.length; i++) {
    const area = areasToProcess[i];
    const item = sheetMap[area];
    statuses[i].status = 'upgrading';

    if (onProgress) {
      onProgress({
        current: i + 1,
        total: areasToProcess.length,
        area,
        message: `Upgrading Area ${area} (${PEA_AREA_NAMES[area] || area}) to 4-Tab Diagnostic Schema...`,
        statuses: [...statuses]
      });
    }

    try {
      const result = await ensurePdDiagnosticsSheetExists(accessToken, item.id, true);
      statuses[i].tabCreated = result.created;
      statuses[i].backfilledCount = result.backfilledCount;
      statuses[i].status = 'completed';

      if (result.created) totalCreatedTabs++;
      totalBackfilled += result.backfilledCount;
    } catch (err: any) {
      console.warn(`Error upgrading sheet for Area ${area}:`, err);
      statuses[i].status = 'error';
      statuses[i].errorMessage = err.message || 'Failed to update sheet';
    }

    if (onProgress) {
      onProgress({
        current: i + 1,
        total: areasToProcess.length,
        area,
        message: `Finished Area ${area}. Created: ${statuses[i].tabCreated ? 'Yes' : 'Already Existed'}, Backfilled: ${statuses[i].backfilledCount} row(s).`,
        statuses: [...statuses]
      });
    }
  }

  return {
    totalSpreadsheets: areasToProcess.length,
    totalCreatedTabs,
    totalBackfilled,
    details: statuses
  };
}

export function extractDriveFileIdsFromAssets(assets: CableAsset[]): string[] {
  const ids = new Set<string>();
  const extractFromUrl = (rawUrl?: string | null) => {
    if (!rawUrl || typeof rawUrl !== 'string') return;
    const url = rawUrl.trim();
    if (!url || url.startsWith('data:') || !url.includes('drive.google.com')) return;
    const patterns = [
      /\/file\/d\/([a-zA-Z0-9_-]+)/i,
      /[?&]id=([a-zA-Z0-9_-]+)/i,
      /\/d\/([a-zA-Z0-9_-]+)/i
    ];
    for (const pat of patterns) {
      const m = url.match(pat);
      if (m && m[1] && !m[1].startsWith('sample_')) {
        ids.add(m[1].trim());
        break;
      }
    }
  };

  for (const a of assets || []) {
    if (!a) continue;
    extractFromUrl(a.visualPictureUrl);
    extractFromUrl(a.thermalImageUrl);
    extractFromUrl(a.onlinePrpdImageUrl);
    extractFromUrl(a.offlinePdfUrl);
    extractFromUrl(a.offlinePdfReportUrl);
    extractFromUrl(a.pdDiagnostics?.onlinePrpdImageUrl);
    extractFromUrl(a.pdDiagnostics?.offlinePdfUrl);
    extractFromUrl(a.pdDiagnostics?.offlinePdfReportUrl);
    (a.offlineIndividualDefects || []).forEach(d => extractFromUrl(d?.prpdImageUrl));
    (a.pdDiagnostics?.offlineIndividualDefects || []).forEach(d => extractFromUrl(d?.prpdImageUrl));
  }
  return Array.from(ids);
}

export interface DeleteAssetResult {
  success: boolean;
  deletedRowsTotal: number;
  deletedDriveFoldersCount: number;
  deletedDriveFilesCount: number;
  deletedLocalDirsCount: number;
  warnings: string[];
}

/**
 * Permanently erases all rows belonging to `equipmentId` across every tab of the target
 * Google Sheet(s), AND deletes all Google Drive folders/files (plus local fallback folder)
 * assigned to that asset.
 */
export async function deleteAssetFromSpreadsheetAndDrive(
  accessToken: string | null | undefined,
  options: {
    equipmentId: string;
    spreadsheetId?: string | null;
    spreadsheetIds?: string[];
    area?: string;
    city?: string;
    baseAreaFolderId?: string | null;
    assetRevisions?: CableAsset[];
    onProgress?: (stepMessage: string, percent: number) => void;
  }
): Promise<DeleteAssetResult> {
  const cleanEqId = String(options.equipmentId || '').trim();
  if (!cleanEqId) {
    throw new Error('Equipment ID is required to delete asset.');
  }

  const effectiveToken = getEffectiveGoogleToken(accessToken);
  const authHeaders = await getAuthHeadersForApi().catch(() => ({} as Record<string, string>));
  const warnings: string[] = [];

  const targetSpreadsheetIds = Array.from(
    new Set(
      [options.spreadsheetId, ...(options.spreadsheetIds || [])]
        .map(id => normalizeSpreadsheetId(id))
        .filter(Boolean)
    )
  );

  // 1. Delete all rows matching Equipment ID across all tabs in target Google Sheet(s)
  let deletedRowsTotal = 0;
  if (targetSpreadsheetIds.length > 0) {
    options.onProgress?.('Removing asset records across all Google Sheet tabs...', 30);
    let serverSheetsSucceeded = false;

    try {
      const sheetsRes = await fetch('/api/sheets/delete-asset', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders
        },
        body: JSON.stringify({
          spreadsheetId: targetSpreadsheetIds[0],
          spreadsheetIds: targetSpreadsheetIds,
          equipmentId: cleanEqId,
          token: effectiveToken || undefined,
          userEmail: authHeaders['x-pea-user-email'] || undefined
        })
      });
      const sheetsData = await sheetsRes.json().catch(() => ({}));

      if (sheetsRes.status === 403) {
        throw new Error(sheetsData?.error || 'Permission denied: only Admin-approved registered accounts can delete assets.');
      }

      if (sheetsRes.ok && sheetsData?.success) {
        serverSheetsSucceeded = true;
        deletedRowsTotal = Number(sheetsData.deletedRowsTotal || 0);
      } else {
        warnings.push(sheetsData?.error || `Server Sheets delete returned HTTP ${sheetsRes.status}`);
      }
    } catch (err: any) {
      if (err?.message?.toLowerCase().includes('permission denied')) {
        throw err;
      }
      warnings.push(err?.message || 'Server Sheets delete unavailable');
    }

    // Fallback: Direct Google Sheets API deletion across all tabs if server proxy could not execute
    if (!serverSheetsSucceeded) {
      if (!effectiveToken) {
        throw new Error(warnings[0] || 'Google Sheets authorization unavailable. Please sign in with Google OAuth or ensure Admin token is active.');
      }

      const eqLower = cleanEqId.toLowerCase();
      for (const spId of targetSpreadsheetIds) {
        const metaRes = await fetchWithBackoff(
          `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spId)}?fields=properties.title,sheets.properties`,
          { headers: { Authorization: `Bearer ${effectiveToken}` } }
        );
        if (!metaRes.ok) {
          throw new Error(`Failed to access Google Sheet (${metaRes.status})`);
        }
        const metaData = await metaRes.json();
        const sheets: any[] = metaData?.sheets || [];
        if (sheets.length === 0) continue;

        const rangeParams = sheets
          .map(s => `ranges=${encodeURIComponent(`'${s.properties.title}'!A1:AZ`)}`)
          .join('&');
        const valRes = await fetchWithBackoff(
          `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spId)}/values:batchGet?${rangeParams}&majorDimension=ROWS`,
          { headers: { Authorization: `Bearer ${effectiveToken}` } }
        );
        if (!valRes.ok) {
          throw new Error(`Failed to read Google Sheet tabs (${valRes.status})`);
        }
        const valData = await valRes.json();
        const valueRanges: any[] = valData?.valueRanges || [];
        const requests: any[] = [];

        sheets.forEach((sheetObj: any, tabIdx: number) => {
          const props = sheetObj?.properties;
          if (!props || props.sheetId === undefined || props.sheetId === null) return;
          const lowerTitle = String(props.title || '').toLowerCase().trim();
          const rows: any[][] = valueRanges[tabIdx]?.values || [];
          if (rows.length <= 1) return;

          const headerRow = rows[0] || [];
          let eqColIdx = headerRow.findIndex((h: any) => normalizeHeader(String(h || '')) === 'equipmentid');
          if (eqColIdx === -1) {
            eqColIdx = (lowerTitle.includes('general') || lowerTitle === 'sheet1' || tabIdx === 0) ? 32 : 3;
          }

          const matches: number[] = [];
          for (let r = 1; r < rows.length; r++) {
            const val = String(rows[r]?.[eqColIdx] || '').trim().toLowerCase();
            if (val && val === eqLower) matches.push(r);
          }

          deletedRowsTotal += matches.length;
          if (matches.length > 0) {
            matches.sort((a, b) => b - a);
            let blockEnd = matches[0] + 1;
            let blockStart = matches[0];
            for (let k = 1; k < matches.length; k++) {
              const idx = matches[k];
              if (idx === blockStart - 1) {
                blockStart = idx;
              } else {
                requests.push({
                  deleteDimension: {
                    range: { sheetId: props.sheetId, dimension: 'ROWS', startIndex: blockStart, endIndex: blockEnd }
                  }
                });
                blockStart = idx;
                blockEnd = idx + 1;
              }
            }
            requests.push({
              deleteDimension: {
                range: { sheetId: props.sheetId, dimension: 'ROWS', startIndex: blockStart, endIndex: blockEnd }
              }
            });
          }
        });

        if (requests.length > 0) {
          const batchRes = await fetchWithBackoff(
            `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spId)}:batchUpdate`,
            {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${effectiveToken}`,
                'Content-Type': 'application/json'
              },
              body: JSON.stringify({ requests })
            }
          );
          if (!batchRes.ok) {
            const errBody = await batchRes.json().catch(() => ({}));
            throw new Error(errBody?.error?.message || `Failed to delete rows in Google Sheet (${batchRes.status})`);
          }
        }
      }
      warnings.length = 0; // direct Sheets fallback succeeded cleanly
    }
  } else {
    warnings.push('No regional Google Sheet ID configured for this asset area.');
  }

  // 2. Delete all assigned Google Drive folders & media files (+ local fallback folder)
  options.onProgress?.('Deleting Google Drive asset folders and attachments...', 65);
  const driveFileIds = extractDriveFileIdsFromAssets(options.assetRevisions || []);
  let deletedDriveFoldersCount = 0;
  let deletedDriveFilesCount = 0;
  let deletedLocalDirsCount = 0;

  try {
    const driveRes = await fetch('/api/drive/delete-asset-folders', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders
      },
      body: JSON.stringify({
        equipmentId: cleanEqId,
        area: options.area || '',
        city: options.city || '',
        baseAreaFolderId: options.baseAreaFolderId || undefined,
        driveFileIds,
        clientToken: effectiveToken || undefined,
        userEmail: authHeaders['x-pea-user-email'] || undefined
      })
    });
    const driveData = await driveRes.json().catch(() => ({}));
    if (driveRes.ok && driveData?.success) {
      deletedDriveFoldersCount = Number(driveData.deletedDriveFoldersCount || 0);
      deletedDriveFilesCount = Number(driveData.deletedDriveFilesCount || 0);
      deletedLocalDirsCount = Number(driveData.deletedLocalDirsCount || 0);
      if (Array.isArray(driveData.warnings) && driveData.warnings.length > 0) {
        warnings.push(...driveData.warnings);
      }
    } else if (driveData?.error) {
      warnings.push(driveData.error);
    }
  } catch (driveErr: any) {
    warnings.push(driveErr?.message || 'Drive folder cleanup endpoint unreachable.');
  }

  // Clear client Drive folder hierarchy cache entries referencing this equipment ID
  const sanitizedEqId = cleanEqId.replace(/[<>:"/\\|?*]/g, '_');
  for (const key of Object.keys(driveFolderHierarchyCache)) {
    if (key.toLowerCase().includes(sanitizedEqId.toLowerCase()) || key.toLowerCase().includes(cleanEqId.toLowerCase())) {
      delete driveFolderHierarchyCache[key];
    }
  }

  // Client direct Drive fallback if server found 0 folders or reported warnings while an OAuth token exists
  if (effectiveToken && sanitizedEqId.length >= 4 && (deletedDriveFoldersCount === 0 || warnings.length > 0)) {
    try {
      const q = encodeURIComponent(
        `name = '${escapeDriveQueryValue(sanitizedEqId)}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`
      );
      const searchRes = await fetch(
        `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)&pageSize=50&supportsAllDrives=true&includeItemsFromAllDrives=true`,
        { headers: { Authorization: `Bearer ${effectiveToken}` } }
      );
      if (searchRes.ok) {
        const sData = await searchRes.json().catch(() => ({}));
        for (const f of sData?.files || []) {
          if (!f?.id || (options.baseAreaFolderId && f.id === options.baseAreaFolderId)) continue;
          const delRes = await fetch(
            `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(f.id)}?supportsAllDrives=true`,
            { method: 'DELETE', headers: { Authorization: `Bearer ${effectiveToken}` } }
          );
          if (delRes.ok) {
            deletedDriveFoldersCount++;
          } else if (delRes.status === 403) {
            const patchRes = await fetch(
              `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(f.id)}?supportsAllDrives=true`,
              {
                method: 'PATCH',
                headers: {
                  Authorization: `Bearer ${effectiveToken}`,
                  'Content-Type': 'application/json'
                },
                body: JSON.stringify({ trashed: true })
              }
            );
            if (patchRes.ok) deletedDriveFoldersCount++;
          }
        }
      }
    } catch (e) {}
  }

  return {
    success: true,
    deletedRowsTotal,
    deletedDriveFoldersCount,
    deletedDriveFilesCount,
    deletedLocalDirsCount,
    warnings
  };
}



