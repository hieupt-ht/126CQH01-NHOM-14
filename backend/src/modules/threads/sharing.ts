import { createHash, randomBytes } from "node:crypto";
import { pipeline } from "node:stream/promises";
import { Router, type RequestHandler, type Response } from "express";
import type { Types } from "mongoose";
import { z } from "zod";
import { AppError } from "../../errors/app-error.js";
import { GenerationModel, ImageModel, ThreadModel, UserModel } from "../../models/index.js";
import type { ThreadShare } from "../../models/thread.model.js";
import type { StorageRegistry } from "../../storage/storage.js";
import { parseInput, principal, requireSession, type AuthConfig } from "../auth/auth.js";
import { objectId } from "../product/http-helpers.js";

const shareAccess = z.object({
  mode: z.enum(["invited", "link"]),
  emails: z.array(z.string().trim().toLowerCase().email().max(254)).max(10),
});
const shareInput = shareAccess.extend({
  revision: z.string().regex(/^[a-f0-9]{64}$/),
}).strict().refine(({ mode, emails }) => mode === "invited" || emails.length === 0);
const shareVersion = z.string().regex(/^[a-f0-9]{48}$/);

async function invitedAccounts(emails: string[], userId: Types.ObjectId) {
  if (!emails.length) return [];
  const recipients = [...new Set(emails)];
  const invited = await UserModel.find({
    email: { $in: recipients }, status: "active", _id: { $ne: userId },
  }).select("_id").lean();
  if (invited.length !== recipients.length) {
    throw new AppError(422, "INVALID_RECIPIENTS", "Hãy kiểm tra email người nhận. Mỗi người cần có tài khoản FLUX Studio.");
  }
  return invited.map(({ _id }) => _id);
}

const missingShare = () => new AppError(404, "NOT_FOUND", "Liên kết chia sẻ không tồn tại hoặc đã bị thu hồi.");
const changedShare = () => new AppError(409, "SHARE_CHANGED", "Cuộc trò chuyện hoặc bản chia sẻ vừa thay đổi. Hãy mở lại để xem bản mới nhất.");
const protectShare: RequestHandler = (_request, response, next) => {
  response.set({ "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" });
  next();
};

async function buildSnapshot(userId: Types.ObjectId, threadId: Types.ObjectId, title: string) {
  const limit = 200;
  const jobs = await GenerationModel.find({ userId, threadId })
    .sort({ createdAt: 1, _id: 1 }).limit(limit + 1).select("originalPrompt imageId").lean();
  if (jobs.length > limit) throw new AppError(422, "SHARE_TOO_LONG", "Chỉ hỗ trợ chia sẻ cuộc trò chuyện có tối đa 200 yêu cầu tạo ảnh.");
  const images = await ImageModel.find({
    userId, deletedAt: null, _id: { $in: jobs.flatMap(({ imageId }) => imageId ? [imageId] : []) },
  }).select("_id").lean();
  const available = new Set(images.map(({ _id }) => String(_id)));
  return {
    title,
    entries: jobs.map(({ originalPrompt, imageId }) => ({
      prompt: originalPrompt,
      imageId: imageId && available.has(String(imageId)) ? imageId : null,
    })),
  };
}

function snapshotRevision(snapshot: Pick<ThreadShare, "title" | "entries">) {
  return createHash("sha256").update(JSON.stringify(snapshot)).digest("hex");
}

function snapshotDto(snapshot: Pick<ThreadShare, "title" | "entries">, imageUrlFor: (id: Types.ObjectId) => string) {
  return {
    title: snapshot.title,
    entries: snapshot.entries.map(({ prompt, imageId }) => ({
      prompt, imageUrl: imageId ? imageUrlFor(imageId) : null,
    })),
  };
}

function ownerShareDto(id: Types.ObjectId, share: ThreadShare) {
  const token = id + "." + share.token;
  return { token, mode: share.mode, invitedCount: share.invitedIds.length };
}

