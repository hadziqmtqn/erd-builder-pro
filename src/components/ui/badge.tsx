import * as React from "react"
import { mergeProps } from "@base-ui/react/merge-props"
import { useRender } from "@base-ui/react/use-render"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

const badgeVariants = cva(
  "group/badge inline-flex h-5 w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-full border border-transparent px-2 py-0.5 text-xs font-medium whitespace-nowrap transition-colors focus-visible:ring-3 focus-visible:ring-ring/55 has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 [&>svg]:pointer-events-none [&>svg]:size-3!",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground [a]:hover:bg-primary-hover",
        secondary:
          "bg-secondary text-secondary-foreground [a]:hover:bg-foreground/13",
        destructive:
          "bg-destructive/10 text-destructive focus-visible:ring-destructive/40 [a]:hover:bg-destructive/20",
        success: "bg-success/10 text-success",
        warning: "bg-warning/10 text-warning",
        /** A number that asks for attention: unread comments and discussions. */
        info: "min-w-5 bg-info px-1.5 text-background",
        outline:
          "border-input text-foreground [a]:hover:bg-muted [a]:hover:text-muted-foreground",
        ghost:
          "hover:bg-muted hover:text-muted-foreground",
        link: "text-primary underline-offset-4 hover:underline",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

const Badge = React.forwardRef<
  HTMLSpanElement,
  useRender.ComponentProps<"span"> & VariantProps<typeof badgeVariants>
>(({ className, variant = "default", render, ...props }, ref) => {
  return useRender({
    defaultTagName: "span",
    props: mergeProps<"span">(
      {
        ref,
        className: cn(badgeVariants({ variant }), className),
      },
      props
    ),
    render,
    state: {
      slot: "badge",
      variant,
    },
  })
})
Badge.displayName = "Badge"

export { Badge, badgeVariants }
