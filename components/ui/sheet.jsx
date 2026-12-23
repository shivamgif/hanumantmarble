"use client"

import * as React from "react"
import * as SheetPrimitive from "@radix-ui/react-dialog"
import { cva } from "class-variance-authority"
import { cn } from "@/lib/utils"
import { X } from "lucide-react"

const Sheet = SheetPrimitive.Root

const SheetTrigger = SheetPrimitive.Trigger

const SheetClose = SheetPrimitive.Close

const SheetPortal = SheetPrimitive.Portal

const SheetOverlay = React.forwardRef(({ className, ...props }, ref) => (
  <SheetPrimitive.Overlay
    className={cn(
      "fixed inset-0 z-50 bg-slate-950/25 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0",
      className
    )}
    {...props}
    ref={ref} />
))
SheetOverlay.displayName = SheetPrimitive.Overlay.displayName

const sheetVariants = cva(
  "glass fixed z-50 gap-4 p-6 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:duration-150 ease-out data-[state=open]:duration-200",
  {
    variants: {
      side: {
        top: "inset-x-0 top-0 border-b data-[state=closed]:slide-out-to-top data-[state=open]:slide-in-from-top",
        bottom:
          "inset-x-0 bottom-0 border-t pb-[max(1.5rem,env(safe-area-inset-bottom))] data-[state=closed]:slide-out-to-bottom data-[state=open]:slide-in-from-bottom data-[state=open]:duration-250",
        left: "inset-y-0 left-0 h-full w-3/4 border-r data-[state=closed]:slide-out-to-left data-[state=open]:slide-in-from-left sm:max-w-[50rem]",
        right:
          "inset-y-0 right-0 h-full w-3/4  border-l data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right sm:max-w-[50rem]",
      },
    },
    defaultVariants: {
      side: "right",
    },
  }
)

// The grab bar of a bottom sheet: pull it down to close, let go early and it
// springs back. Only the bar drags, so the sheet's own scrolling is untouched.
function SheetGrabber() {
  const drag = React.useRef(null)
  const onDown = (e) => {
    const sheet = e.currentTarget.closest("[data-sheet-side]")
    e.currentTarget.setPointerCapture(e.pointerId)
    sheet.style.transition = "none"
    drag.current = { sheet, y: e.clientY, at: e.timeStamp }
  }
  const onMove = (e) => {
    if (drag.current) drag.current.sheet.style.transform = `translateY(${Math.max(0, e.clientY - drag.current.y)}px)`
  }
  const onUp = (e) => {
    if (!drag.current) return
    const { sheet, y, at } = drag.current
    const down = e.clientY - y
    drag.current = null
    // Far enough, or a quick flick. The closing animation starts from here.
    if (e.type === "pointerup" && (down > sheet.offsetHeight * 0.3 || (down > 24 && down / (e.timeStamp - at) > 0.5))) {
      sheet.querySelector("[data-sheet-close]").click()
      return
    }
    sheet.style.transition = "transform 200ms var(--ease-out)"
    sheet.style.transform = ""
  }
  return (
    <div aria-hidden="true" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
      className="absolute inset-x-12 top-0 z-10 flex h-7 cursor-grab touch-none justify-center pt-2">
      <span className="h-1 w-9 rounded-full bg-foreground/20" />
    </div>
  )
}

// Messages lie above an open panel; answering one is not a tap outside that closes the panel.
export const ignoreToasts = (event) => {
  if (event.target.closest?.("[data-toasts]")) event.preventDefault()
}

const SheetContent = React.forwardRef(({ side = "right", className, overlayClassName, children, ...props }, ref) => (
  <SheetPortal>
    <SheetOverlay className={overlayClassName} />
    <SheetPrimitive.Content data-sheet-side={side} ref={ref} onPointerDownOutside={ignoreToasts} className={cn(sheetVariants({ side }), className)} {...props}>
      {side === "bottom" ? <SheetGrabber /> : null}
      {children}
      <SheetPrimitive.Close
        data-sheet-close=""
        className="absolute right-4 top-4 rounded-lg after:absolute after:-inset-3.5 after:content-[''] opacity-70 ring-offset-background transition-opacity hover:opacity-100 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:pointer-events-none data-[state=open]:bg-secondary">
        <X className="h-4 w-4" />
        <span className="sr-only">Close</span>
      </SheetPrimitive.Close>
    </SheetPrimitive.Content>
  </SheetPortal>
))
SheetContent.displayName = SheetPrimitive.Content.displayName

const SheetHeader = ({
  className,
  ...props
}) => (
  <div
    className={cn("flex flex-col space-y-2 text-center sm:text-left", className)}
    {...props} />
)
SheetHeader.displayName = "SheetHeader"

const SheetFooter = ({
  className,
  ...props
}) => (
  <div
    className={cn("flex flex-col-reverse sm:flex-row sm:justify-end sm:space-x-2", className)}
    {...props} />
)
SheetFooter.displayName = "SheetFooter"

const SheetTitle = React.forwardRef(({ className, ...props }, ref) => (
  <SheetPrimitive.Title
    ref={ref}
    className={cn("text-lg font-semibold text-foreground", className)}
    {...props} />
))
SheetTitle.displayName = SheetPrimitive.Title.displayName

const SheetDescription = React.forwardRef(({ className, ...props }, ref) => (
  <SheetPrimitive.Description
    ref={ref}
    className={cn("text-sm text-muted-foreground", className)}
    {...props} />
))
SheetDescription.displayName = SheetPrimitive.Description.displayName

export {
  Sheet,
  SheetPortal,
  SheetOverlay,
  SheetTrigger,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetFooter,
  SheetTitle,
  SheetDescription,
}
