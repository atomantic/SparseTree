/** File formats written by the app or accepted by the retired photo-to-blob migration. */
export const PHOTO_MIME_TYPES = {
  jpg: 'image/jpeg',
  png: 'image/png',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
} as const;

export type PhotoExtension = keyof typeof PHOTO_MIME_TYPES;
export const PHOTO_EXTENSIONS = Object.keys(PHOTO_MIME_TYPES) as PhotoExtension[];
