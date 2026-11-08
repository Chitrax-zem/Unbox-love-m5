/** Thrown by a repo when releasing a reservation cannot return every unit to stock; the whole release is rolled back. */
export class StockRestoreError extends Error {
  constructor(readonly orderId: string, readonly productId: string) {
    super('stock restore failed');
    this.name = 'StockRestoreError';
  }
}
