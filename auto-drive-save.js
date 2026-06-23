'use strict';
// auto-drive-save.js — CRC-091: brand asset registry support added
// Saves Slack uploads to Drive. If message contains brand keywords,
// also registers the asset in Brand Asset Registry sheet and makes it public.

const fs2 = require('fs');
const { Readable } = require('stream');

const FALLBACK_AGENT        = 'cransford';
const PARENT_FOLDER         = 'Slack Uploads';
const BRAND_REGISTRY_SHEET  = '1LQMM1tXxQ9UEXEhbf2x6DiEssM5RO7EBuAvILKsUzyw';

const BRAND_KEYWORDS = [
  'logo', 'brand', 'banner', 'hero', 'icon', 'product shot', 'product image',
  'marketing', 'branding', 'asset', 'headshot', 'cover', 'thumbnail',
  'social media', 'campaign', 'advert'
];

function inferAssetType(text) {
  const t = (text || '').toLowerCase();
  if (/\blogo\b/.test(t))                    return 'logo';
  if (/\bbanner\b/.test(t))                   return 'banner';
  if (/\bhero\b/.test(t))                     return 'hero';
  if (/\bicon\b/.test(t))                     return 'icon';
  if (/product.?shot|product.?image/.test(t)) return 'product_shot';
  if (/\bheadshot\b/.test(t))                 return 'headshot';
  if (/\bcover\b/.test(t))                    return 'cover';
  if (/\bthumbnail\b/.test(t))                return 'thumbnail';
  if (/advert/.test(t))                        return 'ad';
  if (/branding|\bbrand\b/.test(t))           return 'brand';
  return 'general';
}

function isBrandKeywordPresent(text) {
  const t = (text || '').toLowerCase();
  return BRAND_KEYWORDS.some(kw => t.includes(kw));
}

const _folderCache = new Map();
_folderCache.set('lifescan:false',        '15mejaYXkKFsGI_fxESOQqgM8Jsm4zTaC');
_folderCache.set('fractalhomes:false',    '1v6jJc6tmzeNFlUOEg2tIhpPaBm-CEisp');
_folderCache.set('brainintuition:false',  '1_eyfH0iqRgj1diwJ_ZWJ7NFsG2S7qcF8');
_folderCache.set('work4mesoon:false',     '1U6DF1WbZ7ndYndjAsRRGKIXSSdh3EFbX');
_folderCache.set('contrapreneurs:false',  '1Qj8hImHtgs8ZbJDtb8AfDrK3oOSxYHaI');
_folderCache.set('ballsandbikes:false',   '1SlA8ziZ7CumIgV69y1eEqFt5X5BFIe49');
_folderCache.set('hotmail:false',         '11Qd9CJ64u0XGvxTONJ9hplDfsyDlUKDW');
_folderCache.set('yahoo:false',           '1CykUdtVeFR2uOz21HeRa2qyI2ZvoA9CR');
_folderCache.set('ybike:false',           '1gJw5653Kpvmg6tkvwvmMuZglC1h2UouJ');
_folderCache.set('sunsetutila:false',     '1nWwNc_mArZ1tglAhmqutmk3s2djcVvzw');
_folderCache.set('livingart:false',       '1CSF4QgYWymNIClSZC-H65AiZlQtB4ZyN');
_folderCache.set('salestool:false',       '1nhWIYYDfCq_6Ib7XnIIZK4sM-Y_st5Kf');
_folderCache.set('testingnt7:false',      '15cqFXsAy8DYNEh7Ixv9kwIRul9_HiVDF');
_folderCache.set('holodive:false',        '1evdk4f6PTN_oAmKccsRrcqMU2WCHsA58');
_folderCache.set('12eblock5:false',       '1Obl9Yg35shkkOJGmyvsq_1GUw2xlfB6g');
_folderCache.set('dolphinsintuition:false','1e6jwJx0M-SZxmoRHvIyWs4IQpps9Xjpt');
_folderCache.set('theargameclaw:false',   '1cv414AfxejNtNoX-tTCk-PWu7Rmop7oS');

function hasGoogleAuth(agentId) {
  return fs2.existsSync(`/root/rag/agents/${agentId}/google_auth/googleClient.js`);
}

async function getDriveClient(agentId) {
  const gcPath = `/root/rag/agents/${agentId}/google_auth/googleClient.js`;
  if (!fs2.existsSync(gcPath)) return null;
  try {
    delete require.cache[require.resolve(gcPath)];
    return await require(gcPath).getDriveClientFresh();
  } catch (e) {
    console.error(`[AUTO_DRIVE] getDriveClient(${agentId}) failed: ${e.message}`);
    return null;
  }
}

async function getSheetsClient(agentId) {
  const gcPath = `/root/rag/agents/${agentId}/google_auth/googleClient.js`;
  if (!fs2.existsSync(gcPath)) return null;
  try {
    delete require.cache[require.resolve(gcPath)];
    return require(gcPath).getSheetsClient();
  } catch (e) {
    console.error(`[AUTO_DRIVE] getSheetsClient(${agentId}) failed: ${e.message}`);
    return null;
  }
}

