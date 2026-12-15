import type { UserRole } from '../../db/schema/auth.js';
import type { PostStatus } from '../../db/schema/post.js';
import type { ResourceMimeType } from '../../db/schema/stored-file.js';

export const RESOURCE_FILE_TYPES = ['pdf', 'docx', 'pptx', 'txt', 'png', 'jpeg', 'mp4'] as const;
export type ResourceFileType = (typeof RESOURCE_FILE_TYPES)[number];

export const SIGNED_URL_DISPOSITIONS = ['preview', 'download'] as const;
export type SignedUrlDisposition = (typeof SIGNED_URL_DISPOSITIONS)[number];

export const FILE_TYPE_TO_MIME: Record<ResourceFileType, ResourceMimeType> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  txt: 'text/plain',
  png: 'image/png',
  jpeg: 'image/jpeg',
  mp4: 'video/mp4',
};

export const MIME_TO_FILE_TYPE: Record<ResourceMimeType, ResourceFileType> = {
  'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'text/plain': 'txt',
  'image/png': 'png',
  'image/jpeg': 'jpeg',
  'video/mp4': 'mp4',
};

export const MIME_TO_EXTENSION: Record<ResourceMimeType, string> = {
  'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'text/plain': 'txt',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'video/mp4': 'mp4',
};

export interface ResourceAuthor {
  id: string;
  name: string;
  role: UserRole;
}

export interface ResourceFileSummary {
  id: string;
  originalName: string;
  mimeType: ResourceMimeType;
  fileType: ResourceFileType;
  sizeBytes: number;
  sha256: string;
  createdAt: Date;
}

export interface ResourceDetail {
  id: string;
  communityId: string;
  title: string;
  description: string | null;
  status: PostStatus;
  createdAt: Date;
  editedAt: Date | null;
  isEdited: boolean;
  author: ResourceAuthor;
  file: ResourceFileSummary | null;
}

export interface PublishedResourceSummary extends ResourceDetail {
  status: 'published';
  file: ResourceFileSummary;
}

export interface SignedResourceUrl {
  resourceId: string;
  fileId: string;
  url: string;
  expiresInSeconds: number;
  expiresAt: string;
  disposition: SignedUrlDisposition;
  file: Pick<ResourceFileSummary, 'originalName' | 'mimeType' | 'fileType' | 'sizeBytes'>;
}
