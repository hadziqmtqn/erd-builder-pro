"use client"

import * as React from "react"
import { Switch as SwitchPrimitive } from "@base-ui/react/switch"

import { cn } from "@/lib/utils"

const Switch = React.forwardRef<
  HTMLButtonElement,
  React.ComponentPropsWithoutRef<typeof SwitchPrimitive.Root>
>(({ className, ...props }, ref) => (
  <SwitchPrimitive.Root
    data-slot="switch"
    className={cn(
      "peer inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border-2 transition focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-muted-foreground focus-visible:ring-offset-2 focus-visible:ring-offset-background data-disabled:cursor-not-allowed data-disabled:opacity-50 data-checked:border-primary data-checked:bg-primary data-unchecked:border-muted-foreground",
      className
    )}
    {...props}
    ref={ref}
  >
    {/* Windows high contrast mode replaces background colors: only a system color keeps the thumb visible there. */}
    <SwitchPrimitive.Thumb className="pointer-events-none block size-4 rounded-full transition data-checked:translate-x-5.5 data-checked:bg-primary-foreground data-unchecked:translate-x-0.5 data-unchecked:bg-muted-foreground forced-colors:bg-[CanvasText]!" />
  </SwitchPrimitive.Root>
))
Switch.displayName = "Switch"

export { Switch }
