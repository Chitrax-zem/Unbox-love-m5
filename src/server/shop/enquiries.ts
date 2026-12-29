import mongoose from 'mongoose';
import type { GiftEnquiry, GiftStore } from '@/lib/shop/enquiries';

const collection = () => mongoose.connection.db!.collection<GiftEnquiry & { _id: string }>('giftEnquiries');

export const giftStore: GiftStore = {
  async save(row) {
    await collection().updateOne({ _id: row.reference }, { $setOnInsert: row }, { upsert: true });
  },
  async list(status, skip) {
    return collection().find({ status }, { projection: { _id: 0 } })
      .sort({ created: -1, _id: 1 }).skip(skip).limit(11).toArray();
  },
  async change({ reference, version, status }) {
    const result = await collection().updateOne({ _id: reference, version }, { $set: { status }, $inc: { version: 1 } });
    return result.modifiedCount === 1;
  },
};
