import 'dotenv/config';
import { resolve } from 'node:path';
import { DEFAULT_MAX_IMAGE_UPLOAD_MB, MAX_IMAGE_UPLOAD_MB } from './image-upload.js';

export type NodeEnvironment = 'development' | 'test' | 'production';
export type SameSitePolicy = 'lax' | 'strict' | 'none';

export interface AppConfig {
  nodeEnv: NodeEnvironment;
  port: number;
  trustProxyHops: number;
  mongodbUri: string;
  mongodbUsername?: string;
  mongodbPassword?: string;
  mongodbAuthSource: string;
  mongodbServerSelectionTimeoutMs: number;
  frontendOrigin: string;
  jwtSecret: string;
  googleClientId?: string;
  recoveryGmailAddress?: string;
  recoveryGmailAppPassword?: string;
  elevenLabsApiKey?: string;
  dailySoundUserLimit: number;
  dailySoundAppLimit: number;
  mongooseAutoIndex: boolean;
  sessionCookieName: string;
  sessionTtlDays: number;
  sessionCookieSameSite: SameSitePolicy;
  sessionCookieSecure: boolean;
  generationEnabled: boolean;
  geminiVideoKey?: string;
  huggingFaceToken?: string;
  /** Optional separate Hugging Face account for Tạo 3D, so it does not share ZeroGPU quota with motion video. */
  huggingFaceToken3d?: string;
  geminiVideoModel: string;
  promptTranslationEnabled: boolean;
  cloudflareAccountId?: string;
  cloudflareApiToken?: string;
  cloudinaryCloudName?: string;
  cloudinaryApiKey?: string;
  cloudinaryApiSecret?: string;
  cloudinaryAccountAlias: string;
  cloudinaryTimeoutMs: number;
  maxImageUploadMb: number;
  storageNamespace: string;
  dailyUserLimit: number;
  dailyAppLimit: number;
  generationWorkerConcurrency: number;
  imageStorageDir: string;
}

export class EnvironmentValidationError extends Error {
  readonly name = 'EnvironmentValidationError';
  constructor(message: string) {
    super(message);
  }
}

type EnvSource = Record<string, string | undefined>;

function readInteger(source: EnvSource, key: string, fallback: number, min: number, max: number): number {
  const raw = source[key];
  if (raw === undefined || raw.trim() === '') return fallback;
  if (!/^\d+$/.test(raw.trim())) {
    throw new EnvironmentValidationError(`${key} must be an integer between ${min} and ${max}.`);
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new EnvironmentValidationError(`${key} must be an integer between ${min} and ${max}.`);
  }
  return value;
}

function readBoolean(source: EnvSource, key: string, fallback: boolean): boolean {
  const raw = source[key];
  if (raw === undefined || raw.trim() === '') return fallback;
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  throw new EnvironmentValidationError(`${key} must be true or false.`);
}

function readOrigin(source: EnvSource): string {
  const value = source.FRONTEND_ORIGIN?.trim() || 'http://localhost:5173';
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new EnvironmentValidationError('FRONTEND_ORIGIN must be a valid absolute origin URL.');
  }
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.origin !== value.replace(/\/$/, '')) {
    throw new EnvironmentValidationError('FRONTEND_ORIGIN must contain only an http(s) origin without a path.');
  }
  return parsed.origin;
}

