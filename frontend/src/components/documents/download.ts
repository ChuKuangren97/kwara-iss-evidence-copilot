import {api} from '../../services/api/client';
import type {SourceDocument} from '../../services/api/types';

/** Fetches the file through the backend (scope-checked, with the caller's token) and saves it. */
export async function downloadDocument(doc: SourceDocument) {
  const blob = await api.documentContent(doc.id);
  const href = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = href;
  a.download = doc.file_name;
  a.click();
  URL.revokeObjectURL(href);
}
