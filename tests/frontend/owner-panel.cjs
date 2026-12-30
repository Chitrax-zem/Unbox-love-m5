// Bundle the actual owner pages for offline browser tests. All server imports are fixtures.
const { build } = require('esbuild');
const pages = `
import { createRoot } from 'react-dom/client';
import layout from '@/app/admin/(panel)/layout';
import reviews from '@/app/admin/(panel)/reviews/page';
import coupons from '@/app/admin/(panel)/coupons/page';
import overview from '@/app/admin/(panel)/page';
import products from '@/app/admin/(panel)/products/page';
import newProduct from '@/app/admin/(panel)/products/new/page';
import inventory from '@/app/admin/(panel)/inventory/page';
import orders from '@/app/admin/(panel)/orders/page';
import detail from '@/app/admin/(panel)/orders/[id]/page';

const params = Object.fromEntries(new URLSearchParams(location.search));
const page = { '/admin/reviews':reviews, '/admin': overview, '/admin/coupons': coupons, '/admin/products': products, '/admin/products/new': newProduct, '/admin/inventory': inventory,
  '/admin/orders': orders, '/admin/orders/one': detail }[location.pathname];
(async () => {
  const children = await page({ searchParams: Promise.resolve(params), params: Promise.resolve({ id: 'one' }) });
  const shell = await layout({children});
  createRoot(document.querySelector('#root')).render(<div className="adm-root">{shell}</div>);
})();
`;
const fixtures = `
export const moderationQueue = async (page,state)=>({more:true,rows:[
  {key:'fixture',name:'Hamper',stars:4,comment:'Nice',state:state || 'pending',revision:2}
]});
export default function Link({prefetch, ...props}) { return <a {...props} />; }
export const usePathname = () => location.pathname;
export const useRouter = () => ({ refresh: () => window.refreshed = true });
export const notFound = () => { throw Error('unknown page'); };
const params = new URLSearchParams(location.search);
export const performanceRows = async () => [{ code:'SAMPLE', kind:'percent', value:10, active:true,
  minimumPaise:0, through:'2099-01-01', firstOnly:false, limit:2, orders:3, paidPaise:270000, savingsPaise:30000 }];
export async function requireOwnerPage() {
  return params.has('denied') ? {ok:false, denied:'forbidden'} :
    {ok:true, deps:{repo:{allCategories:async()=>[{id:'c', name:'Gift baskets'}]}}, csrfToken:'test-only', user:{name:'Sample owner'}};
}
export const cloudinaryStatus = () => ({configured:true});
export const getShopDeps = async () => ({repo:{}});
const pagination = {page:2, totalPages:3, total:46};
const createdAt = '2026-11-05T10:00:00Z';
const product = {id:'one', stock:2, stockStatus:'low_stock', updatedAt:createdAt, status:'published',
  name:'Rose and lavender hamper', categoryName:'Gift baskets', images:[], pricePaise:109900, sku:'ROSE-01'};
const order = {id:'one', orderNumber:'UL-ABCD1234', status:'confirmed', paymentStatus:'paid', stockState:'committed',
  createdAt, items:[{...product,quantity:2,unitPricePaise:109900,lineTotalPaise:219800}],
  customer:{name:'Example',email:'long-customer-address-for-a-test@example.test',phone:'0000000000'},
  address:{line1:'Test address',city:'Lucknow',state:'UP',pincode:'226001'}, restockStatus:'not_required',
  refundStatus:'not_required', subtotalPaise:219800,shippingPaise:0,totalPaise:219800, allowedTransitions:['processing','cancelled'],
  history:[{status:'confirmed',at:createdAt,by:'system'}]};
function result(data) {
  if (params.has('denied')) throw Error('Unexpected read');
  return {ok:true, data};
}
export const getDashboard = async () => result({counts:{totalProducts:42, published:34,draft:5,archived:3,
  lowStock:6, outOfStock:2,totalCategories:9}});
export const listProductsWithCategories = async () => result({items:[product,{...product,id:'two',sku:'ROSE-02'}],
  categories:[{id:'c',name:'Gift baskets'}],pagination});
export const listAllOrders = async (_, filters) => {
  window.orderSearch = filters.get('q');
  return result({items:[order],pagination});
};
export const Product = {
  aggregate(pipeline) {
    if (pipeline[1].$group) {
      window.valueQuery = pipeline;
      return {option:async()=>[{_id:'published',units:4,value:439600},{_id:'draft',units:1,value:7500}]};
    }
    window.quietQuery = pipeline;
    return {option:async()=>params.has('empty') ? [] : [{name:'Quiet hamper',stock:11,sku:'Q-1'}]};
  },
  find(query) {
    window.stockQuery = query;
    return {
      select(){return this}, sort(){return this}, limit(){return this}, maxTimeMS(){return this},
      lean:async () => [{...product,_id:'one'}],
    };
  }
};
export const User = {
  aggregate(pipeline) {
    window.signupQuery = pipeline;
    return {option:async () => {
      if (params.has('partial')) throw Error('Unavailable');
      return params.has('empty') ? [] : [{current:11,previous:8}];
    }};
  }
};
export const Order = {
  collection:{name:'orders'},
  aggregate(pipeline) {
    const match = pipeline[0].$match;
    if (match.$or) return {option:async()=>params.has('empty') ? [] : [{
      _id:new Date(match.createdAt.$lte.getTime()+19800000).toISOString().slice(0,10),
      cancelled:2,pending:1,recorded:1,recordedPaise:12500
    }]};
    if (!match.createdAt) {
      window.queueQuery = pipeline;
      return {option:async () => {
        if (params.has('partial')) throw Error('Unavailable');
        return [{_id:'confirmed',count:13},{_id:'pending_payment',count:4}];
      }};
    }
    window.salesQuery = pipeline;
    return {option:async () => {
      if (params.has('nosales')) throw Error('Unavailable');
      const day = offset => new Date(match.createdAt.$lte.getTime() + 19800000 - offset * 86400000).toISOString().slice(0,10);
      return params.has('empty') ? [] : [{
        previous: [{salesPaise:params.get('days')==='7'?490000:350000}],
        daily: [0,2].map(i=>({_id:day(i),orders:1,units:2,salesPaise:219900,shippingPaise:2500})),
        leaders: [{name:product.name,sku:product.sku,units:4,salesPaise:439800}],
        calendar: [{today:219900,week:439800,month:439800}],
      }];
    }};
  },
  find(query) {
    window.lookupQuery = query;
    return {
      select(){return this}, sort(){return this}, limit(){return this}, maxTimeMS(){return this},
      lean:async () => {
        if (params.has('lookupfail')) throw Error('Unavailable');
        return Array.from({length:params.has('many') ? 11 : params.has('empty') ? 0 : 1},
          (_,i) => ({...order, _id:i ? String(i) : 'one', createdAt:new Date(createdAt)}));
      }
    };
  }
};
export async function listIssues() {
  if (params.has('failed')) throw Error('Fixture unavailable');
  return result({items:[]});
}
export const getAnyOrder = async () => result({order:params.has('transit')
  ? {...order, status:'shipped', allowedTransitions:['delivered'],
     history:[...order.history,{status:'shipped',at:new Date(Date.now()-8*86400000).toISOString(),by:'owner'}],
     shipment:{carrier:'Delhivery',waybill:'1234567890',url:'https://www.delhivery.com/tracking'}}
  : params.has('packing')
  ? {...order, status:'processing', allowedTransitions:['shipped','cancelled'],
     gift:{recipient:'Asha',sender:'Di',message:'Happy birthday!\\nढेर सारा प्यार 💕',wrap:'kraft',surprise:true,hidePrices:true}} : order});
`;
build({
  stdin: {contents: pages, resolveDir: process.cwd(), loader:'jsx'},
  outfile:process.argv[2], bundle:true, jsx:'automatic', define:{'process.env':JSON.stringify({SHIPPING_FEE_PAISE:'4900',CONTEXT:'deploy-preview'}),'process.env.NODE_ENV':'"production"'},
  plugins:[{name:'offline',setup(b) {
    b.onResolve({filter:/^(next\/|@\/server\/|@\/lib\/(admin\/service|shop\/(orders|issues))$)/},
      () => ({path:'fixtures',namespace:'offline'}));
    b.onLoad({filter:/.*/,namespace:'offline'}, () => ({contents:fixtures,loader:'jsx',resolveDir:process.cwd()}));
  }}],
}).catch(() => { process.exitCode=1; });
