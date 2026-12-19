let inMemoryToken: string | null = null;

export function setAuthToken(token: string | null): void {
  inMemoryToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryToken;
}

export interface ApiRequestOptions extends RequestInit {
  timeoutMs?: number;
}

export async function apiRequest<T>(
  path: string,
  options: ApiRequestOptions = {}
): Promise<T> {
  const { timeoutMs = 25000, signal: externalSignal, ...fetchOptions } = options;
  const headers = new Headers(fetchOptions.headers || {});
  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }
  const isFormData = fetchOptions.body instanceof FormData;
  if (!isFormData && fetchOptions.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const controller = new AbortController();
  let timedOut = false;
  const timeoutId = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      clearTimeout(timeoutId);
      throw new Error('Request was cancelled.');
    }
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  let res: Response;
  try {
    res = await fetch(path, {
      ...fetchOptions,
      headers,
      credentials: fetchOptions.credentials ?? 'same-origin',
      signal: controller.signal,
    });
  } catch (err) {
    if (timedOut) {
      throw new Error(
        'The request timed out while waiting for the server. Please try again with a smaller file or shorter text.'
      );
    }
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Request was cancelled.');
    }
    if (err instanceof TypeError) {
      throw new Error(
        'Could not reach the backend API server. Verify the app is still running, check file size (max 5 MB), and try again.'
      );
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }

  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { error: res.status >= 500 ? `Server error (${res.status}). Please try again.` : text };
    }
  }

  if (!res.ok) {
    const message =
      data && typeof data === 'object' && 'error' in data
        ? String((data as { error?: string }).error)
        : `Request failed (${res.status})`;
    throw new Error(message);
  }

  return data as T;
}
