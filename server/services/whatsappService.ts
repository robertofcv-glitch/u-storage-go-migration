import Twilio from 'twilio';
import { assertOutboundAllowed } from '../migrationSafety';
import { serviceReasonText } from '@shared/serviceReadiness';
import { storage } from '../storage';
import { getServiceReadiness } from './serviceReadiness';
import { deliverTwilioMessage } from './providerTransports';
import { durableDelivery, fingerprint, classifyProviderCall, DefinitiveRejection } from './durableDelivery';
import { db } from '../db';
import { lockWhatsappConfig } from './whatsappConfigStore';
import { CLOUD_PROVIDER } from './whatsappCloudConnection';
import type { WhatsAppCloudStatus } from '@shared/whatsappCloud';

const TWILIO_ACCOUNT_SID_KEY = 'twilio_account_sid';
const TWILIO_AUTH_TOKEN_KEY = 'twilio_auth_token';
const TWILIO_PROVIDER = 'twilio';

let twilioClient: Twilio.Twilio | null = null;
let cachedCredentials: { accountSid: string; authToken: string } | null = null;

export interface WhatsappConnectionStatus {
  isConnected: boolean;
  whatsappNumber: string | null;
  accountSid: string | null;
  connectionStatus: string;
  lastChecked: Date | null;
  cloud?: WhatsAppCloudStatus;
  error?: string;
}

export interface InboundMessage {
  messageSid: string;
  from: string;
  to: string;
  body: string;
  numMedia: number;
  mediaUrls: string[];
  mediaContentTypes: string[];
  profileName?: string;
}

export interface StatusCallback {
  messageSid: string;
  messageStatus: string;
  errorCode?: string;
  errorMessage?: string;
}

interface TwilioCredentials {
  accountSid: string;
  authToken: string;
}

export async function getTwilioCredentials(): Promise<TwilioCredentials | null> {
  const accountSid = await storage.getPlatformSecret(TWILIO_ACCOUNT_SID_KEY);
  const authToken = await storage.getPlatformSecret(TWILIO_AUTH_TOKEN_KEY);

  if (!accountSid || !authToken) {
    return null;
  }

  return { accountSid, authToken };
}

export async function setTwilioCredentials(
  accountSid: string,
  authToken: string,
  userId?: string
): Promise<void> {
  await storage.setPlatformSecret(TWILIO_ACCOUNT_SID_KEY, accountSid, TWILIO_PROVIDER, userId);
  await storage.setPlatformSecret(TWILIO_AUTH_TOKEN_KEY, authToken, TWILIO_PROVIDER, userId);
  twilioClient = null;
  cachedCredentials = null;
}

async function getWhatsappNumber(): Promise<string | null> {
  const config = await storage.getWhatsappConfig();
  if (config && config.provider !== "twilio") throw new DefinitiveRejection("Only replies from the WhatsApp inbox are supported with Meta Cloud API.");
  return config?.whatsappNumber || null;
}

async function dispatchTwilio<T>(number: string, send: () => Promise<T>) {
  return db.transaction(async tx => {
    const config = await lockWhatsappConfig(tx, false);
    if (config?.provider !== "twilio" || config.whatsappNumber !== number)
      throw new DefinitiveRejection("The WhatsApp sender changed. Nothing was sent.");
    assertOutboundAllowed("WhatsApp");
    return classifyProviderCall(send);
  });
}

async function getTwilioClient(): Promise<Twilio.Twilio> {
  const creds = await getTwilioCredentials();

  if (!creds) {
    throw new Error('WhatsApp/Twilio is not configured');
  }

  if (
    !twilioClient ||
    !cachedCredentials ||
    cachedCredentials.accountSid !== creds.accountSid ||
    cachedCredentials.authToken !== creds.authToken
  ) {
    twilioClient = Twilio(creds.accountSid, creds.authToken, { timeout: 10_000, autoRetry: false, maxRetries: 0 });
    cachedCredentials = { accountSid: creds.accountSid, authToken: creds.authToken };
  }

  return twilioClient;
}

function getWhatsappFrom(number: string): string {
  return number.startsWith('whatsapp:') ? number : `whatsapp:${number}`;
}

export async function sendTextMessage(
  to: string,
  body: string,
  operationId?: string
): Promise<{ sid: string; status: string }> {
  assertOutboundAllowed("WhatsApp");
  const whatsappNumber = await getWhatsappNumber();

  if (!whatsappNumber) {
    throw new Error('WhatsApp number not configured');
  }
  const client = await getTwilioClient();

  const input = {
    from: getWhatsappFrom(whatsappNumber),
    to: getWhatsappFrom(to),
    body,
  };
  const sid = await durableDelivery("twilio", `twilio:${operationId ? fingerprint(operationId) : fingerprint(input)}`, input,
    async () => (await dispatchTwilio(whatsappNumber, () => deliverTwilioMessage(client, input))).sid);

  return { sid, status: "queued" };
}

