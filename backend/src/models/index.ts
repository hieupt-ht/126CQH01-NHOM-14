import { PasswordResetModel } from './password-reset.model.js';
import { DailyUsageModel } from './daily-usage.model.js';
import { GenerationModel } from './generation.model.js';
import { ImageModel } from './image.model.js';
import { SessionModel } from './session.model.js';
import { ThreadModel } from './thread.model.js';
import { UserModel } from './user.model.js';

export { DailyUsageModel, GenerationModel, ImageModel, SessionModel, ThreadModel, UserModel };

/** Creates declared indexes without dropping or reconciling existing indexes. */
export async function createDeclaredIndexes(): Promise<void> {
  await Promise.all([
    UserModel.createIndexes(),
    PasswordResetModel.createIndexes(),
    SessionModel.createIndexes(),
    GenerationModel.createIndexes(),
    ImageModel.createIndexes(),
    DailyUsageModel.createIndexes(),
    ThreadModel.createIndexes(),
  ]);
}
