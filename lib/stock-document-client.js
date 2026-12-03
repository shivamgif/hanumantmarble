// Photos and bills attached to a dispatch or purchase.

// A phone photo is bigger than the server accepts in one request, so it is
// shrunk first. Anything the browser cannot read (a PDF, some HEICs) goes as is.
async function shrinkPhoto(file) {
  if (!file.type.startsWith('image/')) return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.82));
    return blob && blob.size < file.size ? new File([blob], `${file.name.replace(/\.[^.]+$/, '')}.jpg`, { type: 'image/jpeg' }) : file;
  } catch {
    return file;
  }
}

async function uploadPhoto(entry, documentType, file) {
  const body = new FormData();
  body.append('file', await shrinkPhoto(file));
  body.append('documentType', documentType);
  for (const [key, value] of Object.entries(entry)) if (value) body.append(key, String(value));
  const response = await fetch('/api/stock/documents', { method: 'POST', body });
  if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || 'Upload failed');
}

/**
 * Uploads a saved entry's photos. `entry`: { entityType, entityId,
 * documentNumber }; `photos`: { document_type: File }. The form is closed by
 * now, so a failure is a toast that keeps the file and offers to try again.
 */
export async function attachPhotos({ entry, photos, onToast, t }) {
  const failed = {};
  for (const [documentType, file] of Object.entries(photos)) {
    if (!file) continue;
    try {
      await uploadPhoto(entry, documentType, file);
    } catch {
      failed[documentType] = file;
    }
  }
  if (!Object.keys(failed).length) return true;
  onToast({
    type: 'error',
    message: t('photoFailed'),
    action: {
      label: t('tryAgain'),
      onClick: async () => {
        if (await attachPhotos({ entry, photos: failed, onToast, t })) onToast({ type: 'success', message: t('photoUploaded') });
      },
    },
  });
  return false;
}
