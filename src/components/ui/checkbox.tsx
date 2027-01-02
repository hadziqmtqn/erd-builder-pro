"use client"

import * as React from "react"
import { Checkbox as CheckboxPrimitive } from "@base-ui/react/checkbox"
import { CheckIcon, MinusIcon } from "lucide-react"

import { cn } from "@/lib/utils"

const Checkbox = React.forwardRef<
  HTMLElement,
  React.ComponentPropsWithoutRef<typeof CheckboxPrimitive.Root>
>(({ className, ...props }, ref) => (
  <CheckboxPrimitive.Root
    ref={ref}
    data-slot="checkbox"
    className={cn(
      "peer flex size-4.5 shrink-0 cursor-pointer items-center justify-center rounded-sm border bg-card text-primary-foreground transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/55 data-disabled:cursor-not-allowed data-disabled:opacity-50 data-unchecked:border-muted-foreground data-checked:border-primary data-checked:bg-primary data-indeterminate:border-primary data-indeterminate:bg-primary",
      className
    )}
    {...props}
  >
    <CheckboxPrimitive.Indicator className="flex items-center justify-center text-current">
      {props.indeterminate ? <MinusIcon className="size-3.25 stroke-[2.5]" /> : <CheckIcon className="size-3.25 stroke-[2.5]" />}
    </CheckboxPrimitive.Indicator>
  </CheckboxPrimitive.Root>
))
Checkbox.displayName = "Checkbox"

export { Checkbox }
