export interface DicomAttribute {
  vr?: string;
  Value?: unknown[];
  InlineBinary?: string;
  BulkDataURI?: string;
}

export type DicomDataset = Record<string, DicomAttribute>;

export interface DicomTagsTarget {
  description: string;
  studyInstanceUID: string;
  seriesInstanceUID: string;
  sopInstanceUID: string;
  frameNumber?: number;
}

export interface DicomTagRow {
  path: string;
  tag: string;
  name: string;
  vr: string;
  value: string;
  depth: number;
}
