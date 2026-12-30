import 'server-only';
import mongoose, { Types } from 'mongoose';
import { BOOK_LIMIT, type AddressBook, type Recipient } from '@/lib/shop/address-book';

// getAuthDeps has connected the app's selected database before these operations.
// One document per account, independent of the immutable address on each order.
function books() {
  const db = mongoose.connection.db;
  if (!db) throw new Error('Database unavailable');
  return db.collection<{ _id: Types.ObjectId; entries: Recipient[] }>('customer_address_books');
}

export const mongoAddressBook: AddressBook = {
  async list(customer) {
    const doc = await books().findOne({ _id: new Types.ObjectId(customer) });
    return doc?.entries ?? [];
  },
  async save(customer, entry) {
    const _id = new Types.ObjectId(customer);
    try {
      await books().updateOne({ _id }, { $setOnInsert: { entries: [] } }, { upsert: true });
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
    }
    // The size check and insertion are atomic. A retry still succeeds at capacity.
    const result = await books().updateOne(
      { _id, $or: [{ entries: { $elemMatch: entry } }, { [`entries.${BOOK_LIMIT - 1}`]: { $exists: false } }] },
      { $addToSet: { entries: entry } },
    );
    return result.matchedCount === 1;
  },
  async remove(customer, entry) {
    await books().updateOne({ _id: new Types.ObjectId(customer) }, { $pull: { entries: entry } });
  },
};
