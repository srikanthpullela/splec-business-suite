import { ApiError, API_BASE, getAccessToken, refreshAccessToken } from '@/lib/api';

/** File name from a Content-Disposition header, e.g. `attachment; filename="INV-2026-27-0001.pdf"`. */
export function filenameFromDisposition(header: string | null | undefined, fallback: string): string {
  if (!header) return fallback;
  const encoded = /filename\*\s*=\s*(?:UTF-8'[^']*')?"?([^";]+)"?/i.exec(header);
  if (encoded?.[1]) {
    try {
      return decodeURIComponent(encoded[1].trim());
    } catch {
      /* fall back to the plain parameter */
    }
  }
  const plain = /filename\s*=\s*"([^"]+)"|filename\s*=\s*([^;]+)/i.exec(header);
  return (plain?.[1] ?? plain?.[2])?.trim() || fallback;
}

/** Saves a blob through a temporary object URL. */
export function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

type ErrorBody = { message?: unknown; code?: string; details?: unknown; requestId?: string };

async function errorFrom(res: Response): Promise<ApiError> {
  let body: ErrorBody | null = null;
  try {
    body = (await res.json()) as ErrorBody;
  } catch {
    body = null;
  }
  const message =
    typeof body?.message === 'string' && body.message
      ? body.message
      : res.status === 403
        ? "You don't have permission to download this document."
        : res.status === 404
          ? 'The document was not found.'
          : 'The download failed. Please try again.';
  return new ApiError(res.status, message, {
    code: body?.code,
    details: body?.details,
    requestId: body?.requestId ?? res.headers.get('x-request-id') ?? undefined,
  });
}

/**
 * Downloads a binary API response (e.g. a PDF) with the signed-in user's bearer token — retrying once
 * after a token refresh like the JSON api client — and saves it under the server's file name.
 */
export async function downloadFile(path: string, fallbackName: string): Promise<string> {
  const send = () => {
    const token = getAccessToken();
    return fetch(`${API_BASE}${path}`, {
      headers: {
        Accept: 'application/pdf, application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      credentials: 'include',
    });
  };
  let res: Response;
  try {
    res = await send();
    if (res.status === 401 && (await refreshAccessToken())) res = await send();
  } catch {
    throw new ApiError(0, 'Unable to reach the server. Check your connection and try again.', {
      code: 'NETWORK_ERROR',
    });
  }
  if (!res.ok) throw await errorFrom(res);
  const filename = filenameFromDisposition(res.headers.get('content-disposition'), fallbackName);
  saveBlob(await res.blob(), filename);
  return filename;
}
