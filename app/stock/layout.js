import StockShell from './stock-shell';
import { PRODUCT_NAME } from '@/lib/product';

// Server layout so /stock gets the product's tab title, not the storefront's.
export const metadata = { title: { absolute: PRODUCT_NAME, template: `%s | ${PRODUCT_NAME}` } };

// The company's colours as the last visit left them, before anything is drawn:
// the first loading screen shows before we know who is signed in.
const ACCENT_FROM_LAST_VISIT = `try{var c=JSON.parse(localStorage.getItem('stock-accent'));for(var k in c)if(k.indexOf('--accent-')===0)document.documentElement.style.setProperty(k,c[k])}catch(e){}`;

export default function StockLayout({ children }) {
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: ACCENT_FROM_LAST_VISIT }} />
      <StockShell>{children}</StockShell>
    </>
  );
}
