type MetaError = { error?: { code?: number; message?: string } };
type MetaSuccess = { messages?: Array<{ id?: string }> };

export class WhatsAppConfigurationError extends Error {}
export class WhatsAppDeliveryError extends Error {
  readonly code?: number;
  constructor(message: string, code?: number) { super(message); this.code = code; }
}

/** WhatsApp may or may not have sent the message. It has no idempotency key, so sending again can deliver it twice. */
export class WhatsAppUncertainError extends Error {
  constructor() { super(UNCONFIRMED_MESSAGE); }
}
export const UNCONFIRMED_MESSAGE = 'WhatsApp did not confirm this message. It may still have been delivered.';

// Long enough that a slow reply is rarely mistaken for a lost one.
const REQUEST_TIMEOUT_MS = 45_000;

/** True when the request failed before a connection was made, so the message can't have been sent. */
function neverConnected(error: unknown): boolean {
  type NetworkError = { code?: string; syscall?: string; errors?: NetworkError[] };
  const cause = (error as { cause?: NetworkError } | null)?.cause;
  const failure = cause?.errors?.[0] ?? cause;
  return failure?.syscall === 'connect' || failure?.syscall === 'getaddrinfo' || failure?.code === 'UND_ERR_CONNECT_TIMEOUT';
}

export function normalizeWhatsAppNumber(value: unknown): string {
  const digits = typeof value === 'string' ? value.replace(/\D/g, '') : '';
  if (!/^\d{8,15}$/.test(digits)) throw new Error('Enter a WhatsApp number with country code.');
  return digits;
}

function configuration() {
  const accessToken = process.env.WHATSAPP_ACCESS_TOKEN?.trim();
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  const apiVersion = process.env.WHATSAPP_API_VERSION?.trim() || 'v21.0';
  if (!accessToken || !phoneNumberId) throw new WhatsAppConfigurationError('WhatsApp delivery is not configured.');
  return { accessToken, phoneNumberId, apiVersion };
}

async function postMessage(payload: Record<string, unknown>): Promise<string | undefined> {
  const { accessToken, phoneNumberId, apiVersion } = configuration();
  let response: Response;
  try {
    response = await fetch(`https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    if (neverConnected(error)) throw new WhatsAppDeliveryError('WhatsApp could not be reached.');
    throw new WhatsAppUncertainError();
  }
  const body = await response.json().catch(() => ({})) as MetaError & MetaSuccess;
  // An error without Meta's error body comes from a gateway, which can't say what happened to the message.
  if (response.status >= 500 && !body.error) throw new WhatsAppUncertainError();
  if (!response.ok) throw new WhatsAppDeliveryError(body.error?.message || 'WhatsApp rejected the message.', body.error?.code);
  return body.messages?.[0]?.id;
}

export async function sendWhatsAppMessage(to: string, message: string): Promise<string | undefined> {
  const cleanTo = normalizeWhatsAppNumber(to);
  try {
    return await postMessage({ messaging_product: 'whatsapp', recipient_type: 'individual', to: cleanTo, type: 'text', text: { preview_url: false, body: message } });
  } catch (error) {
    // Meta only permits free-form text inside the customer-service window. Mirror the
    // supplied test service by falling back to its approved hello_world template.
    if (!(error instanceof WhatsAppDeliveryError) || ![131026, 131047].includes(error.code || 0)) throw error;
    return postMessage({ messaging_product: 'whatsapp', to: cleanTo, type: 'template', template: { name: 'hello_world', language: { code: 'en_US' } } });
  }
}

/**
 * Sends a renewal reminder. WhatsApp only delivers plain text within 24 hours of the person's last message, so
 * reminders need an approved template. Until WHATSAPP_REMINDER_TEMPLATE_NAME is set, they go out as plain text.
 */
export async function sendWhatsAppReminder(to: string, message: string, templateParameters: string[]): Promise<string | undefined> {
  const templateName = process.env.WHATSAPP_REMINDER_TEMPLATE_NAME?.trim();
  if (!templateName) return sendWhatsAppMessage(to, message);
  return sendWhatsAppTemplate(to, templateName, process.env.WHATSAPP_REMINDER_TEMPLATE_LANGUAGE?.trim() || 'en_US', templateParameters);
}

export async function sendWhatsAppTemplate(
  to: string,
  templateName = process.env.WHATSAPP_CONFIRMATION_TEMPLATE_NAME?.trim() || 'hello_world',
  languageCode = process.env.WHATSAPP_CONFIRMATION_TEMPLATE_LANGUAGE?.trim() || 'en_US',
  bodyParameters: string[] = [],
): Promise<string | undefined> {
  return postMessage({
    messaging_product: 'whatsapp',
    to: normalizeWhatsAppNumber(to),
    type: 'template',
    template: {
      name: templateName,
      language: { code: languageCode },
      // WhatsApp rejects parameters that contain line breaks, tabs or long runs of spaces.
      ...(bodyParameters.length ? { components: [{ type: 'body', parameters: bodyParameters.map((text) => ({ type: 'text', text: text.replace(/\s+/g, ' ').trim() })) }] } : {}),
    },
  });
}

export function whatsappConfigured(): boolean {
  return Boolean(process.env.WHATSAPP_ACCESS_TOKEN?.trim() && process.env.WHATSAPP_PHONE_NUMBER_ID?.trim());
}
