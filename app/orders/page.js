"use client";

import { useAuthUser, withPageAuthRequiredCompat } from '@/lib/auth-client';
import { useLanguage } from '@/contexts/LanguageContext';
import { useState, useEffect } from 'react';
import Link from 'next/link';
import { ShoppingBag, Package, Truck, CheckCircle2, Clock, ArrowRight, ChevronRight, Calendar, CreditCard } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

function OrdersPage() {
  const hi = useLanguage().language === 'hi';
  const { user, isLoading } = useAuthUser();
  const [orders, setOrders] = useState([]);
  const [loadingOrders, setLoadingOrders] = useState(true);
  const [expandedOrder, setExpandedOrder] = useState(null);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    const fetchOrders = async () => {
      if (user) {
        setLoadingOrders(true);
        try {
          const response = await fetch('/api/orders');
          if (response.ok) {
            const data = await response.json();
            // Format orders for display
            const formattedOrders = data.orders.map(order => ({
              id: order.id,
              date: new Date(order.createdAt).toLocaleDateString(hi ? 'hi-IN' : 'en-IN', {
                year: 'numeric', 
                month: 'long', 
                day: 'numeric' 
              }),
              total: new Intl.NumberFormat('en-IN', { style: 'currency', currency: order.currency || 'INR' }).format(Number(order.total) || 0),
              status: order.status ? order.status.charAt(0).toUpperCase() + order.status.slice(1) : '—',
              items: order.items || [],
            }));
            setOrders(formattedOrders);
          } else {
            setLoadFailed(true);
          }
        } catch (error) {
          console.error('Error fetching orders:', error);
          setLoadFailed(true);
        } finally {
          setLoadingOrders(false);
        }
      }
    };

    fetchOrders();
  }, [user, hi]);

  const getStatusConfig = (status) => {
    switch (status.toLowerCase()) {
      case 'delivered':
        return { 
          icon: CheckCircle2, 
          color: 'bg-green-500/10 text-green-600 dark:text-green-400 border-green-500/20',
          iconColor: 'text-green-500',
          tone: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
        };
      case 'shipped':
        return { 
          icon: Truck, 
          color: 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-500/20',
          iconColor: 'text-blue-500',
          tone: 'bg-sky-500/10 text-sky-700 dark:text-sky-400'
        };
      case 'processing':
        return { 
          icon: Package, 
          color: 'bg-orange-500/10 text-orange-600 dark:text-orange-400 border-orange-500/20',
          iconColor: 'text-orange-500',
          tone: 'bg-amber-500/10 text-amber-700 dark:text-amber-400'
        };
      default:
        return { 
          icon: Clock, 
          color: 'bg-yellow-500/10 text-yellow-600 dark:text-yellow-400 border-yellow-500/20',
          iconColor: 'text-yellow-500',
          tone: 'bg-yellow-500/10 text-yellow-700 dark:text-yellow-400'
        };
    }
  };

  if (isLoading || loadingOrders) {
    return (
      <div className="min-h-screen bg-background flex justify-center items-center">
        <div className="relative">
          <div className="relative bg-card rounded-xl p-8 shadow-card border border-border">
            <div className="flex items-center gap-3">
              <div className="h-8 w-8 border-2 border-primary border-t-transparent rounded-full animate-spin" />
              <p className="text-lg font-medium text-muted-foreground">{hi ? 'ऑर्डर लोड हो रहे हैं…' : 'Loading your orders...'}</p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background relative overflow-hidden">
      {/* Decorative elements */}
      <div className="container mx-auto px-4 py-12 relative z-10">
        {/* Header Section */}
        <div className="text-center mb-12">
          <h1 className="font-semibold tracking-tight text-3xl sm:text-4xl md:text-5xl mb-4">{hi ? 'मेरे ऑर्डर' : 'My Orders'}</h1>
          <p className="text-muted-foreground max-w-md mx-auto">
            {orders.length > 0 ? (hi ? `${orders.length} ऑर्डर` : `${orders.length} order${orders.length === 1 ? '' : 's'}`) : null}
          </p>
        </div>

        {loadFailed ? (
          <Card className="max-w-md mx-auto bg-card border border-border shadow-card">
            <CardContent className="p-8 text-center">
              <h3 className="text-xl font-semibold mb-2">{hi ? 'ऑर्डर लोड नहीं हुए' : 'Could not load your orders'}</h3>
              <p className="text-muted-foreground mb-6">{hi ? 'अपना कनेक्शन जाँचें और फिर कोशिश करें।' : 'Check your connection and try again.'}</p>
              <Button className="px-6" onClick={() => window.location.reload()}>{hi ? 'फिर कोशिश करें' : 'Try again'}</Button>
            </CardContent>
          </Card>
        ) : orders.length === 0 ? (
          /* Empty State */
          <Card className="max-w-md mx-auto bg-card border border-border shadow-card overflow-hidden">
            <CardContent className="p-12 text-center relative">
              <div className="relative">
                <div className="relative mx-auto w-24 h-24 mb-6">
                  <div className="relative h-full w-full rounded-full bg-primary/10 flex items-center justify-center">
                    <ShoppingBag className="h-10 w-10 text-primary" />
                  </div>
                </div>
                <h3 className="text-xl font-semibold mb-2">{hi ? 'अभी कोई ऑर्डर नहीं' : 'No orders yet'}</h3>
                <p className="text-muted-foreground mb-6">{hi ? 'आपके ऑर्डर यहाँ दिखेंगे।' : 'Start shopping to see your orders here!'}</p>
                <Button className="px-6" asChild>
                  <Link href="/#products" className="flex items-center gap-2">
                    {hi ? 'उत्पाद देखें' : 'Start Shopping'}
                    <ArrowRight className="h-4 w-4" />
                  </Link>
                </Button>
              </div>
            </CardContent>
          </Card>
        ) : (
          /* Orders List */
          <div className="max-w-4xl mx-auto space-y-4">
            {orders.map((order) => {
              const statusConfig = getStatusConfig(order.status);
              const StatusIcon = statusConfig.icon;
              const isExpanded = expandedOrder === order.id;

              return (
                <Card 
                  key={order.id} 
                  className={cn(
                    "bg-card border border-border shadow-card hover:shadow-card-hover transition-shadow duration-200 overflow-hidden cursor-pointer",
                  )}
                >
                  <CardContent className="p-0">
                    {/* Order Header */}
                    <div className="relative p-5">
                      <button type="button" className="absolute inset-0 z-10 rounded-2xl focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
                        aria-expanded={isExpanded} aria-label={`${hi ? 'ऑर्डर की जानकारी' : 'Order details'} ${order.id}`}
                        onClick={() => setExpandedOrder(isExpanded ? null : order.id)} />
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 relative">
                        {/* Order Info */}
                        <div className="flex items-center gap-4">
                          <div className={cn(
                            "h-10 w-10 rounded-lg flex items-center justify-center shrink-0",
                            statusConfig.tone
                          )}>
                            <StatusIcon className="h-5 w-5" strokeWidth={1.75} />
                          </div>
                          <div>
                            <p className="text-sm text-muted-foreground mb-0.5">{hi ? 'ऑर्डर नंबर' : 'Order ID'}</p>
                            <p className="font-mono font-semibold text-sm [overflow-wrap:anywhere]">{order.id}</p>
                          </div>
                        </div>

                        {/* Order Meta */}
                        <div className="flex flex-wrap items-center gap-4 sm:gap-6">
                          <div className="text-left sm:text-right">
                            <p className="text-sm text-muted-foreground flex items-center gap-1">
                              <Calendar className="h-3 w-3" />
                              {hi ? 'तारीख' : 'Date'}
                            </p>
                            <p className="font-medium text-sm">{order.date}</p>
                          </div>
                          <div className="text-left sm:text-right">
                            <p className="text-sm text-muted-foreground flex items-center gap-1">
                              <CreditCard className="h-3 w-3" />
                              {hi ? 'कुल' : 'Total'}
                            </p>
                            <p className="font-bold text-lg">{order.total}</p>
                          </div>
                          <Badge className={cn("h-fit", statusConfig.color)}>
                            <StatusIcon className={cn("h-3 w-3 mr-1", statusConfig.iconColor)} />
                            {hi ? ({ Processing: 'तैयार हो रहा है', Shipped: 'भेजा गया', Delivered: 'पहुँच गया', Pending: 'लंबित', Cancelled: 'रद्द' }[order.status] || order.status) : order.status}
                          </Badge>
                          <ChevronRight className={cn(
                            "h-5 w-5 text-muted-foreground transition-transform duration-150 motion-reduce:transition-none",
                            isExpanded && "rotate-90"
                          )} />
                        </div>
                      </div>
                    </div>

                    {/* Expanded Content */}
                    <div hidden={!isExpanded}>
                      <div className="px-6 pb-6 pt-2 border-t border-border/50">
                        <h4 className="text-sm font-semibold text-muted-foreground mb-3 flex items-center gap-2">
                          <Package className="h-4 w-4" />
                          {hi ? 'ऑर्डर के उत्पाद' : 'Order items'} ({order.items.length})
                        </h4>
                        <div className="space-y-2">
                          {order.items.map((item, itemIndex) => (
                            <div 
                              key={itemIndex} 
                              className="flex items-center justify-between p-3 rounded-lg bg-muted/50 hover:bg-muted transition-colors"
                            >
                              <div className="flex items-center gap-3">
                                <div className="h-10 w-10 rounded-lg bg-muted flex items-center justify-center">
                                  <Package className="h-5 w-5 text-muted-foreground/50" />
                                </div>
                                <span className="font-medium [overflow-wrap:anywhere]">{item.name}</span>
                              </div>
                              <Badge variant="secondary">x{item.quantity}</Badge>
                            </div>
                          ))}
                        </div>
                        
                      </div>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        )}

        {/* {hi ? 'खरीदारी जारी रखें' : 'Continue Shopping'} CTA */}
        {orders.length > 0 && (
          <div className="text-center mt-12">
            <Button variant="outline" className="rounded-full px-8" asChild>
              <Link href="/" className="flex items-center gap-2">
                Continue Shopping
                <ArrowRight className="h-4 w-4" />
              </Link>
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

export default withPageAuthRequiredCompat(OrdersPage, {
  onRedirecting: () => (
    <div className="min-h-screen bg-background flex justify-center items-center">
      <div className="relative">
        <div className="relative bg-card rounded-xl p-8 shadow-card border border-border">
          <div className="flex items-center gap-3">
            <div className="h-8 w-8 border-2 border-primary border-t-transparent rounded-full animate-spin" />
            <p className="text-lg font-medium text-muted-foreground">Redirecting to login...</p>
          </div>
        </div>
      </div>
    </div>
  ),
  onError: error => <p>{error.message}</p>
});
