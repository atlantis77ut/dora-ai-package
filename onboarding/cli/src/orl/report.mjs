// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 ustauretim
//
// Yönetim raporu: oturumun özetini PDF'e çevirir (bağımlılıksız, TR & EN).
// İçerik: kurum, fazlar, olaylar + raporlama süreleri, onaylar, kapsama, kanıtlar.

import { buildPdf } from './pdf.mjs';
import { reportingStatus, humanRemaining, STEP_LABELS } from './deadlines.mjs';

const PHASE_LABELS = { C1: 'Hizmetler', C2: 'Toleranslar', C3: 'Haritalama', C4: 'Senaryolar', C5: 'Öz değerlendirme', C6: 'Canlıya geçiş' };
const PHASE_LABELS_EN = { C1: 'Services', C2: 'Tolerances', C3: 'Mapping', C4: 'Scenarios', C5: 'Self-assessment', C6: 'Go-live' };

function phaseLine(phases = {}, isEn = false) {
  const map = isEn ? PHASE_LABELS_EN : PHASE_LABELS;
  const fallback = isEn ? 'not started' : 'baslanmadi';
  return ['C1', 'C2', 'C3', 'C4', 'C5', 'C6']
    .map((p) => `${p} ${map[p]}: ${phases?.[p]?.status ?? fallback}`)
    .join('  ·  ');
}

