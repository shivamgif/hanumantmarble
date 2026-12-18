"use client"

import * as React from "react"
import Link from "next/link"
import Image from "next/image"
import { Menu, Sun, Moon, Languages, ArrowRight, ShoppingCart, User, LogOut, Heart, Package, Settings, Shield } from "lucide-react"
import { useTheme } from "next-themes"
import { useLanguage } from "@/contexts/LanguageContext"
import { getTranslation } from "@/lib/translations"
import { cn } from "@/lib/utils"
import { getLogoutHref, useAuthUser } from '@/lib/auth-client'
import { isAdmin } from '@/lib/admin-config'
import { usePathname } from 'next/navigation'

import { ScrollProgress } from "@/components/ui/scroll-progress"
import { NavigationMenu, NavigationMenuList, NavigationMenuItem, NavigationMenuLink } from "@/components/ui/navigation-menu"
import { Button } from "@/components/ui/button"
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet"
import { CartSummary } from "@/components/ui/CartSummary"
import { useCart } from "@/contexts/CartContext"
import { BrandMark } from '@/components/ui/brand-mark'
import { switchTheme } from "@/components/ui/motion"

export function Header() {
  const pathname = usePathname()
  const { resolvedTheme, setTheme } = useTheme()
  const [isOpen, setOpen] = React.useState(false)
  const [scrolled, setScrolled] = React.useState(false)
  const { user } = useAuthUser()
  const { cartCount } = useCart()

  const { language, toggleLanguage } = useLanguage();

  const navigationItems = [
    { href: "/#showroom", label: language === 'hi' ? 'विला' : 'Villa' },
    { href: "/#finishes", label: language === 'hi' ? 'टाइल्स' : 'Tiles' },
    { href: "/#brands", label: language === 'hi' ? 'कैटलॉग' : 'Catalogues' },
    { href: "/#products", label: language === 'hi' ? 'सामग्री' : 'Supplies' },
    { href: "/#branches", label: language === 'hi' ? 'शोरूम' : 'Visit us' },
    { href: "/about", label: getTranslation('nav.about', language) },
    { href: "/quote", label: language === 'hi' ? 'कोटेशन' : 'Get a quote' },
  ]

  React.useEffect(() => {
    const handleScroll = () => {
      setScrolled(window.scrollY > 20)
    }
    handleScroll()
    window.addEventListener('scroll', handleScroll, { passive: true })
    return () => window.removeEventListener('scroll', handleScroll)
  }, [])

  if (pathname?.startsWith('/stock')) {
    return null
  }

  return (
    <header className={`w-full z-40 sticky top-0 transition-colors duration-300 ${scrolled ? 'bg-background/80 backdrop-blur-xl' : 'bg-background'}`}>
      {/* Scroll edge effect, not a permanent 1px rule: the chrome only separates
          itself from content once content is actually passing underneath it. */}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute inset-x-0 top-full h-6 transition-opacity duration-300 bg-gradient-to-b from-foreground/[0.07] to-transparent ${scrolled ? 'opacity-100' : 'opacity-0'}`}
      />
      <div className="container mx-auto px-4 sm:px-8 h-20 flex items-center justify-between">
        {/* Logo */}
        <div className="flex items-center">
          <Link href="/" className="flex items-center gap-2" aria-label="Hanumant Marble home">
            <BrandMark size={48} priority />
            <span className="hidden min-[375px]:inline lg:hidden xl:inline font-display text-base xl:text-2xl">Hanumant Marble</span>
          </Link>
        </div>

        {/* Desktop Navigation */}
        <div className="hidden lg:flex items-center gap-2">
          <NavigationMenu>
            <NavigationMenuList className="gap-1">
              {navigationItems.map((item) => (
                <NavigationMenuItem key={item.href}>
                  <NavigationMenuLink asChild>
                    <Link
                      href={item.href}
                      className="group inline-flex h-10 w-max items-center justify-center rounded-full bg-transparent px-2 xl:px-3 py-2 text-sm font-medium transition hover:bg-primary/10 hover:text-primary focus:bg-primary/10 focus:text-primary focus:outline-none"
                    >
                      {item.label}
                    </Link>
                  </NavigationMenuLink>
                </NavigationMenuItem>
              ))}
            </NavigationMenuList>
          </NavigationMenu>
        </div>

        {/* Right Side - Theme Toggle & Mobile Menu */}
        <div className="flex items-center gap-3">
          {/* Phones too, once there is something in it: the count without opening the menu. */}
          <div className={cn(cartCount > 0 ? "flex" : "hidden lg:flex", "items-center gap-1")}>
            <CartSummary />
          </div>
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="icon"
              onClick={toggleLanguage}
              aria-label="Toggle language"
              className="rounded-full p-0 w-12 hover:bg-primary/10"
            >
              <Languages className="h-5 w-5" />
              <span className="ml-1 text-xs font-semibold">{language.toUpperCase()}</span>
            </Button>
            <Button
              variant="ghost"
              size="icon"
              onClick={(event) => switchTheme(setTheme, resolvedTheme === "dark" ? "light" : "dark", event)}
              aria-label="Toggle theme"
              className="rounded-full p-0 hover:bg-primary/10"
            >
              <Sun className="h-5 w-5 rotate-0 scale-100 transition dark:-rotate-90 dark:scale-0" />
              <Moon className="absolute h-5 w-5 rotate-90 scale-0 transition dark:rotate-0 dark:scale-100" />
            </Button>
          </div>

          {/* Mobile Menu Button */}
          <div className="lg:hidden">
            <Sheet open={isOpen} onOpenChange={setOpen}>
              <SheetTrigger asChild>
                <Button variant="ghost" size="icon" aria-label="Menu" className="rounded-full p-0">
                  <Menu className="h-5 w-5" />
                </Button>
              </SheetTrigger>
              <SheetContent side="right" className="storefront w-[320px] max-w-full sm:w-[400px] overflow-y-auto">
                <SheetHeader>
                  <SheetTitle>
                    <Link href="/" className="flex items-center gap-3" onClick={() => setOpen(false)}>
                      <div className="flex items-center">
                        <BrandMark size={36} />
                      </div>
                      <span className="font-semibold text-lg">Hanumant Marble</span>
                    </Link>
                  </SheetTitle>
                </SheetHeader>
                <div className="py-8">
                  {/* User Profile Section for Mobile */}
                  {user && (
                    <div className="mb-6 pb-6 border-b border-border/50">
                      {/* User Info */}
                      <div className="flex items-center gap-3 px-4 mb-4">
                        <div className="relative h-12 w-12 rounded-full overflow-hidden ring-2 ring-primary/20">
                          {user.picture ? (
                            <Image
                              src={user.picture}
                              alt={user.name || 'User'}
                              fill
                              className="object-cover"
                            />
                          ) : (
                            <div className="w-full h-full bg-primary/10 flex items-center justify-center">
                              <User className="h-6 w-6 text-primary" />
                            </div>
                          )}
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="font-semibold text-foreground truncate">{user.name || 'User'}</p>
                          <p className="text-sm text-muted-foreground truncate">{user.email}</p>
                        </div>
                      </div>

                      {/* Profile Quick Actions */}
                      <div className={`grid ${isAdmin(user.email) ? 'grid-cols-4' : 'grid-cols-3'} gap-2 px-4`}>
                        <Link
                          href="/profile"
                          className="flex flex-col items-center gap-1.5 p-3 rounded-xl bg-primary/5 hover:bg-primary/10 transition-colors"
                          onClick={() => setOpen(false)}
                        >
                          <div className="h-10 w-10 rounded-full bg-primary/10 flex items-center justify-center">
                            <User className="h-5 w-5 text-primary" />
                          </div>
                          <span className="text-xs font-medium">{getTranslation('nav.profile', language) || 'Profile'}</span>
                        </Link>
                        <Link
                          href="/orders"
                          className="flex flex-col items-center gap-1.5 p-3 rounded-xl bg-primary/5 hover:bg-primary/10 transition-colors"
                          onClick={() => setOpen(false)}
                        >
                          <div className="h-10 w-10 rounded-full bg-primary/10 flex items-center justify-center">
                            <Package className="h-5 w-5 text-primary" />
                          </div>
                          <span className="text-xs font-medium">{getTranslation('nav.orders', language) || 'Orders'}</span>
                        </Link>
                        <Link
                          href="/wishlist"
                          className="flex flex-col items-center gap-1.5 p-3 rounded-xl bg-primary/5 hover:bg-primary/10 transition-colors"
                          onClick={() => setOpen(false)}
                        >
                          <div className="h-10 w-10 rounded-full bg-primary/10 flex items-center justify-center">
                            <Heart className="h-5 w-5 text-primary" />
                          </div>
                          <span className="text-xs font-medium">{getTranslation('nav.wishlist', language) || 'Wishlist'}</span>
                        </Link>
                        {isAdmin(user.email) && (
                          <Link
                            href="/admin"
                            className="flex flex-col items-center gap-1.5 p-3 rounded-xl bg-amber-500/10 hover:bg-amber-500/20 transition-colors"
                            onClick={() => setOpen(false)}
                          >
                            <div className="h-10 w-10 rounded-full bg-amber-500/20 flex items-center justify-center">
                              <Shield className="h-5 w-5 text-amber-600" />
                            </div>
                            <span className="text-xs font-medium text-amber-600">Admin</span>
                          </Link>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Cart Section */}
                  <div className="flex flex-col space-y-2 mb-6 pb-6 border-b border-border/50">
                    <CartSummary>
                      <button
                        type="button"
                        className="group flex justify-between items-center py-3 px-4 rounded-xl text-foreground hover:bg-primary/10 hover:text-primary transition"
                      >
                        <span className="flex items-center gap-3 text-lg font-medium">
                          <ShoppingCart className="h-5 w-5" />
                          {getTranslation('nav.cart', language) || 'Cart'}
                          {cartCount > 0 && (
                            <span className="bg-primary text-primary-foreground rounded-full h-5 w-5 flex items-center justify-center text-xs font-medium">
                              {cartCount}
                            </span>
                          )}
                        </span>
                        <ArrowRight className="h-5 w-5 opacity-0 -translate-x-2 group-hover:opacity-100 group-hover:translate-x-0 transition" />
                      </button>
                    </CartSummary>
                  </div>

                  {/* Navigation Links */}
                  <div className="flex flex-col space-y-2">
                    {navigationItems.map((item) => (
                      <Link
                        key={item.href}
                        href={item.href}
                        className="group flex justify-between items-center py-3 px-4 rounded-xl text-foreground hover:bg-primary/10 hover:text-primary transition"
                        onClick={() => setOpen(false)}
                      >
                        <span className="text-lg font-medium">{item.label}</span>
                        <ArrowRight className="h-5 w-5 opacity-0 -translate-x-2 group-hover:opacity-100 group-hover:translate-x-0 transition" />
                      </Link>
                    ))}
                  </div>

                  {/* Logout Button for logged in users */}
                  {user && (
                    <div className="mt-6 pt-6 border-t border-border/50">
                      <a
                        href={getLogoutHref('/')}
                        className="group flex justify-between items-center py-3 px-4 rounded-xl text-red-500 hover:bg-red-500/10 transition"
                        onClick={() => setOpen(false)}
                      >
                        <span className="flex items-center gap-3 text-lg font-medium">
                          <LogOut className="h-5 w-5" />
                          {getTranslation('nav.logout', language) || 'Logout'}
                        </span>
                        <ArrowRight className="h-5 w-5 opacity-0 -translate-x-2 group-hover:opacity-100 group-hover:translate-x-0 transition" />
                      </a>
                    </div>
                  )}
                </div>
              </SheetContent>
            </Sheet>
          </div>
        </div>
      </div>
      <ScrollProgress />
    </header>
  );
}

export default Header
