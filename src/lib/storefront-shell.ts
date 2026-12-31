// Apply only to the trusted shell, before rendering any catalogue content.
// Fragment links and SVG references must stay relative to the current page.
export function storefrontShell(html: string): string {
  if (process.env.UL_PRODUCTION_STOREFRONT !== 'true') return html;
  return html
    .replace('<html ', '<html data-storefront-root ')
    .replace(/  <div class="preview-note" id="preview-note">[\s\S]*?\n  <\/div>/, '')
    .replaceAll('src="js/', 'src="/preview/js/')
    .replaceAll('href="css/', 'href="/preview/css/')
    .replace('href="mark.svg"', 'href="/preview/mark.svg"');
}
