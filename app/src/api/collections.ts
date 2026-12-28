import { File } from 'expo-file-system';

import { API_BASE_URL, apiClient } from './client';

export type CollectionStatus = 'open' | 'processing' | 'done' | 'error';

export type Collection = {
  id: string;
  name: string;
  status: CollectionStatus;
  created_by: string;
  created_at: string;
  closed_by: string | null;
  closed_at: string | null;
  error_reason: string | null;
};

export function listOpenCollections(): Promise<Collection[]> {
  return apiClient.get<Collection[]>('/collections?status=open');
}

export function createCollection(name: string, createdBy: string): Promise<Collection> {
  return apiClient.post<Collection>('/collections', { name, created_by: createdBy });
}

export type PageStatus = 'uploaded' | 'error';

export type Page = {
  id: string;
  collection_id: string;
  sequence_number: number;
  image_path: string;
  status: PageStatus;
  scanned_by: string;
  created_at: string;
};

export type CollectionDetail = Collection & { pages: Page[] };

export function getCollectionDetail(id: string): Promise<CollectionDetail> {
  return apiClient.get<CollectionDetail>(`/collections/${id}`);
}

export function reorderPages(
  id: string,
  pages: { page_id: string; sequence_number: number }[]
): Promise<Page[]> {
  return apiClient.patch<Page[]>(`/collections/${id}/pages/order`, { pages });
}

export function markDone(id: string, closedBy: string): Promise<Collection> {
  return apiClient.post<Collection>(`/collections/${id}/done`, { closed_by: closedBy });
}

export function pdfDownloadUrl(id: string): string {
  return `${API_BASE_URL.replace(/\/+$/, '')}/collections/${id}/pdf`;
}

export function uploadPage(
  collectionId: string,
  imageUri: string,
  scannedBy: string
): Promise<Page> {
  const formData = new FormData();
  formData.append('scanned_by', scannedBy);
  // Expo's fetch rejects React Native's `{ uri, name, type }` file parts, so the
  // image has to be an expo-file-system File, which it can read as a Blob.
  formData.append('image', new File(imageUri));

  return apiClient.postForm<Page>(`/collections/${collectionId}/pages`, formData);
}
