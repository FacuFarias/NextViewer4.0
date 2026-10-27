import { data as dcmjsData } from 'dcmjs';
import type { DicomDataset, DicomTagRow } from '../types/dicomTags';

function formatValue(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'object') return String(value);
  const personName = value as Record<string, unknown>;
  if ('Alphabetic' in personName || 'Ideographic' in personName || 'Phonetic' in personName) {
    return ['Alphabetic', 'Ideographic', 'Phonetic'].map(key => personName[key] ?? '').join('=').replace(/=+$/, '');
  }
  return JSON.stringify(value);
}

export function flattenDicomTags(dataset: DicomDataset, parent = '', depth = 0): DicomTagRow[] {
  const rows: DicomTagRow[] = [];
  for (const [rawTag, attribute] of Object.entries(dataset).sort(([left], [right]) => left.localeCompare(right))) {
    if (!/^[0-9a-f]{8}$/i.test(rawTag) || !attribute || typeof attribute !== 'object') continue;
    const tag = `(${rawTag.slice(0, 4)},${rawTag.slice(4)})`.toUpperCase();
    const path = parent ? `${parent} / ${tag}` : tag;
    const dictionaryEntry = dcmjsData.DicomMetaDictionary.dictionary[tag];
    const isPrivate = parseInt(rawTag.slice(0, 4), 16) % 2 === 1;
    const name = dictionaryEntry?.name || (isPrivate ? 'Tag privado' : 'Tag desconocido');
    const vr = attribute.vr || dictionaryEntry?.vr || 'UN';
    const values = Array.isArray(attribute.Value) ? attribute.Value : [];
    let value = values.map(formatValue).join(' \\ ');
    if (vr === 'SQ') value = `${values.length} elemento${values.length === 1 ? '' : 's'}`;
    else if (typeof attribute.InlineBinary === 'string') {
      const binary = attribute.InlineBinary;
      const padding = binary.endsWith('==') ? 2 : binary.endsWith('=') ? 1 : 0;
      value = `Datos binarios (${Math.max(0, Math.floor(binary.length * 3 / 4) - padding)} bytes)`;
    } else if (attribute.BulkDataURI) value = 'Datos binarios externos (BulkDataURI)';
    rows.push({ path, tag, name, vr, value: value || 'Sin valor', depth });
    if (vr === 'SQ') {
      values.forEach((item, index) => {
        if (item && typeof item === 'object' && !Array.isArray(item)) {
          rows.push(...flattenDicomTags(item as DicomDataset, `${path} [${index + 1}]`, depth + 1));
        }
      });
    }
  }
  return rows;
}

const normalize = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export function filterDicomTags(rows: DicomTagRow[], query: string): DicomTagRow[] {
  const search = normalize(query.trim());
  if (!search) return rows;
  const rawTag = /^[0-9a-f(),\s]+$/i.test(search) ? search.replace(/[^0-9a-f]/g, '') : '';
  return rows.filter(row => normalize(`${row.path} ${row.name} ${row.vr} ${row.value}`).includes(search) ||
    (rawTag.length >= 4 && row.tag.replace(/[(),]/g, '').toLowerCase().includes(rawTag)));
}
