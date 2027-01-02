import type { ReactNode } from 'react';

// STATUS: Milestone 1 stub, NOT executed (Next.js could not be installed here).
// The real layout (header, footer, cart drawer, global styles) arrives when the first
// storefront page is ported to React. Until then `/` redirects to the unchanged preview.
export const metadata = {
  title: 'Unbox Love',
  icons: { icon: '/preview/mark.svg' },
  robots: { index: false, follow: false },
  description: 'A little box, a lot of love — gift hampers and jewellery with Pan India delivery.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en-IN">
      <body>{children}</body>
    </html>
  );
}