export function validateEnv(source: EnvSource = process.env): AppConfig {
  const rawNodeEnv = source.NODE_ENV?.trim() || 'development';
  if (!['development', 'test', 'production'].includes(rawNodeEnv)) {
    throw new EnvironmentValidationError('NODE_ENV must be development, test, or production.');
  }
  const nodeEnv = rawNodeEnv as NodeEnvironment;

  const mongodbUri = source.MONGODB_URI?.trim();
  if (!mongodbUri) throw new EnvironmentValidationError('MONGODB_URI is required.');
  if (!/^(mongodb|mongodb\+srv):\/\//i.test(mongodbUri)) {
    throw new EnvironmentValidationError('MONGODB_URI must use the mongodb:// or mongodb+srv:// scheme.');
  }

  const jwtSecret = source.JWT_SECRET;
  if (!jwtSecret || Buffer.byteLength(jwtSecret, 'utf8') < 32) {
    throw new EnvironmentValidationError('JWT_SECRET must contain at least 32 bytes.');
  }

  const sameSiteRaw = source.SESSION_COOKIE_SAME_SITE?.trim().toLowerCase() || 'lax';
  if (!['lax', 'strict', 'none'].includes(sameSiteRaw)) {
    throw new EnvironmentValidationError('SESSION_COOKIE_SAME_SITE must be lax, strict, or none.');
  }
  const sessionCookieSecure = readBoolean(source, 'SESSION_COOKIE_SECURE', nodeEnv === 'production');
  if (sameSiteRaw === 'none' && !sessionCookieSecure) {
    throw new EnvironmentValidationError('SESSION_COOKIE_SECURE must be true when SESSION_COOKIE_SAME_SITE is none.');
  }

  if (nodeEnv === 'production' && !sessionCookieSecure) throw new EnvironmentValidationError('SESSION_COOKIE_SECURE must be true in production.');

  const mongodbUsername = source.MONGODB_USERNAME?.trim() || undefined;
  const mongodbPassword = source.MONGODB_PASSWORD;
  if ((mongodbUsername === undefined) !== (mongodbPassword === undefined) || mongodbPassword === '')
    throw new EnvironmentValidationError('MONGODB_USERNAME and MONGODB_PASSWORD must be set together.');
  const cloudKeys = ['CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET'] as const;
  const hasCloud = cloudKeys.some(key => Boolean(source[key]?.trim()));
  if (hasCloud) for (const key of cloudKeys)
    if (!source[key]?.trim()) throw new EnvironmentValidationError(key + ' is required when configuring Cloudinary.');
  if (source.CLOUDINARY_CLOUD_NAME?.trim() && !/^[a-zA-Z0-9_-]+$/.test(source.CLOUDINARY_CLOUD_NAME.trim()))
    throw new EnvironmentValidationError('CLOUDINARY_CLOUD_NAME is invalid.');
  const generationEnabled = readBoolean(source, 'GENERATION_ENABLED', false);
  const promptTranslationEnabled = readBoolean(source, 'PROMPT_TRANSLATION_ENABLED', false);
  if (generationEnabled) {
    for (const key of ['CLOUDFLARE_ACCOUNT_ID','CLOUDFLARE_API_TOKEN', ...cloudKeys])
      if (!source[key]?.trim()) throw new EnvironmentValidationError(key + ' is required when GENERATION_ENABLED=true.');
    if (!/^[a-f0-9]{32}$/i.test(source.CLOUDFLARE_ACCOUNT_ID!.trim())) throw new EnvironmentValidationError('CLOUDFLARE_ACCOUNT_ID is invalid.');
  }
  // Motion video is always available in development; other environments must opt in explicitly.
  const videoEnabled = nodeEnv === 'development' || readBoolean(source, 'VIDEO_ENABLED', false);
  if (nodeEnv !== 'development' && videoEnabled) {
    for (const key of ['GEMINI_VIDEO_API_KEY', 'HUGGINGFACE_TOKEN', ...cloudKeys])
      if (!source[key]?.trim()) throw new EnvironmentValidationError(key + ' is required when VIDEO_ENABLED=true.');
    if (!/^hf_[A-Za-z0-9]+$/.test(source.HUGGINGFACE_TOKEN!.trim())) throw new EnvironmentValidationError('HUGGINGFACE_TOKEN is invalid.');
  }
  const huggingFaceToken3d = source.HUGGINGFACE_TOKEN_3D?.trim() || undefined;
  if (huggingFaceToken3d && !/^hf_[A-Za-z0-9]+$/.test(huggingFaceToken3d)) throw new EnvironmentValidationError('HUGGINGFACE_TOKEN_3D is invalid.');
  const cloudinaryAccountAlias =source.CLOUDINARY_ACCOUNT_ALIAS?.trim() || 'demo-primary';
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(cloudinaryAccountAlias)) throw new EnvironmentValidationError('CLOUDINARY_ACCOUNT_ALIAS is invalid.');
  const cookieName = source.SESSION_COOKIE_NAME?.trim() || 'flux_session';
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(cookieName)) throw new EnvironmentValidationError('SESSION_COOKIE_NAME is invalid.');
  const storageNamespace = source.IMAGE_STORAGE_NAMESPACE?.trim() || 'flux-studio/local';
  if ((storageNamespace.length > 100 || !/^[a-z0-9_-]+(?:\/[a-z0-9_-]+)*$/.test(storageNamespace))) throw new EnvironmentValidationError('IMAGE_STORAGE_NAMESPACE is invalid.');
  return {
    nodeEnv,
    port: readInteger(source, 'PORT', 3000, 1, 65535),
    trustProxyHops: readInteger(source, 'TRUST_PROXY_HOPS', 0, 0, 3),
    mongodbUri,
    mongodbUsername, mongodbPassword,
    mongodbAuthSource: source.MONGODB_AUTH_SOURCE?.trim() || 'admin',
    mongodbServerSelectionTimeoutMs: readInteger(source, 'MONGODB_SERVER_SELECTION_TIMEOUT_MS', 5000, 100, 120000),
    frontendOrigin: readOrigin(source),
    jwtSecret,
    googleClientId: source.GOOGLE_CLIENT_ID?.trim() || undefined,
    recoveryGmailAddress: source.RECOVERY_GMAIL_ADDRESS?.trim() || undefined,
    recoveryGmailAppPassword: source.RECOVERY_GMAIL_APP_PASSWORD?.replace(/\s/g, "") || undefined,
    elevenLabsApiKey: source.ELEVENLABS_API_KEY?.trim() || undefined,
    dailySoundUserLimit: readInteger(source, 'DAILY_SOUND_USER_LIMIT', 15, 1, 10000),
    dailySoundAppLimit: readInteger(source, 'DAILY_SOUND_APP_LIMIT', 100, 1, 10000),
    mongooseAutoIndex: readBoolean(source, 'MONGOOSE_AUTO_INDEX', nodeEnv !== 'production'),
    sessionCookieName: cookieName,
    sessionTtlDays: readInteger(source, 'SESSION_TTL_DAYS', 7, 1, 365),
    sessionCookieSameSite: sameSiteRaw as SameSitePolicy,
    sessionCookieSecure,
    generationEnabled, promptTranslationEnabled, storageNamespace,
    geminiVideoKey: videoEnabled ? source.GEMINI_VIDEO_API_KEY?.trim() || undefined : undefined,
    huggingFaceToken: videoEnabled ? source.HUGGINGFACE_TOKEN?.trim() || undefined : undefined,
    huggingFaceToken3d,
    geminiVideoModel: source.GEMINI_VIDEO_MODEL?.trim() || "gemini-omni-1.2-flash",
    cloudflareAccountId: source.CLOUDFLARE_ACCOUNT_ID?.trim(), cloudflareApiToken: source.CLOUDFLARE_API_TOKEN?.trim(),
    cloudinaryCloudName: source.CLOUDINARY_CLOUD_NAME?.trim() || undefined,
    cloudinaryApiKey: source.CLOUDINARY_API_KEY?.trim() || undefined,
    cloudinaryApiSecret: source.CLOUDINARY_API_SECRET?.trim() || undefined,
    cloudinaryAccountAlias,
    cloudinaryTimeoutMs: readInteger(source, 'CLOUDINARY_TIMEOUT_MS', 30000, 1000, 120000),
    maxImageUploadMb: readInteger(source, 'MAX_IMAGE_UPLOAD_MB', DEFAULT_MAX_IMAGE_UPLOAD_MB, 1, MAX_IMAGE_UPLOAD_MB),
    dailyUserLimit: readInteger(source, 'DAILY_USER_LIMIT', 20, 1, 100), dailyAppLimit: readInteger(source, 'DAILY_APP_LIMIT', 20, 1, 100),
    generationWorkerConcurrency: readInteger(source, 'GENERATION_WORKER_CONCURRENCY', 3, 1, 4),
    imageStorageDir: resolve(source.IMAGE_STORAGE_DIR?.trim() || 'data/images'),
  };
}
