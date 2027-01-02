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
      "peer inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full bg-track transition-colors focus-visible:outline-hidden focus-visible:ring-3 focus-visible:ring-ring/55 data-disabled:cursor-not-allowed data-disabled:opacity-50 data-checked:bg-primary forced-colors:border",
      className
    )}
    {...props}
    ref={ref}
  >
    {/* Windows high contrast mode replaces background colors: only a system color keeps the thumb visible there. */}
    <SwitchPrimitive.Thumb className="pointer-events-none block h-5 w-6.25 rounded-full bg-knob shadow-segment transition-transform duration-200 data-checked:translate-x-4.25 data-checked:bg-primary-foreground data-unchecked:translate-x-0.5 forced-colors:bg-[CanvasText]!" />
  </SwitchPrimitive.Root>
))
Switch.displayName = "Switch"

export { Switch }
