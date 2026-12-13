// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 ustauretim
//
// Sıfır bağımlılıklı, tamamen çevrimdışı ISO/IEC 18004 QR kod üretici (Byte modu, ECC-M, Sürüm 1–10).
// TOTP sırrı asla harici bir sunucuya gitmez; tarayıcıda saf SVG olarak çizilir.

// Sürüm 1..10, ECC-M: [toplamVeriKodu, blokSayısı, blokBaşınaEcc, hizalamaMerkezleri]
const VERSIONS = [
  null,
  [16, 1, 10, []],
  [28, 1, 16, [6, 18]],
  [44, 1, 26, [6, 22]],
  [64, 2, 18, [6, 26]],
  [86, 2, 24, [6, 30]],
  [108, 4, 16, [6, 34]],
  [124, 4, 18, [6, 22, 38]],
  [154, 4, 22, [6, 24, 42]],
  [182, 5, 22, [6, 26, 46]],
  [216, 5, 26, [6, 28, 50]],
];

// GF(256) (polinom 0x11d)
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x = (x << 1) ^ (x & 0x80 ? 0x11d : 0);
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) {
  return a && b ? GF_EXP[GF_LOG[a] + GF_LOG[b]] : 0;
}

function rsGenerator(deg) {
  let poly = [1];
  for (let i = 0; i < deg; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data, eccLen) {
  const gen = rsGenerator(eccLen);
  const res = new Uint8Array(eccLen);
  for (const b of data) {
    const factor = b ^ res[0];
    res.copyWithin(0, 1);
    res[eccLen - 1] = 0;
    for (let i = 0; i < eccLen; i++) res[i] ^= gfMul(gen[i + 1], factor);
  }
  return res;
}

function encodeData(text) {
  const bytes = new TextEncoder().encode(String(text));
  let ver = 0;
  for (let v = 1; v < VERSIONS.length; v++) {
    const cap = VERSIONS[v][0];
    const headerBytes = v >= 10 ? 3 : 2; // 4-bit mod + (8 veya 16)-bit uzunluk + 4-bit sonlandırıcı
    if (bytes.length + headerBytes <= cap) {
      ver = v;
      break;
    }
  }
  if (!ver) throw new Error('QR metni çok uzun');

  const [totalData, numBlocks, eccPerBlock] = VERSIONS[ver];
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };
  pushBits(0b0100, 4); // Byte modu
  pushBits(bytes.length, ver >= 10 ? 16 : 8);
  for (const b of bytes) pushBits(b, 8);
  const maxBits = totalData * 8;
  for (let i = 0; i < 4 && bits.length < maxBits; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);
  const codewords = [];
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
    codewords.push(b);
  }
  let pad = 0;
  while (codewords.length < totalData) {
    codewords.push(pad++ % 2 === 0 ? 0xec : 0x11);
  }

  // Bloklara böl ve serpiştir (interleave)
  const shortLen = Math.floor(totalData / numBlocks);
  const numLong = totalData % numBlocks;
  const numShort = numBlocks - numLong;
  const dataBlocks = [];
  const eccBlocks = [];
  let off = 0;
  for (let i = 0; i < numBlocks; i++) {
    const len = shortLen + (i >= numShort ? 1 : 0);
    const blk = codewords.slice(off, off + len);
    off += len;
    dataBlocks.push(blk);
    eccBlocks.push(rsRemainder(blk, eccPerBlock));
  }

  const out = [];
  const maxDataLen = shortLen + (numLong > 0 ? 1 : 0);
  for (let i = 0; i < maxDataLen; i++) {
    for (const b of dataBlocks) if (i < b.length) out.push(b[i]);
  }
  for (let i = 0; i < eccPerBlock; i++) {
    for (const e of eccBlocks) out.push(e[i]);
  }
  return { ver, codewords: out };
}

function bchFormat(data5) {
  let d = data5 << 10;
  for (let i = 14; i >= 10; i--) {
    if ((d >>> i) & 1) d ^= 0x537 << (i - 10);
  }
  return ((data5 << 10) | d) ^ 0x5412;
}

function bchVersion(ver) {
  let d = ver << 12;
  for (let i = 17; i >= 12; i--) {
    if ((d >>> i) & 1) d ^= 0x1f25 << (i - 12);
  }
  return (ver << 12) | d;
}

