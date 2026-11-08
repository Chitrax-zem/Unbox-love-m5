/** One table of EVERY admin endpoint, shared by the authorization and caching tests so a new endpoint cannot be forgotten. */
import * as h from '../../../src/lib/admin/handlers';
import { adminWorld, CAT_A, productBody, type Who } from './admin-fixtures';

type World = Awaited<ReturnType<typeof adminWorld>>;
type Call = (w: World, o: { who?: Who; csrf?: boolean | string; origin?: string | null; headers?: Record<string, string> }) => Promise<h.ApiResult>;
export const ID = '1'.repeat(24);

export const endpoints: { name: string; write: boolean; call: Call }[] = [
  { name: 'GET dashboard', write: false, call: (w, o) => h.handleDashboard(w.provider, w.request('/api/admin/dashboard', o)) },
  { name: 'GET products', write: false, call: (w, o) => h.handleListProducts(w.provider, w.request('/api/admin/products', o)) },
  { name: 'POST products', write: true, call: (w, o) => h.handleCreateProduct(w.provider, w.request('/api/admin/products', { ...o, body: productBody() })) },
  { name: 'GET product', write: false, call: (w, o) => h.handleGetProduct(w.provider, w.request('/api/admin/products/' + ID, o), ID) },
  { name: 'PATCH product', write: true, call: (w, o) => h.handleUpdateProduct(w.provider, w.request('/api/admin/products/' + ID, { ...o, method: 'PATCH', body: { name: 'Changed Name' } }), ID) },
  { name: 'DELETE product', write: true, call: (w, o) => h.handleDeleteProduct(w.provider, w.request('/api/admin/products/' + ID, { ...o, method: 'DELETE' }), ID) },
  { name: 'GET categories', write: false, call: (w, o) => h.handleListCategories(w.provider, w.request('/api/admin/categories', o)) },
  { name: 'POST categories', write: true, call: (w, o) => h.handleCreateCategory(w.provider, w.request('/api/admin/categories', { ...o, body: { name: 'Fixture New', slug: 'fixture-new' } })) },
  { name: 'PATCH category', write: true, call: (w, o) => h.handleUpdateCategory(w.provider, w.request('/api/admin/categories/' + CAT_A, { ...o, method: 'PATCH', body: { visible: false } }), CAT_A) },
  { name: 'DELETE category', write: true, call: (w, o) => h.handleDeleteCategory(w.provider, w.request('/api/admin/categories/' + CAT_A, { ...o, method: 'DELETE' }), CAT_A) },
  { name: 'PATCH inventory', write: true, call: (w, o) => h.handleSetStock(w.provider, w.request('/api/admin/inventory/' + ID, { ...o, method: 'PATCH', body: { stock: 5 } }), ID) },
  { name: 'POST uploads', write: true, call: (w, o) => h.handleUploadImage(w.provider, w.request('/api/admin/uploads', { ...o, method: 'POST', rawBody: 'x', contentType: 'text/plain' })) },
];

