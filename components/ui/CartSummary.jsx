"use client"

import { useEffect, useState } from "react";
import { ShoppingCart, Trash2, ShoppingBag } from "lucide-react";
import { useCart } from "@/contexts/CartContext";
import { useLanguage } from "@/contexts/LanguageContext";
import { waMeUrl } from "@/lib/whatsapp.mjs";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
  SheetFooter,
} from "@/components/ui/sheet";
import Image from "next/image";
import { collapseOut } from "@/components/ui/motion";

// `children` replaces the round cart button, e.g. the row in the phone menu.
export function CartSummary({ children }) {
  const { cartCount, cartDetails, removeItem, formattedTotalPrice } = useCart();

  const { language } = useLanguage();
  const hi = language === 'hi';
  // The badge pops when the count changes, but not as the saved cart loads in.
  const [settled, setSettled] = useState(false);
  useEffect(() => { const t = setTimeout(() => setSettled(true), 1000); return () => clearTimeout(t); }, []);

  // Staff confirm price and delivery on WhatsApp. Nothing is paid on the site.
  const order = [
    "Hello! I'd like to order:",
    ...Object.values(cartDetails || {}).map((item) => `• ${item.name}, ${item.formattedValue} × ${item.quantity}`),
    `Total: ${formattedTotalPrice}`,
    'Please confirm the price and delivery charge.',
  ].join('\n');

  return (
    <Sheet>
      <SheetTrigger asChild>
        {children || <Button variant="outline" size="icon" aria-label="Cart" className="relative p-0 rounded-full">
          <ShoppingCart className="h-5 w-5" />
          {cartCount > 0 && (
            <span key={cartCount} className={`${settled ? "count-pop " : ""}absolute -top-2 -right-2 bg-primary text-primary-foreground rounded-full h-5 w-5 flex items-center justify-center text-xs font-medium shadow-lg`}>
              {cartCount}
            </span>
          )}
        </Button>}
      </SheetTrigger>
      <SheetContent className="storefront flex flex-col">
        <SheetHeader className="border-b border-border/50 pb-4">
          <SheetTitle className="flex items-center gap-2 text-xl">
            <ShoppingBag className="h-5 w-5" />
            Shopping Cart
          </SheetTitle>
        </SheetHeader>
        <div className="flex-grow min-h-0 overflow-y-auto py-4">
          {Object.values(cartDetails || {}).length === 0 ? (
            <div className="flex flex-col items-center justify-center h-40 text-muted-foreground">
              <ShoppingCart className="h-12 w-12 mb-4 opacity-30" />
              <p>Your cart is empty</p>
            </div>
          ) : (
            Object.values(cartDetails || {}).map((item) => (
              <div key={item.id} data-cart-row className="group flex items-center gap-4 py-4 px-2 rounded-xl hover:bg-muted/50 transition-colors">
                <div className="relative h-16 w-16 rounded-xl overflow-hidden shadow-md">
                  <Image
                    src={item.image}
                    alt={item.name}
                    fill
                    className="object-cover"
                  />
                </div>
                <div className="flex-1 min-w-0">
                  <h3 className="font-semibold line-clamp-2">{item.name}</h3>
                  <p className="text-sm text-muted-foreground">
                    {item.formattedValue} × {item.quantity}
                  </p>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove ${item.name}`}
                  className="md:opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity text-destructive hover:text-destructive hover:bg-destructive/10 rounded-full"
                  onClick={(event) => collapseOut(event.currentTarget.closest('[data-cart-row]')).then(() => removeItem(item.id))}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))
          )}
        </div>
        <SheetFooter className="mt-auto border-t border-border/50 pt-4">
          <div className="w-full space-y-4">
            <div className="flex justify-between items-center">
              <span className="text-muted-foreground">Total</span>
              <span className="text-2xl font-bold">{formattedTotalPrice}</span>
            </div>
            {cartCount > 0 && (
              <>
                <p className="text-sm text-muted-foreground">
                  {hi ? 'डिलीवरी शुल्क अलग है। हम WhatsApp पर कीमत और डिलीवरी की पुष्टि करेंगे।' : 'Delivery is extra. We confirm the price and delivery charge on WhatsApp.'}
                </p>
                <Button asChild className="w-full h-12 rounded-full hover:opacity-90 transition-opacity text-lg font-medium">
                  <a href={waMeUrl('919696103802', order)} target="_blank" rel="noreferrer" data-track="whatsapp_order">
                    {hi ? 'WhatsApp पर ऑर्डर भेजें' : 'Send order on WhatsApp'}
                  </a>
                </Button>
              </>
            )}
          </div>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
