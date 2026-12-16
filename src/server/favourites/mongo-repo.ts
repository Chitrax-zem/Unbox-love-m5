import 'server-only';
import { Types } from 'mongoose';
import type { FavouriteRepo } from '@/lib/favourites/types';
import { Favourite } from '../models/favourite';
import { Product } from '../models/product';
import { Category } from '../models/category';

export const mongoFavouriteRepo: FavouriteRepo = {
  async list(userId) {
    const doc = await Favourite.findById(userId)
      .select('productIds')
      .lean();

    return (doc?.productIds ?? []).map(String);
  },

  async isAvailable(productId) {
    const product = await Product.findOne({
      _id: productId,
      status: 'published',
    }).select('categoryId').lean();

    if (!product) return false;

    return Boolean(await Category.exists({
      _id: product.categoryId,
      visible: true,
    }));
  },

  async add(userId, productId) {
    const uid = new Types.ObjectId(userId);
    const pid = new Types.ObjectId(productId);

    try {
      await Favourite.updateOne(
        { _id: uid },
        { $setOnInsert: { productIds: [] } },
        { upsert: true },
      );
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) {
        throw error;
      }
    }

    const result = await Favourite.updateOne(
      {
        _id: uid,
        $or: [
          { productIds: pid },
          { 'productIds.199': { $exists: false } },
        ],
      },
      { $addToSet: { productIds: pid } },
    );

    return result.matchedCount === 1;
  },

  async remove(userId, productId) {
    await Favourite.updateOne(
      { _id: new Types.ObjectId(userId) },
      {
        $pull: {
          productIds: new Types.ObjectId(productId),
        },
      },
    );
  },
};