function buildMatrix(ver, codewords) {
  const size = ver * 4 + 17;
  const m = Array.from({ length: size }, () => new Int8Array(size)); // 0=boş, 1=siyah, -1=beyaz
  const isFunc = Array.from({ length: size }, () => new Uint8Array(size));

  const setFunc = (r, c, dark) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    m[r][c] = dark ? 1 : -1;
    isFunc[r][c] = 1;
  };

  // Bulucu desenleri (3 köşe)
  const finder = (r0, c0) => {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const dark =
          r >= 0 && r <= 6 && c >= 0 && c <= 6 &&
          (r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4));
        setFunc(r0 + r, c0 + c, dark);
      }
    }
  };
  finder(0, 0);
  finder(0, size - 7);
  finder(size - 7, 0);

  // Hizalama desenleri
  const centers = VERSIONS[ver][3];
  for (const r0 of centers) {
    for (const c0 of centers) {
      if (isFunc[r0][c0]) continue;
      for (let r = -2; r <= 2; r++) {
        for (let c = -2; c <= 2; c++) {
          const dark = Math.max(Math.abs(r), Math.abs(c)) !== 1;
          setFunc(r0 + r, c0 + c, dark);
        }
      }
    }
  }

  // Zamanlama çizgileri
  for (let i = 8; i < size - 8; i++) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  // Format alanlarını ayır + sabit siyah modül
  for (let i = 0; i < 9; i++) {
    if (i !== 6) {
      setFunc(8, i, false);
      setFunc(i, 8, false);
    }
  }
  for (let i = 0; i < 8; i++) {
    setFunc(8, size - 1 - i, false);
    setFunc(size - 1 - i, 8, false);
  }
  setFunc(size - 8, 8, true);

  // Sürüm bilgisi (v >= 7)
  if (ver >= 7) {
    const vbits = bchVersion(ver);
    for (let i = 0; i < 18; i++) {
      const dark = Boolean((vbits >>> i) & 1);
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      setFunc(a, b, dark);
      setFunc(b, a, dark);
    }
  }

  // Veri bitlerini zikzak yerleştir
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const upward = (((right + 1) & 2) === 0);
    for (let vert = 0; vert < size; vert++) {
      const r = upward ? size - 1 - vert : vert;
      for (let j = 0; j < 2; j++) {
        const c = right - j;
        if (isFunc[r][c]) continue;
        let dark = false;
        if (bitIdx < totalBits) {
          dark = Boolean((codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1);
          bitIdx++;
        }
        m[r][c] = dark ? 1 : -1;
      }
    }
  }

  // En düşük ceza puanlı maskeyi seç (0..7)
  const maskFn = [
    (r, c) => (r + c) % 2 === 0,
    (r) => r % 2 === 0,
    (_, c) => c % 3 === 0,
    (r, c) => (r + c) % 3 === 0,
    (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
    (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
    (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
    (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
  ];

  const writeFormat = (grid, maskId) => {
    // ISO/IEC 18004 Figure 25: ECC-M = 00; bit 14 (MSB) -> (8,0) ve (size-1,8), bit 0 (LSB) -> (0,8) ve (8,size-1)
    const fmt = bchFormat((0b00 << 3) | maskId);
    const set = (r, c, b) => { grid[r][c] = b ? 1 : -1; };
    for (let i = 0; i <= 5; i++) set(8, i, (fmt >>> (14 - i)) & 1);
    set(8, 7, (fmt >>> 8) & 1);
    set(8, 8, (fmt >>> 7) & 1);
    set(7, 8, (fmt >>> 6) & 1);
    for (let i = 0; i <= 5; i++) set(5 - i, 8, (fmt >>> (5 - i)) & 1);
    for (let i = 0; i <= 6; i++) set(size - 1 - i, 8, (fmt >>> (14 - i)) & 1);
    grid[size - 8][8] = 1; // sabit siyah modül
    for (let i = 0; i <= 7; i++) set(8, size - 8 + i, (fmt >>> (7 - i)) & 1);
  };

  let bestGrid = null;
  let bestScore = Infinity;
  for (let maskId = 0; maskId < 8; maskId++) {
    const g = m.map((row) => new Int8Array(row));
    const fn = maskFn[maskId];
    let darkCount = 0;
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!isFunc[r][c] && fn(r, c)) g[r][c] = -g[r][c];
        if (g[r][c] === 1) darkCount++;
      }
    }
    writeFormat(g, maskId);
    // Basit ceza puanı: ardışık satır/sütun + 2x2 bloklar + karanlık oranı
    let score = Math.abs(Math.round((darkCount * 100) / (size * size)) - 50) * 2;
    for (let r = 0; r < size; r++) {
      let runR = 1;
      let runC = 1;
      for (let c = 1; c < size; c++) {
        if (g[r][c] === g[r][c - 1]) { runR++; if (runR === 5) score += 3; else if (runR > 5) score += 1; } else runR = 1;
        if (g[c][r] === g[c - 1][r]) { runC++; if (runC === 5) score += 3; else if (runC > 5) score += 1; } else runC = 1;
      }
    }
    for (let r = 0; r < size - 1; r++) {
      for (let c = 0; c < size - 1; c++) {
        const v = g[r][c];
        if (v === g[r][c + 1] && v === g[r + 1][c] && v === g[r + 1][c + 1]) score += 3;
      }
    }
    if (score < bestScore) {
      bestScore = score;
      bestGrid = g;
    }
  }
  return bestGrid;
}

/** Verilen metin için 4 modül sessiz kenar boşluklu saf SVG QR kodu döner. */
export function qrSvg(text, { px = 200 } = {}) {
  const { ver, codewords } = encodeData(text);
  const grid = buildMatrix(ver, codewords);
  const size = grid.length;
  const quiet = 4;
  const dim = size + quiet * 2;
  const paths = [];
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (grid[r][c] === 1) paths.push(`M${c + quiet},${r + quiet}h1v1h-1z`);
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dim} ${dim}" width="${px}" height="${px}" shape-rendering="crispEdges" role="img" aria-label="2FA QR Kodu" style="background:#fff;border-radius:10px;display:block"><rect width="${dim}" height="${dim}" fill="#fff"/><path d="${paths.join('')}" fill="#000"/></svg>`;
}