export async function sendTemplateMessage(
  to: string,
  contentSid: string,
  templateParams: Record<string, string> = {},
  operationId?: string
): Promise<{ sid: string; status: string }> {
  assertOutboundAllowed("WhatsApp");
  const whatsappNumber = await getWhatsappNumber();

  if (!whatsappNumber) {
    throw new Error('WhatsApp number not configured');
  }
  const client = await getTwilioClient();

  const contentVariables = Object.keys(templateParams).length > 0
    ? JSON.stringify(Object.fromEntries(Object.entries(templateParams).sort(([a], [b]) => a.localeCompare(b))))
    : undefined;

  const createOptions: {
    from: string;
    to: string;
    contentSid: string;
    contentVariables?: string;
  } = {
    from: getWhatsappFrom(whatsappNumber),
    to: getWhatsappFrom(to),
    contentSid,
  };

  if (contentVariables) {
    createOptions.contentVariables = contentVariables;
  }

  const sid = await durableDelivery("twilio", `twilio:${operationId ? fingerprint(operationId) : fingerprint(createOptions)}`, createOptions,
    async () => (await dispatchTwilio(whatsappNumber, () => deliverTwilioMessage(client, createOptions))).sid);
  return { sid, status: "queued" };
}

interface TwilioWebhookBody {
  MessageSid?: string;
  SmsSid?: string;
  From?: string;
  To?: string;
  Body?: string;
  NumMedia?: string;
  ProfileName?: string;
  MessageStatus?: string;
  SmsStatus?: string;
  ErrorCode?: string;
  ErrorMessage?: string;
  [key: string]: string | undefined;
}

export function parseInboundMessage(body: TwilioWebhookBody): InboundMessage {
  const numMedia = parseInt(body.NumMedia || '0', 10);
  const mediaUrls: string[] = [];
  const mediaContentTypes: string[] = [];

  for (let i = 0; i < numMedia; i++) {
    const mediaUrl = body[`MediaUrl${i}`];
    if (mediaUrl) {
      mediaUrls.push(mediaUrl);
    }
    const mediaType = body[`MediaContentType${i}`];
    if (mediaType) {
      mediaContentTypes.push(mediaType);
    }
  }

  return {
    messageSid: body.MessageSid || body.SmsSid || '',
    from: (body.From || '').replace('whatsapp:', ''),
    to: (body.To || '').replace('whatsapp:', ''),
    body: body.Body || '',
    numMedia,
    mediaUrls,
    mediaContentTypes,
    profileName: body.ProfileName,
  };
}

export function parseStatusCallback(body: TwilioWebhookBody): StatusCallback {
  return {
    messageSid: body.MessageSid || body.SmsSid || '',
    messageStatus: (body.MessageStatus || body.SmsStatus || '').toLowerCase(),
    errorCode: body.ErrorCode,
    errorMessage: body.ErrorMessage,
  };
}

export async function checkConnectionStatus(): Promise<WhatsappConnectionStatus> {
  const report = await getServiceReadiness();
  const readiness = report.services.whatsapp;
  const config = await storage.getWhatsappConfig();
  if (config?.provider === CLOUD_PROVIDER && report.whatsappCloud) {
    const cloud = report.whatsappCloud;
    const last = cloud.lastSuccessfulCheck;
    const isConnected = cloud.connectionReason === "wa_cloud_connected";
    return { isConnected, whatsappNumber: last?.displayPhoneNumber ?? null, accountSid: null,
      connectionStatus: cloud.connectionReason, lastChecked: last ? new Date(last.checkedAt) : null, cloud,
      error: isConnected ? undefined : serviceReasonText(cloud.connectionReason, false) };
  }
  return {
    isConnected: readiness.available, whatsappNumber: config?.whatsappNumber || null,
    accountSid: null, connectionStatus: readiness.reason, lastChecked: null,
    error: readiness.available ? undefined : serviceReasonText(readiness.reason, false),
  };
}

export async function getAuthToken(): Promise<string | null> {
  const creds = await getTwilioCredentials();
  return creds?.authToken || null;
}

export function buildCanonicalWebhookUrl(req: { protocol: string; get: (header: string) => string | undefined; originalUrl: string }): string {
  const forwardedProto = req.get('x-forwarded-proto');
  const protocol = forwardedProto || req.protocol;
  const host = req.get('host') || '';
  return `${protocol}://${host}${req.originalUrl}`;
}

export function validateTwilioRequest(
  authToken: string,
  signature: string,
  url: string,
  params: Record<string, string>
): boolean {
  try {
    return Twilio.validateRequest(authToken, signature, url, params);
  } catch (error) {
    console.error('[WHATSAPP] Signature validation error:', error);
    return false;
  }
}
