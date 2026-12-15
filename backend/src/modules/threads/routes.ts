import { Router, type Response } from "express";
import type { Types } from "mongoose";
import { z } from "zod";
import { AppError } from "../../errors/app-error.js";
import { GenerationModel, ImageModel, ThreadModel } from "../../models/index.js";
import type { ThreadDocument } from "../../models/thread.model.js";
import { parseInput } from "../auth/auth.js";
import { findContinuationImage } from "../generations/continuation.js";
import { cursorFor, englishPrompt, jobDto, objectId, pageQuery } from "../product/http-helpers.js";
import { forkTitle, threadTitleFromPrompt } from "./title.js";
import type { VideoExperiment } from "../video/video.js";
import { modelState } from "../model3d/model3d.js";

const notFound = () => new AppError(404, "NOT_FOUND", "Không tìm thấy cuộc tạo ảnh.");

export function threadDto(thread: ThreadDocument, extras: { coverImageId: string | null; forkedFromTitle?: string; titleEnglish?: string }) {
  return {
    id: String(thread._id),
    title: thread.title,
    titleEnglish: extras.titleEnglish,
    createdAt: thread.createdAt,
    lastActivityAt: thread.lastActivityAt,
    activeGenerationId: thread.activeGenerationId ? String(thread.activeGenerationId) : null,
    seedImageId: thread.seedImageId ? String(thread.seedImageId) : null,
    forkedFrom: thread.forkedFrom
      ? {
          threadId: String(thread.forkedFrom.threadId),
          ...(extras.forkedFromTitle === undefined ? {} : { title: extras.forkedFromTitle }),
        }
      : null,
    coverImageUrl: extras.coverImageId ? "/api/v1/images/" + extras.coverImageId + "/content" : null,
  };
}

/**
 * Thread routes. Must be mounted after session/CSRF middleware; every query is scoped to the
 * session owner and to visible (not hidden) threads. Never touches `activeGenerationId`: the
 * worker's release owns the thread lock and the per-user active counter.
 */
