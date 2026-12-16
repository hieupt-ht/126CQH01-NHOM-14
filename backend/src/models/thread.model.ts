import mongoose, { type HydratedDocument, type Types } from 'mongoose';

const { Schema } = mongoose;

export interface ThreadForkOrigin {
  threadId: Types.ObjectId;
  generationId: Types.ObjectId;
  imageId: Types.ObjectId;
}

export interface Thread {
  userId: Types.ObjectId;
  title: string;
  createdAt: Date;
  lastActivityAt: Date;
  activeGenerationId: Types.ObjectId | null;
  forkedFrom: ThreadForkOrigin | null;
  seedImageId: Types.ObjectId | null;
  hiddenAt: Date | null;
  share?: ThreadShare;
}

export interface ThreadShareEntry {
  prompt: string;
  imageId: Types.ObjectId | null;
}

export interface ThreadShare {
  token: string;
  mode: 'invited' | 'link';
  invitedIds: Types.ObjectId[];
  title: string;
  entries: ThreadShareEntry[];
}

export type ThreadDocument = HydratedDocument<Thread>;

const forkOriginSchema = new Schema<ThreadForkOrigin>(
  {
    threadId: { type: Schema.Types.ObjectId, ref: 'Thread', required: true },
    generationId: { type: Schema.Types.ObjectId, ref: 'Generation', required: true },
    imageId: { type: Schema.Types.ObjectId, ref: 'Image', required: true },
  },
  { _id: false },
);

const threadSchema = new Schema<Thread>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
    title: { type: String, required: true, trim: true, minlength: 1, maxlength: 120 },
    lastActivityAt: { type: Date, required: true },
    activeGenerationId: { type: Schema.Types.ObjectId, ref: 'Generation', default: null },
    forkedFrom: { type: forkOriginSchema, default: null },
    seedImageId: { type: Schema.Types.ObjectId, ref: 'Image', default: null },
    hiddenAt: { type: Date, default: null },
    share: {
      type: new Schema<ThreadShare>({
        token: { type: String, required: true },
        mode: { type: String, enum: ['invited', 'link'], required: true },
        invitedIds: [{ type: Schema.Types.ObjectId, ref: 'User' }],
        title: { type: String, required: true },
        entries: [new Schema<ThreadShareEntry>({
          prompt: { type: String, required: true },
          imageId: { type: Schema.Types.ObjectId, default: null },
        }, { _id: false })],
      }, { _id: false }),
      select: false,
    },
  },
  { collection: 'threads', autoIndex: false, timestamps: { createdAt: true, updatedAt: false } },
);

threadSchema.index({ userId: 1, hiddenAt: 1, lastActivityAt: -1, _id: -1 }, { name: 'threads_user_activity' });

export const ThreadModel: mongoose.Model<Thread> = (mongoose.models.Thread as mongoose.Model<Thread> | undefined) ?? mongoose.model<Thread>('Thread', threadSchema);
