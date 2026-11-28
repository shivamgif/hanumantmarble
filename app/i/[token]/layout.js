// A customer's invoice link. Neutral, so WhatsApp's link preview shows no
// storefront branding (other companies send these too), and never indexed.
// null drops what the root layout would otherwise pass down.
export const metadata = {
  title: { absolute: 'Invoice' },
  description: 'An invoice shared with you.',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
  openGraph: null,
  twitter: null,
  alternates: null,
  keywords: null,
};

export default function SharedInvoiceLayout({ children }) {
  return children;
}
