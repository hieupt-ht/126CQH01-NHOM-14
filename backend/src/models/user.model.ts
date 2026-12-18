import mongoose, { type HydratedDocument, type Types } from 'mongoose';
import type { StoredObject } from '../storage/storage.js';

const { Schema } = mongoose;

export const USER_STATUSES = ['active', 'disabled'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

export interface User {
  avatar: { storage: StoredObject; revision: string; bytes: number } | null;
  avatarPendingDeletion: StoredObject[];
  displayName: string;
  email: string;
  passwordHash?: string;
  googleSubject?: string;
  status: UserStatus;
  activeGenerationId: Types.ObjectId | null;
  activeGenerationCount: number;
  lastGenerationAt: Date | null;
  welcomePending?: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export type UserDocument = HydratedDocument<User>;

const userSchema = new Schema<User>(
  {
    displayName: { type: String, required: true, trim: true, minlength: 1, maxlength: 80 },
    email: { type: String, required: true, trim: true, lowercase: true },
    passwordHash: { type: String, required(this: User) { return !this.googleSubject; }, select: false },
    googleSubject: { type: String, select: false },
    status: { type: String, enum: USER_STATUSES, default: 'active', required: true },
    activeGenerationId: { type: Schema.Types.ObjectId, ref: 'Generation', default: null },
    activeGenerationCount: { type: Number, default: 0, min: 0, max: 3 },
    lastGenerationAt: { type: Date, default: null },
    welcomePending: { type: Boolean },
    avatar: { type: new Schema({
      storage: { type: new Schema({ provider: { type: String, required: true }, accountAlias: String, container: String, key: { type: String, required: true }, version: String, deliveryMode: { type: String, enum: ['private'], required: true } }, { _id: false }), required: true },
      revision: { type: String, required: true, match: /^[a-f0-9]{32}$/ },
      bytes: { type: Number, required: true, min: 1 },
    }, { _id: false }), default: null },
    avatarPendingDeletion: { type: [new Schema({ provider: String, accountAlias: String, container: String, key: String, version: String, deliveryMode: String }, { _id: false })], default: () => [] },
  },
  {
    collection: 'users',
    autoIndex: false,
    timestamps: true,
    toJSON: {
      transform: (_document, result) => {
        Reflect.deleteProperty(result, 'passwordHash');
        Reflect.deleteProperty(result, '__v');
        return result;
      },
    },
    toObject: {
      transform: (_document, result) => {
        Reflect.deleteProperty(result, 'passwordHash');
        Reflect.deleteProperty(result, '__v');
        return result;
      },
    },
  },
);

userSchema.index({ googleSubject: 1 }, { unique: true, sparse: true, name: 'users_google_subject_unique' });
userSchema.index({ email: 1 }, { unique: true, name: 'users_email_unique' });

export const UserModel: mongoose.Model<User> = (mongoose.models.User as mongoose.Model<User> | undefined) ?? mongoose.model<User>('User', userSchema);
