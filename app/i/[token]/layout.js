import { headers } from 'next/headers';
import { withTenant } from '@/lib/db';
import { companyProfile } from '@/lib/company';
import { linkOrigin, linkTenant } from '@/lib/whatsapp';

// A customer's invoice link, never indexed. null drops what the root layout
// (the Hanumant Marble storefront) would otherwise pass down.
const BASE = {
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
  twitter: null,
  alternates: null,
  keywords: null,
};
const NEUTRAL = { ...BASE, title: { absolute: 'Invoice' }, description: 'An invoice shared with you.', openGraph: null };

/**
 * The card WhatsApp draws under the link: the sending company's name and logo.
 * An unknown or dead link gets the neutral card, so a guess learns nothing.
 * Reads only the company; the invoice and its view count are left to the page.
 */
export async function generateMetadata({ params }) {
  const { token } = await params;
  const tenantId = await linkTenant(token);
  if (!tenantId) return NEUTRAL;
  const company = await withTenant(tenantId, companyProfile);
  if (!company?.name) return NEUTRAL;

  const origin = linkOrigin(await headers());
  // The uploaded logo through the link's own image route; else the built-in public file.
  const logo = company.hasUploadedLogo ? `${origin}/api/invoice-link/${token}/logo` : company.logo && new URL(company.logo, origin).href;
  const title = `Invoice from ${company.name}`;
  const description = 'Tap to view or download your invoice.';
  return {
    ...BASE,
    title: { absolute: title },
    description,
    openGraph: { type: 'website', siteName: company.name, title, description, images: logo ? [{ url: logo }] : [] },
  };
}

export default function SharedInvoiceLayout({ children }) {
  return children;
}
