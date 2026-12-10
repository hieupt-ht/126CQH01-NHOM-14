import mongoose, { type ClientSession, type Types } from "mongoose";
import { AppError } from "../../errors/app-error.js";
import { GenerationModel, ThreadModel, UserModel } from "../../models/index.js";

export const MAX_ACTIVE_GENERATIONS = 3;
const UNFINISHED_STATUSES = ["queued", "processing", "saving"] as const;

type LockInput = {
  userId: Types.ObjectId;
  threadId: Types.ObjectId;
  generationId: Types.ObjectId;
  now: Date;
  cooldownMs: number;
};

/**
 * Must run inside the accept transaction, before quota reservation.
 * Order (spec 5.3): user cooldown, per-thread lock, per-user active cap.
 */
export async function acquireGenerationLocks(input: LockInput, session: ClientSession): Promise<void> {
  const { userId, threadId, generationId, now, cooldownMs } = input;
  // Threshold from the clock at query time (not `now`): a transaction retried after a write
  // conflict must compare against the winner's lastGenerationAt, which may be later than `now`.
  const cooldownThreshold = new Date(Date.now() - cooldownMs);
  const user = await UserModel.updateOne(
    {
      _id: userId,
      status: "active",
      $or: [{ lastGenerationAt: null }, { lastGenerationAt: { $lte: cooldownThreshold } }],
    },
    { $set: { lastGenerationAt: now } },
    { session },
  );
  if (!user.matchedCount)
    throw new AppError(409, "GENERATION_IN_PROGRESS", "Bạn đang gửi quá nhanh. Vui lòng thử lại sau giây lát.");

  const thread = await ThreadModel.updateOne(
    { _id: threadId, userId, activeGenerationId: null },
    { $set: { activeGenerationId: generationId, lastActivityAt: now } },
    { session },
  );
  if (!thread.modifiedCount)
    throw new AppError(409, "THREAD_BUSY", "Lần tạo trước trong cuộc này chưa xong.");

  // Schema min/max do not run on atomic updates: the filter is the cap. Users created before
  // the counter existed have no field yet; $inc treats it as 0.
  const counter = await UserModel.updateOne(
    {
      _id: userId,
      $or: [{ activeGenerationCount: { $lt: MAX_ACTIVE_GENERATIONS } }, { activeGenerationCount: { $exists: false } }],
    },
    { $inc: { activeGenerationCount: 1 } },
    { session },
  );
  if (!counter.modifiedCount)
    throw new AppError(409, "TOO_MANY_ACTIVE_GENERATIONS", `Bạn đang có ${MAX_ACTIVE_GENERATIONS} lần tạo chưa xong.`);
}

/**
 * Must run in the same transaction as the job's terminal transition, which callers guard so it
 * happens once per job. The counter is decremented only when this job's thread lock is released.
 */
export async function releaseGenerationLocks(
  job: { _id: Types.ObjectId; userId: Types.ObjectId; threadId?: Types.ObjectId | null },
  session: ClientSession,
): Promise<void> {
  if (job.threadId) {
    const thread = await ThreadModel.updateOne(
      { _id: job.threadId, activeGenerationId: job._id },
      { $set: { activeGenerationId: null } },
      { session },
    );
    if (thread.modifiedCount)
      await UserModel.updateOne(
        { _id: job.userId, activeGenerationCount: { $gt: 0 } },
        { $inc: { activeGenerationCount: -1 } },
        { session },
      );
    return;
  }
  // Legacy job (accepted before threads). While the old per-user flag still names it, the job
  // was never added to the counter (reconcile clears the flag and counts it in one step).
  const legacyFlag = await UserModel.updateOne(
    { _id: job.userId, activeGenerationId: job._id },
    { $set: { activeGenerationId: null } },
    { session },
  );
  if (!legacyFlag.modifiedCount)
    await UserModel.updateOne(
      { _id: job.userId, activeGenerationCount: { $gt: 0 } },
      { $inc: { activeGenerationCount: -1 } },
      { session },
    );
}

/**
 * Rebuilds lock state from unfinished jobs. Runs once at worker start so jobs left running across
 * an upgrade or crash cannot keep a thread or user stuck.
 */
export async function reconcileGenerationLocks(): Promise<void> {
  const unfinished = await GenerationModel.find({ status: { $in: UNFINISHED_STATUSES } })
    .select({ _id: 1, userId: 1, threadId: 1 })
    .lean();
  const unfinishedIds = unfinished.map((job) => job._id);

  // Threads pointing at a job that is no longer unfinished: clear (a finished job never reopens).
  await ThreadModel.updateMany(
    { activeGenerationId: { $ne: null, $nin: unfinishedIds } },
    { $set: { activeGenerationId: null } },
  );
  for (const job of unfinished) {
    if (!job.threadId) continue;
    const locked = await ThreadModel.updateOne(
      { _id: job.threadId, userId: job.userId, activeGenerationId: null },
      { $set: { activeGenerationId: job._id } },
    );
    if (!locked.modifiedCount) continue;
    // The job may have finished between the read and the lock; undo so the thread is not stuck.
    const current = await GenerationModel.findById(job._id).select({ status: 1 }).lean();
    if (!current || !(UNFINISHED_STATUSES as readonly string[]).includes(current.status))
      await ThreadModel.updateOne({ _id: job.threadId, activeGenerationId: job._id }, { $set: { activeGenerationId: null } });
  }

  const userIds = new Map<string, Types.ObjectId>();
  for (const job of unfinished) userIds.set(String(job.userId), job.userId);
  const flagged = await UserModel.find({
    $or: [{ activeGenerationId: { $ne: null } }, { activeGenerationCount: { $ne: 0 } }],
  }).select({ _id: 1 }).lean();
  for (const user of flagged) userIds.set(String(user._id), user._id);

  for (const userId of userIds.values()) {
    // Per-user transaction: a concurrent accept/release touches the same user document, so the
    // count and the write either see it or abort with a write conflict and retry.
    await mongoose.connection.transaction(async (session) => {
      const count = await GenerationModel.countDocuments({ userId, status: { $in: UNFINISHED_STATUSES } }).session(session);
      await UserModel.updateOne(
        { _id: userId },
        { $set: { activeGenerationCount: count, activeGenerationId: null } },
        { session },
      );
    });
  }
}