export function createThreadRouter(
  owner: (response: Response) => Types.ObjectId,
  videos?: Pick<VideoExperiment, "listForImages">,
): Router {
  const router = Router();

  async function visibleThread(id: unknown, response: Response) {
    const thread = await ThreadModel.findOne({ _id: objectId(id), userId: owner(response), hiddenAt: null });
    if (!thread) throw notFound();
    return thread;
  }

  async function toDtos(threads: ThreadDocument[], userId: Types.ObjectId) {
    const parentIds = threads.flatMap((thread) => (thread.forkedFrom ? [thread.forkedFrom.threadId] : []));
    const parents = parentIds.length
      ? await ThreadModel.find({ _id: { $in: parentIds }, userId, hiddenAt: null }).select("_id title")
      : [];
    const parentTitles = new Map(parents.map((parent) => [String(parent._id), parent.title]));
    return Promise.all(threads.map(async (thread) => {
      const [cover, firstJob] = await Promise.all([
        findContinuationImage(userId, thread),
        GenerationModel.findOne({ userId, threadId: thread._id })
          .sort({ createdAt: 1, _id: 1 }).select("originalPrompt submittedPrompt settings"),
      ]);
      const translated = firstJob && thread.title === threadTitleFromPrompt(firstJob.originalPrompt)
        ? englishPrompt(firstJob) : undefined;
      return threadDto(thread, {
        titleEnglish: translated ? threadTitleFromPrompt(translated) : undefined,
        coverImageId: cover ? String(cover._id) : null,
        forkedFromTitle: thread.forkedFrom ? parentTitles.get(String(thread.forkedFrom.threadId)) : undefined,
      });
    }));
  }

  router.get("/", async (request, response) => {
    const userId = owner(response);
    const { limit, filter } = pageQuery(request.query, "lastActivityAt");
    const threads = await ThreadModel.find({ userId, hiddenAt: null, ...filter })
      .sort({ lastActivityAt: -1, _id: -1 })
      .limit(limit + 1);
    response.json({
      success: true,
      data: {
        items: await toDtos(threads.slice(0, limit), userId),
        nextCursor: cursorFor(threads, limit, "lastActivityAt"),
      },
    });
  });

  router.get("/:id", async (request, response) => {
    const thread = await visibleThread(request.params.id, response);
    const [dto] = await toDtos([thread], owner(response));
    response.json({ success: true, data: dto });
  });

  router.get("/:id/generations", async (request, response) => {
    const userId = owner(response);
    const thread = await visibleThread(request.params.id, response);
    const { limit, filter } = pageQuery(request.query);
    const jobs = await GenerationModel.find({ userId, threadId: thread._id, ...filter })
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit + 1);
    const page = jobs.slice(0, limit);
    const images = await ImageModel.find({
      _id: { $in: page.map((job) => job.imageId).filter(Boolean) },
      userId,
      deletedAt: null,
    }).select("_id model3d");
    const available = new Set(images.map((image) => String(image._id)));
    const models = new Map(images.map((image) => [String(image._id), modelState(image).status]));
    const visible = new Set([String(thread._id)]);
    // Motion videos hang off their source image; without the video feature every list is empty.
    const videosByImage = videos ? await videos.listForImages(String(userId), [...available]) : new Map();
    response.json({
      success: true,
      data: {
        items: page.map((job) => ({
          ...jobDto(job, visible),
          imageDeleted: Boolean(job.imageId && !available.has(String(job.imageId))),
          model3d: models.get(String(job.imageId)) ?? "none",
          videos: job.imageId ? videosByImage.get(String(job.imageId)) ?? [] : [],
        })),
        nextCursor: cursorFor(jobs, limit),
      },
    });
  });

  router.patch("/:id", async (request, response) => {
    const id = objectId(request.params.id);
    const input = parseInput(z.object({ title: z.string().trim().min(1).max(120) }).strict(), request.body);
    const thread = await ThreadModel.findOneAndUpdate(
      { _id: id, userId: owner(response), hiddenAt: null },
      { $set: { title: input.title } },
      { returnDocument: "after", runValidators: true },
    );
    if (!thread) throw notFound();
    const [dto] = await toDtos([thread], owner(response));
    response.json({ success: true, data: dto });
  });

  router.delete("/:id", async (request, response) => {
    // Hiding only sets hiddenAt; a running job keeps its lock until the worker releases it.
    const result = await ThreadModel.updateOne(
      { _id: objectId(request.params.id), userId: owner(response), hiddenAt: null },
      { $set: { hiddenAt: new Date() } },
    );
    if (!result.matchedCount) throw notFound();
    response.status(204).end();
  });

  router.post("/:id/fork", async (request, response) => {
    const userId = owner(response);
    const id = objectId(request.params.id);
    const input = parseInput(z.object({ generationId: z.string() }).strict(), request.body);
    const parent = await ThreadModel.findOne({ _id: id, userId, hiddenAt: null });
    if (!parent) throw notFound();
    const job = await GenerationModel.findOne({
      _id: objectId(input.generationId),
      userId,
      threadId: parent._id,
      status: "succeeded",
      imageId: { $ne: null },
    });
    const image = job
      ? await ImageModel.findOne({ _id: job.imageId, userId, deletedAt: null }).select("_id")
      : null;
    if (!job || !image) throw new AppError(404, "NOT_FOUND", "Không tìm thấy ảnh để tách cuộc.");
    // No job, no quota, no provider call and no storage read (spec 5.3b).
    const thread = await ThreadModel.create({
      userId,
      title: forkTitle(parent.title),
      lastActivityAt: new Date(),
      seedImageId: image._id,
      forkedFrom: { threadId: parent._id, generationId: job._id, imageId: image._id },
    });
    response.status(201).json({
      success: true,
      data: threadDto(thread, { coverImageId: String(image._id), forkedFromTitle: parent.title }),
    });
  });

  return router;
}
