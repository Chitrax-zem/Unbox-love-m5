export type Pagination = { page: number; limit: number; total: number; totalPages: number };
export const buildPagination = (page: number, limit: number, total: number): Pagination => ({ page, limit, total, totalPages: Math.ceil(total / limit) });
