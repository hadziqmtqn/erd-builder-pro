import { Toaster as Sonner, type ToasterProps } from "sonner"
import { CircleCheckIcon, InfoIcon, TriangleAlertIcon, OctagonXIcon, Loader2Icon } from "lucide-react"

/** Neutral messages: only the icon has a color. The tokens follow the theme of the app, so sonner needs no theme. */
export const Toaster = ({ ...props }: ToasterProps) => (
  <Sonner
    className="toaster group"
    icons={{
      success: <CircleCheckIcon className="size-4 text-success" />,
      info: <InfoIcon className="size-4 text-info" />,
      warning: <TriangleAlertIcon className="size-4 text-warning" />,
      error: <OctagonXIcon className="size-4 text-destructive" />,
      loading: <Loader2Icon className="size-4 animate-spin text-muted-foreground" />,
    }}
    style={
      {
        "--normal-bg": "var(--popover)",
        "--normal-text": "var(--popover-foreground)",
        "--normal-border": "transparent",
        "--border-radius": "var(--radius-bubble)",
      } as React.CSSProperties
    }
    toastOptions={{
      classNames: {
        toast: "font-sans! shadow-float! inset-shadow-highlight!",
        description: "text-muted-foreground!",
        actionButton: "h-7! rounded-md! bg-primary! px-2.5! text-[13px]! text-primary-foreground!",
        cancelButton: "h-7! rounded-md! bg-secondary! px-2.5! text-[13px]! text-secondary-foreground!",
        closeButton: "border-border! bg-popover! text-foreground!",
      },
    }}
    {...props}
  />
)
