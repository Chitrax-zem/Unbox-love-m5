# Brand assets go here

Nothing in this folder is used yet. The preview draws a temporary ribbon-box mark and SVG product artwork.

**Logo** — save the official logo here (e.g. `logo.png`) and set `brand.logoSrc: 'assets/logo.png'` in `../js/config.js`. It replaces the temporary mark in the header automatically.

**Product photos** — save them here (e.g. `assets/products/pearl-strawberry-1.jpg`) and add them to that product in `../js/data/catalogue.js`:

```js
images: [{ url: 'assets/products/pearl-strawberry-1.jpg', alt: 'Pair of pearl strawberry keychains' }],
```

When `images` has an entry, cards and product pages show the photo instead of the temporary artwork. No other code change is needed. Only use photos the owner owns or has permission to use.