async function findOrCreateFolder(drive, name, parentId) {
  const esc = name.replace(/'/g, "\\'");
  let q = `name='${esc}' and mimeType='application/vnd.google-apps.folder' and trashed=false`;
  if (parentId) q += ` and '${parentId}' in parents`;
  const res = await drive.files.list({ q, fields: 'files(id)', pageSize: 1 });
  if (res.data.files && res.data.files.length > 0) return res.data.files[0].id;
  const meta = { name, mimeType: 'application/vnd.google-apps.folder' };
  if (parentId) meta.parents = [parentId];
  const created = await drive.files.create({ requestBody: meta, fields: 'id' });
  return created.data.id;
}

async function getUploadFolderId(drive, agentId, hasOwnDrive) {
  const cacheKey = `${agentId}:${hasOwnDrive}`;
  if (_folderCache.has(cacheKey)) return _folderCache.get(cacheKey);
  let folderId;
  if (hasOwnDrive) {
    folderId = await findOrCreateFolder(drive, PARENT_FOLDER, null);
  } else {
    const parentId = await findOrCreateFolder(drive, PARENT_FOLDER, null);
    folderId = await findOrCreateFolder(drive, agentId, parentId);
  }
  _folderCache.set(cacheKey, folderId);
  return folderId;
}

async function uploadOne(drive, folderId, filename, mimeType, data, isBase64) {
  const buf = isBase64 ? Buffer.from(data, 'base64') : Buffer.from(data, 'utf-8');
  const res = await drive.files.create({
    requestBody: { name: filename, parents: [folderId] },
    media: { mimeType, body: Readable.from(buf) },
    fields: 'id,name,webViewLink'
  });
  return { id: res.data.id, name: res.data.name, url: res.data.webViewLink };
}

async function makePublic(drive, fileId) {
  try {
    await drive.permissions.create({ fileId, requestBody: { role: 'reader', type: 'anyone' } });
  } catch (e) {
    console.warn(`[AUTO_DRIVE] makePublic(${fileId}) failed: ${e.message}`);
  }
}

async function appendToBrandRegistry(agentId, assetName, assetType, filename, driveFileId, publicUrl, mimeType, notes) {
  try {
    const sheets = await getSheetsClient(FALLBACK_AGENT);
    if (!sheets) { console.warn('[BRAND_REG] No sheets client'); return; }
    const addedAt = new Date().toISOString();
    await sheets.spreadsheets.values.append({
      spreadsheetId: BRAND_REGISTRY_SHEET,
      range: 'Assets',
      valueInputOption: 'USER_ENTERED',
      requestBody: { values: [[agentId, agentId, assetName, assetType, filename, driveFileId, publicUrl, mimeType, addedAt, (notes || '').slice(0, 200)]] }
    });
    console.log(`[BRAND_REG] Registered "${assetName}" (${assetType}) for ${agentId}`);
  } catch (e) {
    console.error(`[BRAND_REG] Failed to append registry row: ${e.message}`);
  }
}

async function autoSaveToDrive(agentId, documents, images, messageText) {
  const toSave = [];
  const brandDetected = isBrandKeywordPresent(messageText);
  const assetType     = brandDetected ? inferAssetType(messageText) : null;

  for (const doc of (documents || [])) {
    const fname    = doc._filename || doc.title || 'document';
    const isBase64 = doc.source.type === 'base64';
    const mimeType = doc.source.media_type || (isBase64 ? 'application/octet-stream' : 'text/plain');
    toSave.push({ filename: fname, mimeType, data: doc.source.data, isBase64, isBrandAsset: brandDetected });
  }

  for (const img of (images || [])) {
    const fname    = img._filename || 'image.jpg';
    const mimeType = (img.source && img.source.media_type) || 'image/jpeg';
    toSave.push({ filename: fname, mimeType, data: img.source.data, isBase64: true, isBrandAsset: brandDetected });
  }

  if (toSave.length === 0) return [];

  const ownAuth   = hasGoogleAuth(agentId);
  const driveAuth = ownAuth ? agentId : FALLBACK_AGENT;
  const drive     = await getDriveClient(driveAuth);

  if (!drive) {
    console.error(`[AUTO_DRIVE] No Drive client for ${agentId} or fallback ${FALLBACK_AGENT}`);
    return [];
  }

  const saved = [];
  let folderId;
  try {
    folderId = await getUploadFolderId(drive, agentId, ownAuth);
  } catch (e) {
    console.error(`[AUTO_DRIVE] [${agentId}] Folder setup failed: ${e.message}`);
    _folderCache.delete(`${agentId}:${ownAuth}`);
    return [];
  }

  for (const item of toSave) {
    try {
      const result = await uploadOne(drive, folderId, item.filename, item.mimeType, item.data, item.isBase64);
      const savedBy = ownAuth ? agentId : FALLBACK_AGENT;
      const entry = { ...result, savedBy, isBrandAsset: item.isBrandAsset };
      saved.push(entry);
      console.log(`[AUTO_DRIVE] [${agentId}] Saved "${item.filename}" (${item.mimeType}) ${item.isBrandAsset ? '[BRAND ASSET]' : ''}`);

      if (item.isBrandAsset) {
        await makePublic(drive, result.id);
        const assetName = item.filename.replace(/\.[^.]+$/, '') || assetType || 'brand-asset';
        const publicUrl = `https://drive.google.com/uc?export=view&id=${result.id}`;
        await appendToBrandRegistry(agentId, assetName, assetType, item.filename, result.id, publicUrl, item.mimeType, messageText);
        entry.publicUrl = publicUrl;
        entry.assetType = assetType;
      }
    } catch (e) {
      console.error(`[AUTO_DRIVE] [${agentId}] Upload failed for "${item.filename}": ${e.message}`);
    }
  }

  return saved;
}

module.exports = { autoSaveToDrive, isBrandKeywordPresent, inferAssetType, BRAND_REGISTRY_SHEET };
