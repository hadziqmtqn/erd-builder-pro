import { Heart } from "lucide-react";
import { openExternalUrl } from "@/lib/urlUtils";
import { Button } from "@/components/ui/button";

// ── Types ──

type SponsorSlide = {
  icon?: typeof Heart;
  logoOnLightSurfaceSrc?: string;
  logoOnDarkSurfaceSrc?: string;
  logoAlt?: string;
  title: string;
  description: string;
  buttonText: string;
  buttonAction: string;
};

// ── Data ──

export function withSponsorUtm(website: string): string {
  try {
    const url = new URL(website);
    url.searchParams.set("utm_source", "erdbuilderpro.com");
    url.searchParams.set("utm_medium", "referral");
    url.searchParams.set("utm_campaign", "sponsor");
    return url.toString();
  } catch {
    return website;
  }
}

const SPONSOR_SLIDES: SponsorSlide[] = [
  {
    logoOnLightSurfaceSrc:
      "https://s3.erdbuilderpro.com/sponsors/Sumopod-Light.png",
    logoOnDarkSurfaceSrc:
      "https://s3.erdbuilderpro.com/sponsors/Sumopod-Dark.png",
    logoAlt: "SumoPod",
    title: "Deploy your App in 15 Seconds!",
    description: "Seamless container deployment for businesses of all sizes.",
    buttonText: "Get Started →",
    buttonAction: "https://sumopod.com",
  },
];

// ── Component ──

export function SponsorCarousel() {
  const slide = SPONSOR_SLIDES[0];

  return (
    <div className="px-2 pb-2">
      <div className="overflow-hidden rounded-tile border border-sidebar-border p-3">
        <div className="flex flex-col items-center gap-1.5">
          {slide.icon ? (
            <slide.icon className="w-5 h-5 text-muted-foreground shrink-0" />
          ) : slide.logoOnDarkSurfaceSrc || slide.logoOnLightSurfaceSrc ? (
            <>
              <img
                src={slide.logoOnLightSurfaceSrc ?? slide.logoOnDarkSurfaceSrc}
                alt={slide.logoAlt ?? ""}
                className="h-8 w-auto max-w-full shrink-0 object-contain dark:hidden"
              />
              {slide.logoOnDarkSurfaceSrc && (
                <img
                  src={slide.logoOnDarkSurfaceSrc}
                  alt={slide.logoAlt ?? ""}
                  className="hidden h-8 w-auto max-w-full shrink-0 object-contain dark:block"
                />
              )}
            </>
          ) : null}

          <p className="max-w-full truncate text-center text-xs font-semibold">
            {slide.title}
          </p>
          <p className="wrap-break-word text-center text-xs leading-relaxed text-muted-foreground">
            {slide.description}
          </p>

          <Button
            type="button"
            variant="outline"
            className="mt-1 w-full"
            onClick={() => openExternalUrl(withSponsorUtm(slide.buttonAction))}
          >
            {slide.buttonText}
          </Button>
        </div>
      </div>
    </div>
  );
}
