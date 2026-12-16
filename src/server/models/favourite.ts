import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';

const favouriteSchema = new Schema({
  _id: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  productIds: {
    type: [{ type: Schema.Types.ObjectId, ref: 'Product' }],
    default: [],
  },
}, {
  timestamps: true,
  autoIndex: false,
  autoCreate: false,
});

export type FavouriteDoc = InferSchemaType<typeof favouriteSchema>;

export const Favourite: Model<FavouriteDoc> =
  (mongoose.models.Favourite as Model<FavouriteDoc> | undefined)
  ?? mongoose.model<FavouriteDoc>('Favourite', favouriteSchema);