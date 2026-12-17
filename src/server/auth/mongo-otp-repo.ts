import { Types } from 'mongoose';
import { User } from '../models/user';
import { createMongoOtpStore } from './otp-operations';
import type { EmailOtpRecord } from '../../lib/auth/verification/otp';

export const mongoEmailOtpStore = createMongoOtpStore({
  async read(filter) {
    const doc = await User.findOne({ ...filter, _id: new Types.ObjectId(filter._id) }).select('+emailOtp').lean<{ emailOtp?: EmailOtpRecord } | null>();
    return doc?.emailOtp ?? null;
  },
  async update(filter, update) {
    const result = await User.updateOne({ ...filter, _id: new Types.ObjectId(filter._id) }, update, { runValidators: true, strict: 'throw' });
    return result.modifiedCount === 1;
  },
});
