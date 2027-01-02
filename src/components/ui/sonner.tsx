import { Toaster as Sonner, type ToasterProps } from "sonner"
import { CircleCheckIcon, InfoIcon, TriangleAlertIcon, OctagonXIcon, LoaderCircleIcon } from "lucide-react"
import { useToastPlace } from "@/hooks/useToastPlace"

/**
 * Neutral messages: only the icon has a color. They are at the bottom of the file in use, next to each other and at most
 * three. The tokens follow the theme of the app, so sonner needs no theme.
 */
export const Toaster = ({ ...props }: ToasterProps) => {
  const place = useToastPlace()
  return (
    <Sonner
      className="toaster group"
      position="bottom-center"
      visibleToasts={3}
      expand
      gap={8}
      closeButton
      icons={{
        success: <CircleCheckIcon className="size-[19px] text-success" />,
        info: <InfoIcon className="size-[19px] text-info" />,
        warning: <TriangleAlertIcon className="size-[19px] text-warning" />,
        error: <OctagonXIcon className="size-[19px] text-destructive" />,
        loading: <LoaderCircleIcon className="size-[19px] animate-spin text-muted-foreground" />,
      }}
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "transparent",
          "--border-radius": "var(--radius-bubble)",
          ...(place && { left: place.left, right: "auto", bottom: place.bottom, width: place.width, transform: "none" }),
        } as React.CSSProperties
      }
      toastOptions={{
        classNames: {
          toast: "font-sans! text-sm! inset-x-0! mx-auto! w-full! min-h-13.5! gap-2.75! border-0! py-2.5! pr-2.5! pl-4! shadow-float! inset-shadow-highlight! sm:w-fit! sm:min-w-72! sm:max-w-[min(30rem,100%)]!",
          icon: "m-0! size-[19px]! *:m-0!",
          content: "min-w-0! flex-1! gap-0.5! py-1!",
          title: "min-w-0! leading-5!",
          description: "text-sm! leading-5! text-muted-foreground!",
          actionButton: "m-0! h-7.5! rounded-lg! bg-pane! px-2.5! text-[13px]! text-foreground! shadow-pane! ring-1! ring-border! transition-colors! hover:bg-accent! focus-visible:ring-2! focus-visible:ring-ring! pointer-coarse:h-11! pointer-coarse:px-3.5!",
          cancelButton: "m-0! h-7.5! rounded-lg! bg-secondary! px-2.5! text-[13px]! text-secondary-foreground! pointer-coarse:h-11!",
          closeButton: "static! order-last! size-7.5! shrink-0! transform-none! rounded-lg! border-0! bg-transparent! text-muted-foreground! transition-colors! hover:bg-accent! hover:text-foreground! focus-visible:ring-2! focus-visible:ring-ring! [&_svg]:size-4! pointer-coarse:size-11!",
        },
      }}
      {...props}
    />
  )
}
