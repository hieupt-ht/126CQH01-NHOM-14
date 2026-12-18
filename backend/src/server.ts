import { ModelService, trellisGenerator } from "./modules/model3d/model3d.js";
import { VideoExperiment } from "./modules/video/video.js";
import { VideoStorage } from "./modules/video/video-storage.js";
import { GenerationService } from './modules/generations/service.js';
import { AvatarService } from './modules/profile/avatar.js';
import { CloudflareProvider } from './providers/cloudflare.js';
import { CloudflarePromptTranslator } from './providers/prompt-translation.js';
import { CloudinaryImageStorage, StorageRegistry } from './storage/storage.js';
import { configureCloudinary, getCloudinaryClient } from './config/cloudinary.js';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Server } from 'node:http';
import mongoose from 'mongoose';
import { createApp } from './app.js';
import { AppConfig, validateEnv } from './config/env.js';
import { connectMongo, disconnectMongo } from './config/database.js';
import { createDeclaredIndexes } from './models/index.js';

const workers = new WeakMap<Server, GenerationService>();

export async function startServer(config: AppConfig = validateEnv()): Promise<Server> {
  await connectMongo(config.mongodbUri, {
    serverSelectionTimeoutMS: config.mongodbServerSelectionTimeoutMs,
    ...(config.mongodbUsername !== undefined && config.mongodbPassword !== undefined
      ? { auth: { username: config.mongodbUsername, password: config.mongodbPassword }, authSource: config.mongodbAuthSource }
      : {}),
  });

  try {
    if (config.generationEnabled) {
      const hello = await mongoose.connection.db!.admin().command({ hello: 1 });
      if ((!hello.setName && hello.msg !== 'isdbgrid') || !hello.isWritablePrimary)
        throw new Error('Image generation requires a writable MongoDB replica set or sharded cluster.');
    }
    if (config.mongooseAutoIndex) await createDeclaredIndexes();
    const hasStorage = Boolean(config.cloudinaryCloudName && config.cloudinaryApiKey && config.cloudinaryApiSecret);
    if (hasStorage) configureCloudinary(config);
    const storage = hasStorage ? new CloudinaryImageStorage(getCloudinaryClient(), config.cloudinaryAccountAlias, config.storageNamespace, config.maxImageUploadMb, config.cloudinaryTimeoutMs) : undefined;
    const registry = new StorageRegistry(storage ? new Map([['cloudinary:' + config.cloudinaryAccountAlias, storage]]) : new Map());
    const generations = storage ? new GenerationService(new CloudflareProvider(config.cloudflareAccountId ?? '', config.cloudflareApiToken ?? ''), storage,
      { userLimit: config.dailyUserLimit, appLimit: config.dailyAppLimit, cooldownMs: 3000, checkpointDir: config.imageStorageDir, workerConcurrency: config.generationWorkerConcurrency }, registry, config.generationEnabled,
      config.promptTranslationEnabled && config.cloudflareAccountId && config.cloudflareApiToken
        ? new CloudflarePromptTranslator(config.cloudflareAccountId, config.cloudflareApiToken)
        : undefined,
      config.promptTranslationEnabled) : undefined;
    const videoStorage = hasStorage ? new VideoStorage(getCloudinaryClient(), config.storageNamespace, config.cloudinaryTimeoutMs) : undefined;
    const model3dToken = config.huggingFaceToken3d ?? config.huggingFaceToken;
    const models = storage
      ? new ModelService(registry, config.imageStorageDir, config.jwtSecret, model3dToken ? trellisGenerator(model3dToken) : undefined)
      : undefined;
    const video = config.geminiVideoKey && storage
      ? new VideoExperiment(config.geminiVideoKey, config.geminiVideoModel, registry, config.huggingFaceToken, videoStorage, undefined, config.elevenLabsApiKey, undefined,
        { user: config.dailySoundUserLimit, app: config.dailySoundAppLimit })
      : undefined;
    const server = createApp(config, { models, video, generations: config.generationEnabled ? generations : undefined, avatars: storage ? new AvatarService(storage, registry) : undefined, registry, userLimit: config.dailyUserLimit, appLimit: config.dailyAppLimit }).listen(config.port, '0.0.0.0');
    if (generations) { workers.set(server, generations); generations.start(); }
    await once(server, 'listening');
    void video?.recoverSavedVideos().catch(() => console.warn("Video storage recovery could not complete."));
    console.info(`Backend listening on port ${config.port}.`);
    return server;
  } catch (error) {
    await disconnectMongo();
    throw error;
  }
}

export async function shutdown(server: Server): Promise<void> {
  await workers.get(server)?.stop();
  await new Promise<void>((resolveClose, rejectClose) => {
    server.close((error) => (error ? rejectClose(error) : resolveClose()));
  });
  await disconnectMongo();
}

async function run(): Promise<void> {
  const config = validateEnv();
  const server = await startServer(config);
  let shuttingDown = false;

  const handleSignal = (signal: NodeJS.Signals): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.info(`Received ${signal}; shutting down gracefully.`);
    void shutdown(server).catch(async () => {
      console.error('Graceful shutdown failed.');
      await disconnectMongo().catch(() => undefined);
      process.exitCode = 1;
    });
  };

  process.once('SIGINT', handleSignal);
  process.once('SIGTERM', handleSignal);
}

const entryPath = process.argv[1];
if (entryPath && import.meta.url === pathToFileURL(resolve(entryPath)).href) {
  void run().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : 'Unknown startup failure.';
    console.error(`Backend startup failed: ${message}`);
    process.exitCode = 1;
  });
}
