"use client"

import * as React from "react"
import { AlertDialog as AlertDialogPrimitive } from "@base-ui/react/alert-dialog"

import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"

function AlertDialog({ ...props }: AlertDialogPrimitive.Root.Props) {
  return <AlertDialogPrimitive.Root data-slot="alert-dialog" {...props} />
}

const AlertDialogTrigger = React.forwardRef<
  HTMLButtonElement,
  AlertDialogPrimitive.Trigger.Props
>((props, ref) => {
  return (
    <AlertDialogPrimitive.Trigger
      ref={ref}
      data-slot="alert-dialog-trigger"
      {...props}
    />
  )
})
AlertDialogTrigger.displayName = "AlertDialogTrigger"

function AlertDialogPortal({ ...props }: AlertDialogPrimitive.Portal.Props) {
  return (
    <AlertDialogPrimitive.Portal data-slot="alert-dialog-portal" {...props} />
  )
}

function AlertDialogOverlay({
  className,
  onPointerDown,
  onClick,
  ...props
}: AlertDialogPrimitive.Backdrop.Props) {
  return (
    <AlertDialogPrimitive.Backdrop
      data-slot="alert-dialog-overlay"
      onPointerDown={(e) => { onPointerDown?.(e); e.stopPropagation(); }}
      onClick={(e) => { onClick?.(e); e.stopPropagation(); }}
      className={cn(
        "fixed inset-0 isolate z-[300] bg-scrim duration-150 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0",
        className
      )}
      {...props}
    />
  )
}

function AlertDialogContent({
  className,
  onPointerDown,
  onClick,
  ...props
}: AlertDialogPrimitive.Popup.Props) {
  return (
    <AlertDialogPortal>
      <AlertDialogOverlay />
      <AlertDialogPrimitive.Popup
        data-slot="alert-dialog-content"
        onPointerDown={(e) => { onPointerDown?.(e); e.stopPropagation(); }}
        onClick={(e) => { onClick?.(e); e.stopPropagation(); }}
        className={cn(
          "group/alert-dialog-content fixed top-1/2 left-1/2 z-[300] flex max-h-[85vh] w-[calc(100%-2rem)] max-w-96 -translate-x-1/2 -translate-y-1/2 flex-col gap-4.5 overflow-hidden rounded-3xl bg-popover pt-6.5 text-popover-foreground shadow-float inset-shadow-highlight duration-180 outline-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-97 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-97",
          className
        )}
        {...props}
      />
    </AlertDialogPortal>
  )
}

function AlertDialogHeader({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-dialog-header"
      className={cn(
        "flex shrink-0 flex-col items-center gap-1.5 px-6 text-center wrap-anywhere",
        className
      )}
      {...props}
    />
  )
}

function AlertDialogBody({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div 
      data-slot="alert-dialog-body"
      // The padding keeps the focus ring of a field inside the part that scrolls.
      className={cn("-my-1 grid min-h-0 flex-1 gap-4 overflow-y-auto px-6 py-1", className)}
      {...props}
    />
  )
}

function AlertDialogFooter({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-dialog-footer"
      className={cn(
        "flex shrink-0 flex-col-reverse gap-2 px-6 pt-1 pb-6 *:data-[slot=button]:h-10.5 *:data-[slot=button]:w-full *:data-[slot=button]:rounded-full *:data-[slot=button]:text-[15px] pointer-coarse:*:data-[slot=button]:h-11",
        className
      )}
      {...props}
    />
  )
}

function AlertDialogMedia({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-dialog-media"
      className={cn(
        "mb-2 inline-flex size-11 items-center justify-center rounded-tile bg-muted *:[svg:not([class*='size-'])]:size-5",
        className
      )}
      {...props}
    />
  )
}

function AlertDialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Title>) {
  return (
    <AlertDialogPrimitive.Title
      data-slot="alert-dialog-title"
      className={cn(
        "font-heading text-[19px] leading-tight font-semibold tracking-tight",
        className
      )}
      {...props}
    />
  )
}

function AlertDialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Description>) {
  return (
    <AlertDialogPrimitive.Description
      data-slot="alert-dialog-description"
      className={cn(
        "text-sm text-balance text-muted-foreground md:text-pretty *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground",
        className
      )}
      {...props}
    />
  )
}

/** `isDestructive` is for what cannot be taken back. No other button in the app is solid red. */
function AlertDialogAction({
  className,
  isDestructive = false,
  ...props
}: React.ComponentProps<typeof Button> & { isDestructive?: boolean }) {
  return (
    <Button
      className={cn(isDestructive && "bg-destructive text-destructive-foreground hover:bg-destructive/90 focus-visible:ring-destructive/40", className)}
      {...props}
    />
  )
}

const AlertDialogCancel = React.forwardRef<
  HTMLButtonElement,
  AlertDialogPrimitive.Close.Props &
    Pick<React.ComponentProps<typeof Button>, "variant" | "size">
>(({ className, variant = "secondary", size = "default", ...props }, ref) => {
  return (
    <AlertDialogPrimitive.Close
      ref={ref}
      data-slot="button"
      className={cn(className)}
      render={<Button variant={variant} size={size} />}
      {...props}
    />
  )
})
AlertDialogCancel.displayName = "AlertDialogCancel"

export {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogBody,
  AlertDialogMedia,
  AlertDialogOverlay,
  AlertDialogPortal,
  AlertDialogTitle,
  AlertDialogTrigger,
}