export function buildManagementReport({
  session = {},
  institution = {},
  incidents = [],
  approvals = [],
  coverage = null,
  artifacts = [],
  generatedAt = new Date(),
  version = '?',
  lang = 'tr',
} = {}) {
  const isEn = String(lang || 'tr').toLowerCase().startsWith('en');
  const now = generatedAt.getTime();
  const sections = [];

  sections.push({
    heading: isEn ? '1. Institution and session' : '1. Kurum ve oturum',
    lines: isEn
      ? [
          `Institution : ${institution.name || '(not set)'}`,
          `Tier        : ${institution.tier || '-'}   Regulator: ${institution.regulator || '-'}   Country: ${institution.jurisdiction || '-'}`,
          `Session     : ${session.session_id ?? '-'}   Phase: ${session.current_phase ?? '-'}`,
          `License     : ${session.license?.mode ?? '-'}${session.license?.claims?.licensee ? ' / ' + session.license.claims.licensee : ''}`,
          `Report date : ${generatedAt.toISOString().slice(0, 19).replace('T', ' ')} UTC`,
        ]
      : [
          `Kurum      : ${institution.name || '(girilmedi)'}`,
          `Tier       : ${institution.tier || '-'}   Regulator: ${institution.regulator || '-'}   Ulke: ${institution.jurisdiction || '-'}`,
          `Oturum     : ${session.session_id ?? '-'}   Durum: ${session.current_phase ?? '-'}`,
          `Lisans     : ${session.license?.mode ?? '-'}${session.license?.claims?.licensee ? ' / ' + session.license.claims.licensee : ''}`,
          `Rapor tarihi: ${generatedAt.toISOString().slice(0, 19).replace('T', ' ')} UTC`,
        ],
  });

  sections.push({
    heading: isEn ? '2. Onboarding phases' : '2. Kurulum fazlari',
    lines: [phaseLine(session.phases, isEn)],
  });

  // olaylar
  const incRows = incidents.slice(0, 25).map((i) => {
    const st = i.reporting ? reportingStatus(i.reporting, now) : null;
    const dl = st
      ? ['initial', 'intermediate', 'final']
          .map((k) => `${k[0].toUpperCase()}:${st[k].state === 'done' ? 'ok' : st[k].state === 'overdue' ? (isEn ? 'OVERDUE' : 'GECIKTI') : humanRemaining(st[k].remaining_ms)}`)
          .join(' ')
      : '-';
    return [i.incident_id, String(i.severity ?? '-'), String(i.status ?? 'draft'), String(i.classification ?? '-'), dl];
  });
  sections.push({
    heading: isEn ? '3. Incidents and reporting deadlines' : '3. Olaylar ve raporlama sureleri',
    lines: incidents.length
      ? [isEn ? `Total ${incidents.length} incident record(s) (first 25 shown).` : `Toplam ${incidents.length} olay kaydi (ilk 25 gosterilir).`]
      : [isEn ? 'No records.' : 'Kayit yok.'],
    table: {
      head: isEn ? ['Record', 'Severity', 'Status', 'Class', 'Deadlines'] : ['Kayit', 'Onem', 'Durum', 'Sinif', 'Sureler'],
      rows: incRows,
    },
  });

  // gecikmeler
  let overdue = 0;
  for (const i of incidents) {
    if (!i.reporting) continue;
    const st = reportingStatus(i.reporting, now);
    for (const k of ['initial', 'intermediate', 'final']) if (st[k].state === 'overdue') overdue++;
  }
  sections.push({
    heading: isEn ? '4. Overdue reporting steps' : '4. Gecikmis raporlama adimlari',
    lines: [
      overdue
        ? (isEn ? `${overdue} step(s) overdue.` : `${overdue} adim gecikmis.`)
        : (isEn ? 'No overdue steps.' : 'Gecikmis adim yok.'),
    ],
  });

  // onaylar
  const pending = approvals.filter((a) => a.status === 'pending');
  sections.push({
    heading: isEn ? '5. Four-eyes approvals' : '5. Dort goz onaylari',
    lines: pending.length
      ? [
          isEn ? `${pending.length} pending request(s).` : `${pending.length} talep bekliyor.`,
          ...pending.slice(0, 10).map((a) => {
            const what = a.type ?? a.action ?? '-';
            const tgt = a.target ? `  ${a.target}` : '';
            return `${a.id}  ${what}${tgt}  ${isEn ? 'by:' : 'talep:'} ${a.requested_by ?? '-'}`;
          }),
        ]
      : [isEn ? 'No pending requests.' : 'Bekleyen talep yok.'],
  });

  // kapsama (hem coverage.summary hem düz coverage nesnesini destekle)
  const cov = coverage?.summary ?? (coverage && typeof coverage.covered === 'number' ? coverage : null);
  if (cov) {
    const gapVal = cov.gap ?? cov.missing ?? 0;
    sections.push({
      heading: isEn ? '6. Self-assessment coverage' : '6. Oz degerlendirme kapsamasi',
      lines: [
        isEn
          ? `Covered: ${cov.covered ?? 0}   Partial: ${cov.partial ?? 0}   Gap: ${gapVal}`
          : `Kapsandi: ${cov.covered ?? 0}   Kismi: ${cov.partial ?? 0}   Bosluk: ${gapVal}`,
      ],
    });
  } else {
    sections.push({
      heading: isEn ? '6. Self-assessment coverage' : '6. Oz degerlendirme kapsamasi',
      lines: [isEn ? 'Assessment not completed yet.' : 'Degerlendirme yapilmamis.'],
    });
  }

  sections.push({
    heading: isEn ? '7. Evidence artifacts' : '7. Kanitlar',
    lines: [
      isEn ? `Session files: ${artifacts.length}` : `Oturum dosyalari: ${artifacts.length}`,
      ...artifacts.slice(0, 12).map((a) => `- ${a.name} (${Math.max(1, Math.round((a.size ?? 0) / 1024))} KB)`),
    ],
  });

  sections.push({
    heading: isEn ? '8. Notice' : '8. Not',
    lines: isEn
      ? [
          'This report is automatically generated and does not replace official DORA regulatory filings.',
          `Generator: DORA AI Agent Package ${version}`,
        ]
      : [
          'Bu rapor otomatik uretilmistir; resmi DORA bildirimi yerine gecmez.',
          `Uretici: DORA Ajan Paketi ${version}`,
        ],
  });

  return buildPdf({
    title: isEn ? 'DORA Compliance Management Report' : 'DORA Uyum Yonetim Raporu',
    subtitle: institution.name || session.session_id || '',
    meta: [`${isEn ? 'Session' : 'Oturum'} ${session.session_id ?? '-'}`, generatedAt.toISOString().slice(0, 10)],
    sections,
  });
}

export { PHASE_LABELS, PHASE_LABELS_EN, STEP_LABELS };
