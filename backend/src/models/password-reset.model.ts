import mongoose from "mongoose";

const schema = new mongoose.Schema({
  _id: { type: String, required: true },
  codeHash: { type: String, required: true },
  expiresAt: { type: Date, required: true },
  attempts: { type: Number, required: true },
  resendAt: { type: Date, required: true },
}, { autoIndex: false, versionKey: false });
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0, name: "password_reset_expiry_ttl" });

export const PasswordResetModel = mongoose.model("PasswordReset", schema);
