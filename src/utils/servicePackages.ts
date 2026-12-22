import { Part } from '../types';

export interface ServicePackagePreset {
  id: string;
  label: string;
  issueSummary: string;
  services: Array<{
    serviceName: string;
    cost: number;
  }>;
  partKeywords: string[];
}

export const SERVICE_PACKAGES: ServicePackagePreset[] = [
  {
    id: 'pkg-oil-filter',
    label: 'تغيير زيت وفلتر',
    issueSummary: 'تغيير زيت المحرك وفلتر الزيت وفحص السوائل الأساسية',
    services: [
      { serviceName: 'تغيير زيت المحرك وفلتر الزيت', cost: 150 },
      { serviceName: 'فحص وضبط ضغط الإطارات والسوائل', cost: 50 },
    ],
    partKeywords: ['زيت', 'فلتر زيت'],
  },
  {
    id: 'pkg-10k',
    label: 'صيانة 10,000 كم',
    issueSummary: 'صيانة دورية 10,000 كم شاملة وتغيير الزيوت والفلاتر',
    services: [
      { serviceName: 'صيانة دورية 10,000 كم (زيت + فلاتر + تربيط)', cost: 450 },
      { serviceName: 'فحص كمبيوتر وأنظمة المحرك', cost: 200 },
    ],
    partKeywords: ['زيت', 'فلتر زيت', 'فلتر هواء'],
  },
  {
    id: 'pkg-brakes',
    label: 'صيانة فرامل أمامي وخلفي',
    issueSummary: 'فحص وصيانة منظومة الفرامل والتيل والطنابير',
    services: [
      { serviceName: 'تغيير تيل فرامل ومراجعة الكاليبر', cost: 300 },
      { serviceName: 'تنظيف وضبط فرامل اليد وزيت الباكم', cost: 120 },
    ],
    partKeywords: ['تيل', 'فرامل'],
  },
  {
    id: 'pkg-travel',
    label: 'فحص شامل قبل السفر',
    issueSummary: 'فحص فني شامل قبل السفر (بطارية، إطارات، تبريد، عفشة، فرامل)',
    services: [{ serviceName: 'فحص فني شامل قبل السفر (ميكانيكا + كهرباء + عفشة)', cost: 350 }],
    partKeywords: [],
  },
];

export type InspectionCheckStatus = 'ok' | 'attention' | 'replace';

export const QUICK_INSPECTION_ITEMS: string[] = [
  'بطارية السيارة',
  'الإطارات والزوايا',
  'الفرامل والتيل',
  'زيت المحرك',
  'سوائل التبريد',
  'التكييف',
  'الإضاءة والكهرباء',
  'الهيكل الخارجي',
];

export const INSPECTION_STATUS_LABELS: Record<InspectionCheckStatus, string> = {
  ok: 'سليم',
  attention: 'يحتاج متابعة',
  replace: 'يحتاج تغيير',
};

const CHECKLIST_HEADER = '📋 الفحص السريع:';

export function formatInspectionChecklist(checks: Record<string, InspectionCheckStatus>): string {
  const lines = QUICK_INSPECTION_ITEMS.filter((item) => Boolean(checks[item])).map(
    (item) => `• ${item}: ${INSPECTION_STATUS_LABELS[checks[item]]}`,
  );
  if (lines.length === 0) return '';
  return `${CHECKLIST_HEADER}\n${lines.join('\n')}`;
}

export function mergeInspectionChecklistIntoNotes(
  existingNotes: string,
  checks: Record<string, InspectionCheckStatus>,
): string {
  const trimmed = existingNotes.trim();
  const block = formatInspectionChecklist(checks);

  const headerIdx = trimmed.indexOf(CHECKLIST_HEADER);
  let manualPart = trimmed;
  if (headerIdx !== -1) {
    manualPart = trimmed.slice(0, headerIdx).trim();
  }

  if (!block) return manualPart;
  if (!manualPart) return block;
  return `${manualPart}\n\n${block}`;
}

export function matchPackageParts(pkg: ServicePackagePreset, allParts: Part[]): Part[] {
  const matched: Part[] = [];
  const usedIds = new Set<string>();

  for (const keyword of pkg.partKeywords) {
    const k = keyword.trim().toLowerCase();
    if (!k) continue;
    const found = allParts.find(
      (p) =>
        p.quantityInStock > 0 &&
        !usedIds.has(p.id) &&
        (p.name.toLowerCase().includes(k) || p.category.toLowerCase().includes(k)),
    );
    if (found) {
      usedIds.add(found.id);
      matched.push(found);
    }
  }

  return matched;
}
