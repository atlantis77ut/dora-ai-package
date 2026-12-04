// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 ustauretim
//
// Statik dosya çözümleme — izin listesi.
//
// Proje kökünde web-data/, .dora-onboarding/, .git/ ve özel anahtarlar da durur;
// bu yüzden yalnız adı açıkça verilen üst dizinlerden, bilinen uzantılar sunulur.
// Yetki kararı ham URL'ye değil, buradan dönen `area` değerine göre verilmelidir.

import fs from 'node:fs';
import path from 'node:path';

const ALLOWED_EXT = new Set(['.html', '.css', '.js', '.json', '.png', '.svg', '.ico', '.md', '.pdf', '.docx']);

/** `file`, `base` dizininin altındaysa göreli parçalarını, değilse null döner. */
function partsInside(base, file) {
  const rel = path.relative(base, file);
  if (!rel || path.isAbsolute(rel)) return null;
  const parts = rel.split(path.sep);
  // '..' ve gizli dosyalar nokta ile başlar; ':' Windows veri akışı / sürücü harfi
  if (parts.some((p) => p.startsWith('.') || p.includes(':'))) return null;
  return parts;
}

/**
 * @param {string} root      proje kökü
 * @param {string} urlPath   yüzde kodlaması çözülmüş URL yolu
 * @param {string[]} areas   sunulabilecek üst dizin adları (harf duyarlı)
 * @returns {{file: string, area: string} | null}
 */
export function resolveStatic(root, urlPath, areas) {
  if (urlPath.includes('\0') || urlPath.includes('\\')) return null;
  let file = path.resolve(root, urlPath.replace(/^\/+/, ''));
  const parts = partsInside(root, file);
  if (!parts || !areas.includes(parts[0])) return null;
  const area = parts[0];
  try {
    if (fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    if (!fs.statSync(file).isFile()) return null;
    // sembolik bağ alanın dışını gösteremez
    const real = fs.realpathSync(file);
    if (!partsInside(path.join(fs.realpathSync(root), area), real)) return null;
    if (!ALLOWED_EXT.has(path.extname(real).toLowerCase())) return null;
  } catch {
    return null;
  }
  return { file, area };
}
