export interface FavouriteRepo {
  list(userId: string): Promise<string[]>;
  isAvailable(productId: string): Promise<boolean>;
  add(userId: string, productId: string): Promise<boolean>;
  remove(userId: string, productId: string): Promise<void>;
}