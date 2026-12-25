// Google Analytics for the public storefront only. Nothing loads or is sent on
// the staff app, sign-in, the attendance kiosk or customers' invoice links, on
// any host but the storefront's, or on a device that has used the staff app.
const GA_ID = 'G-GYHN4FMNZ3'; // public: it is in the page of every site that uses it
/** The company whose website this is: the only one that may see its figures (Analytics → Website). */
export const STOREFRONT_TENANT_ID = 1;
const PRIVATE_PATH = /^\/(stock|attendance|login|logout|admin|i)(\/|$)/;
const STAFF_COOKIE = 'hm_staff';
const HOSTS = String(process.env.NEXT_PUBLIC_STOREFRONT_HOSTS || '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);

export const mayTrack = ({ hostname, pathname }, cookie, hosts = HOSTS) =>
  hosts.includes(hostname) && !PRIVATE_PATH.test(pathname) && !`; ${cookie}`.includes(`; ${STAFF_COOKIE}=`);

/** What a tapped link counts as, or null when it is not a way to contact us. */
export const contactEvent = (href) =>
  /^https:\/\/wa\.me\//.test(href) ? 'whatsapp_click' : /^tel:/.test(href) ? 'call_click' : /^mailto:/.test(href) ? 'email_click' : null;

const allowed = () => mayTrack(window.location, document.cookie);

/** Never pass what a visitor typed: Google's terms forbid names, phones and emails. */
export function track(name, params) {
  if (window.gtag && allowed()) window.gtag('event', name, params);
}

/** Loads the tag once. Google's own "page changes" setting counts moves between pages. */
export function startAnalytics() {
  if (window.gtag || !allowed()) return;
  // Google's off switch, asked before each hit. Read live, because the tag stays
  // in memory when a visitor moves from the storefront to a private page.
  Object.defineProperty(window, `ga-disable-${GA_ID}`, { configurable: true, get: () => !allowed() });
  window.dataLayer = window.dataLayer || [];
  window.gtag = function gtag() { window.dataLayer.push(arguments); };
  window.gtag('js', new Date());
  window.gtag('config', GA_ID);
  const script = document.createElement('script');
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtag/js?id=${GA_ID}`;
  document.head.appendChild(script);
  document.addEventListener('click', (event) => {
    const link = event.target.closest?.('a[href]');
    const name = link && (link.dataset.track || contactEvent(link.href));
    if (name) track(name);
  }, true);
}

/** Leaves this device out of the visitor count, across the storefront's subdomains. */
export function markStaffDevice() {
  const domain = HOSTS.find((h) => window.location.hostname === h || window.location.hostname.endsWith(`.${h}`));
  if (domain) document.cookie = `${STAFF_COOKIE}=1; domain=${domain.replace(/^www\./, '')}; path=/; max-age=31536000; samesite=lax; secure`;
}