export function createShareManagementRouter(owner: (response: Response) => Types.ObjectId) {
  const router = Router();
  router.get("/:id/share", protectShare, async (request, response) => {
    const id = objectId(request.params.id);
    const userId = owner(response);
    const thread = await ThreadModel.findOne({ _id: id, userId, hiddenAt: null }).select("title +share").lean();
    if (!thread) throw new AppError(404, "NOT_FOUND", "Không tìm thấy cuộc tạo ảnh.");
    const snapshot = thread.share ?? await buildSnapshot(userId, id, thread.title);
    response.json({ success: true, data: {
      preview: snapshotDto(snapshot, (imageId) => "/api/v1/images/" + imageId + "/content"),
      revision: thread.share ? null : snapshotRevision(snapshot),
      share: thread.share ? ownerShareDto(id, thread.share) : null,
    } });
  });

  router.post("/:id/share", protectShare, async (request, response) => {
    const id = objectId(request.params.id);
    const userId = owner(response);
    const { mode, emails, revision } = parseInput(shareInput, request.body);
    const filter = { _id: id, userId, hiddenAt: null, share: { $exists: false } };
    const thread = await ThreadModel.findOne(filter).select("title").lean();
    if (!thread) throw changedShare();
    const snapshot = await buildSnapshot(userId, id, thread.title);
    if (snapshotRevision(snapshot) !== revision) throw changedShare();
    if (!snapshot.entries.length) throw new AppError(422, "SHARE_EMPTY", "Cuộc trò chuyện chưa có mô tả để chia sẻ.");
    const invitedIds = await invitedAccounts(emails, userId);
    const share = { ...snapshot, mode, invitedIds, token: randomBytes(24).toString("hex") };
    const result = await ThreadModel.updateOne({ ...filter, title: snapshot.title }, { $set: { share } });
    if (!result.modifiedCount) throw changedShare();
    response.status(201).json({ success: true, data: ownerShareDto(id, share) });
  });

  router.patch("/:id/share", protectShare, async (request, response) => {
    const id = objectId(request.params.id);
    const userId = owner(response);
    const version = parseInput(shareVersion, request.query.version);
    const { mode, emails, append } = parseInput(
      shareAccess.partial({ emails: true }).extend({ append: z.boolean().optional() }).strict()
        .refine((input) => input.mode === "invited" || (!input.append && !input.emails?.length)),
      request.body,
    );
    const filter = { _id: id, userId, hiddenAt: null, "share.token": version };
    const thread = await ThreadModel.findOne(filter).select("userId +share").lean();
    if (!thread?.share) throw missingShare();
    const current = thread.share;
    const resolved = await invitedAccounts(emails ?? [], userId);
    const invitedIds = append
      ? [...new Map([...current.invitedIds, ...resolved].map((account) => [String(account), account])).values()]
      : emails && mode === "invited" ? resolved : current.invitedIds;
    if (invitedIds.length > 10) {
      throw new AppError(422, "TOO_MANY_RECIPIENTS", "Mỗi liên kết hỗ trợ tối đa 10 người được mời.");
    }
    const result = await ThreadModel.updateOne({
      ...filter, "share.mode": current.mode, "share.invitedIds": current.invitedIds,
    }, { $set: { "share.mode": append ? current.mode : mode, "share.invitedIds": invitedIds } });
    if (!result.matchedCount) throw changedShare();
    response.json({ success: true, data: {
      token: id + "." + version, mode: append ? current.mode : mode, invitedCount: invitedIds.length,
    } });
  });

  router.delete("/:id/share", protectShare, async (request, response) => {
    const token = parseInput(shareVersion, request.query.version);
    const result = await ThreadModel.updateOne(
      { _id: objectId(request.params.id), userId: owner(response), hiddenAt: null, "share.token": token },
      { $unset: { share: "" } },
    );
    if (!result.modifiedCount) throw missingShare();
    response.status(204).end();
  });
  return router;
}

export function createShareViewerRouter(config: AuthConfig, registry?: StorageRegistry) {
  const router = Router();
  const session = requireSession(config);
  const loadShare: RequestHandler = async (request, response, next) => {
    const match = /^([a-f0-9]{24})\.([a-f0-9]{48})$/.exec(String(request.params.token));
    if (!match) throw missingShare();
    const thread = await ThreadModel.findOne({
      _id: match[1], hiddenAt: null, "share.token": match[2],
    }).select("userId +share").lean();
    if (!thread?.share) throw missingShare();
    response.locals.sharedThread = thread;
    if (thread.share.mode === "link") return next();
    session(request, response, (error?: unknown) => {
      if (error) return next(error);
      const id = principal(response).user._id;
      if (!thread.userId.equals(id) && !thread.share?.invitedIds.some((invited) => invited.equals(id))) {
        return next(new AppError(403, "SHARE_FORBIDDEN", "Tài khoản đang đăng nhập chưa được mời xem cuộc trò chuyện này."));
      }
      next();
    });
  };

  router.get("/:token", protectShare, loadShare, (request, response) => {
    const { share } = response.locals.sharedThread as { share: ThreadShare };
    response.json({ success: true, data: snapshotDto(share, (id) =>
      "/api/v1/shared-threads/" + request.params.token + "/images/" + id) });
  });
  router.get("/:token/images/:imageId", protectShare, loadShare, async (request, response) => {
    const { share, userId } = response.locals.sharedThread as { share: ThreadShare; userId: Types.ObjectId };
    const id = objectId(request.params.imageId);
    if (!share.entries.some(({ imageId }) => imageId?.equals(id))) throw missingShare();
    const image = await ImageModel.findOne({ _id: id, userId, deletedAt: null });
    if (!image) throw missingShare();
    if (!registry) throw new AppError(503, "STORAGE_NOT_CONFIGURED", "Kho ảnh hiện chưa sẵn sàng.");
    const stream = await registry.forObject(image.storage).openRead(image.storage);
    response.set({ "Content-Type": "image/" + image.format, "Content-Length": String(image.bytes), "X-Content-Type-Options": "nosniff" });
    await pipeline(stream, response);
  });
  return router;
}
