import type { ClinicalViewportState, DicomInstance, DicomSeries } from '../types/dicom';

export type LinkableViewport = Pick<ClinicalViewportState, 'id' | 'slot' | 'series' | 'isLoaded'>;
export interface ViewportLink {
  leftId: string;
  rightId: string;
  leftSeriesKey: string;
  rightSeriesKey: string;
  automatic: boolean;
}

const normalize = (value?: string) => (value || '').trim().toUpperCase().replace(/[\s_-]+/g, '');
const dot = (a: number[], b: number[]) => a.reduce((sum, value, index) => sum + value * b[index], 0);
const vector = (value: number[] | undefined, length: number): value is number[] =>
  Boolean(value?.length === length && value.every(Number.isFinite));

function normal(instance: DicomInstance): number[] | undefined {
  const orientation = instance.imageOrientationPatient;
  if (!vector(orientation, 6)) return;
  const row = orientation.slice(0, 3), column = orientation.slice(3);
  if (Math.abs(dot(row, row) - 1) > 0.01 || Math.abs(dot(column, column) - 1) > 0.01 || Math.abs(dot(row, column)) > 0.01) return;
  return [row[1] * column[2] - row[2] * column[1], row[2] * column[0] - row[0] * column[2], row[0] * column[1] - row[1] * column[0]];
}

function geometry(series: DicomSeries) {
  const first = series.instances[0];
  const axis = first && normal(first);
  const frame = first?.frameOfReferenceUID;
  if (!axis || !frame || series.instances.length < 2) return;
  const positions: number[][] = [];
  for (const image of series.instances) {
    const imageNormal = normal(image);
    if ((image.numberOfFrames || 1) > 1 || image.frameOfReferenceUID !== frame ||
        !vector(image.imagePositionPatient, 3) || !imageNormal || Math.abs(dot(axis, imageNormal)) < 0.999) return;
    positions.push(image.imagePositionPatient);
  }
  // Repeated positions can represent temporal/echo phases rather than slices.
  if (new Set(positions.map(position => dot(axis, position).toFixed(3))).size !== positions.length) return;
  return { frame, axis, positions };
}

function compatibleGeometry(left: DicomSeries, right: DicomSeries) {
  const a = geometry(left), b = geometry(right);
  if (!a || !b || a.frame !== b.frame || Math.abs(dot(a.axis, b.axis)) < 0.999) return;
  return { a, b };
}

export function shouldAutoLinkSeries(left: DicomSeries, right: DicomSeries): boolean {
  if (normalize(left.modality) !== 'MR' || normalize(right.modality) !== 'MR' ||
      !left.studyInstanceUID || left.studyInstanceUID !== right.studyInstanceUID ||
      left.seriesInstanceUID === right.seriesInstanceUID) return false;
  const bodyA = normalize(left.bodyPartExamined || left.instances[0]?.bodyPartExamined);
  const bodyB = normalize(right.bodyPartExamined || right.instances[0]?.bodyPartExamined);
  if (bodyA && bodyB && bodyA !== bodyB) return false;
  const side = (series: DicomSeries) => normalize(series.imageLaterality || series.laterality ||
    series.instances[0]?.imageLaterality || series.instances[0]?.laterality);
  if (side(left) && side(right) && side(left) !== side(right)) return false;
  const shared = compatibleGeometry(left, right);
  if (!shared) return false;
  const leftPositions = shared.a.positions.map(point => dot(shared.b.axis, point));
  const rightPositions = shared.b.positions.map(point => dot(shared.b.axis, point));
  return Math.max(Math.min(...leftPositions), Math.min(...rightPositions)) <=
    Math.min(Math.max(...leftPositions), Math.max(...rightPositions));
}

/** Nearest physical slice when possible; otherwise preserve the manual offset. */
export function getLinkedImageIndex(source: DicomSeries, sourceIndex: number, target: DicomSeries, fallbackIndex: number): number {
  const clamp = (index: number) => Math.max(0, Math.min(target.instances.length - 1, Math.round(index)));
  const shared = compatibleGeometry(source, target);
  const sourcePosition = shared?.a.positions[sourceIndex];
  if (!shared || !sourcePosition) return clamp(fallbackIndex);
  const position = dot(shared.b.axis, sourcePosition);
  let closest = 0, distance = Infinity;
  shared.b.positions.forEach((point, index) => {
    const nextDistance = Math.abs(dot(shared.b.axis, point) - position);
    if (nextDistance < distance) { closest = index; distance = nextDistance; }
  });
  return closest;
}

export const seriesLinkKey = (series: DicomSeries) => `${series.studyInstanceUID || ''}/${series.seriesInstanceUID}`;
export const viewportLinkKey = (link: ViewportLink) => [
  `${link.leftId}:${link.leftSeriesKey}`, `${link.rightId}:${link.rightSeriesKey}`,
].sort().join('|');

export function createViewportLink(left: LinkableViewport, right: LinkableViewport, automatic: boolean): ViewportLink {
  return { leftId: left.id, rightId: right.id, leftSeriesKey: seriesLinkKey(left.series!),
    rightSeriesKey: seriesLinkKey(right.series!), automatic };
}

/** Each viewport has one partner, making unlinking unambiguous in larger grids. */
export function reconcileViewportLinks(viewports: LinkableViewport[], previous: ViewportLink[], disabled: Set<string>): ViewportLink[] {
  const loaded = viewports.filter(viewport => viewport.isLoaded && viewport.series?.instances.length);
  const available = new Map(loaded.map(viewport => [viewport.id, viewport]));
  const linked = new Set<string>();
  const links = previous.filter(link => {
    const left = available.get(link.leftId), right = available.get(link.rightId);
    if (!left || !right || seriesLinkKey(left.series!) !== link.leftSeriesKey || seriesLinkKey(right.series!) !== link.rightSeriesKey ||
        linked.has(left.id) || linked.has(right.id)) return false;
    linked.add(left.id); linked.add(right.id);
    return true;
  });
  for (const left of loaded) {
    if (linked.has(left.id)) continue;
    const right = loaded.find(candidate => candidate.id !== left.id && !linked.has(candidate.id) &&
      !disabled.has(viewportLinkKey(createViewportLink(left, candidate, true))) && shouldAutoLinkSeries(left.series!, candidate.series!));
    if (!right) continue;
    links.push(createViewportLink(left, right, true));
    linked.add(left.id); linked.add(right.id);
  }
  return links;
}
