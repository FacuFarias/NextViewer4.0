import { getPersonalizationAccessToken } from './tokenHandoff';

export interface PresentationStateMetadata {
  sopInstanceUID: string;
  authorName: string;
  canDelete: boolean;
  canUpdate: boolean;
  deleted: boolean;
  superseded?: boolean;
  pending?: boolean;
}

async function request(studyUID: string, method = 'GET', blob?: Blob, sopUID?: string): Promise<any> {
  const token = getPersonalizationAccessToken();
  if (!token) throw new Error('Abra el estudio desde su sesión de personal de NextRIS para gestionar los PR.');
  const response = await fetch(`/nextris-api/viewer/presentation-states/${encodeURIComponent(studyUID)}${sopUID ? `/${encodeURIComponent(sopUID)}` : ''}`, {
    method, cache: 'no-store', body: blob,
    headers: { Authorization: `Bearer ${token}`, ...(blob ? { 'Content-Type': 'application/dicom' } : {}) },
  });
  const result = await response.json();
  if (!response.ok || !result.success) throw new Error(result.message || 'No se pudo completar la operación del PR.');
  return result.data;
}

export async function getPresentationStateMetadata(studyUID: string): Promise<PresentationStateMetadata[]> {
  if (!getPersonalizationAccessToken()) return [];
  return request(studyUID);
}

export async function storeOwnedPresentationState(studyUID: string, blob: Blob): Promise<PresentationStateMetadata> {
  return request(studyUID, 'POST', blob);
}

export async function updateOwnedPresentationState(studyUID: string, sopUID: string, blob: Blob): Promise<PresentationStateMetadata> {
  return request(studyUID, 'PUT', blob, sopUID);
}

export async function deleteOwnedPresentationState(studyUID: string, sopUID: string): Promise<void> {
  await request(studyUID, 'DELETE', undefined, sopUID);
}
