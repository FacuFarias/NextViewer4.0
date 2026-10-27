declare module 'dcmjs' {
  export const data: {
    datasetToDict(dataset: Record<string, any>): { write(): ArrayBuffer };
    datasetToBlob(dataset: Record<string, any>): Blob;
    datasetToBuffer(dataset: Record<string, any>): ArrayBuffer | Uint8Array;
    DicomMessage: { readFile(input: ArrayBuffer): { dict: Record<string, any> } };
    DicomMetaDictionary: {
      dictionary: Record<string, { name: string; vr: string; vm?: string; version?: string }>;
      naturalizeDataset(dataset: Record<string, any>): Record<string, any>;
    };
  };
}
