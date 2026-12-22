import api, { getApiErrorMessage } from '../api/client';

export async function sendDocumentViaWhatsApp(
  endpoint: string,
  options: {
    params?: Record<string, string | undefined>;
    onSuccess: (message: string) => void;
    onError?: (message: string) => void;
  },
): Promise<void> {
  const { params, onSuccess, onError } = options;
  try {
    const res = await api.post<{ ok: boolean; message: string }>(endpoint, {}, { params });
    onSuccess(res.data.message || 'Sent via WhatsApp');
  } catch (err) {
    const msg = getApiErrorMessage(err, 'Unable to send via WhatsApp');
    if (msg.toLowerCase().includes('no whatsapp phone')) {
      const entered = window.prompt('Enter recipient WhatsApp number (with country code, e.g. 919876543210):');
      if (entered && entered.trim()) {
        try {
          const retry = await api.post<{ ok: boolean; message: string }>(
            endpoint,
            { phone: entered.trim() },
            { params },
          );
          onSuccess(retry.data.message || 'Sent via WhatsApp');
        } catch (retryErr) {
          onError?.(getApiErrorMessage(retryErr, 'Unable to send via WhatsApp'));
        }
      }
    } else {
      onError?.(msg);
    }
  }
}
