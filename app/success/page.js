'use client';

import Link from 'next/link';
import { useLanguage } from '@/contexts/LanguageContext';
import { Button } from '@/components/ui/button';

// This legacy URL has no order receipt. Opening a bookmark must preserve the cart.
export default function SuccessPage() {
  const hi = useLanguage().language === 'hi';
  return (
    <main className="mx-auto max-w-lg px-5 py-20">
      <h1 className="text-3xl font-semibold tracking-tight">{hi ? 'ऑर्डर की पुष्टि' : 'Order confirmation'}</h1>
      <p className="my-5 text-muted-foreground">
        {hi ? 'अगर आपने WhatsApp पर ऑर्डर भेजा है, तो कीमत और डिलीवरी की पुष्टि के लिए उसी चैट में हमारा जवाब देखें।'
          : 'If you sent an order on WhatsApp, check that conversation for our reply confirming the price and delivery.'}
      </p>
      <div className="flex flex-wrap gap-3">
        <Button asChild><Link href="/orders">{hi ? 'मेरे ऑर्डर' : 'My orders'}</Link></Button>
        <Button asChild variant="outline"><Link href="/#products">{hi ? 'उत्पाद देखें' : 'Continue shopping'}</Link></Button>
      </div>
    </main>
  );
}
