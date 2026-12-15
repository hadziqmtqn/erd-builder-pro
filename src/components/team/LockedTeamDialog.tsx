import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { LockedTeam } from "@/hooks/useTeams";

/** The SaaS billing page of a Cloud Team, or null when the deployment gave no valid organization URL. */
export function lockedTeamBillingUrl(team: LockedTeam): string | null {
  if (!team.manageUrl) return null;
  try {
    const url = new URL(team.manageUrl);
    url.pathname = `${url.pathname.replace(/\/+$/, "")}/billing`;
    return url.toString();
  } catch {
    return null;
  }
}

/** Explains a Cloud Team that closed because its subscription is no longer active (BUG-124). */
export function LockedTeamDialog({
  team,
  onOpenChange,
}: {
  team: LockedTeam | null;
  onOpenChange: (open: boolean) => void;
}) {
  const billingUrl = team?.canManage ? lockedTeamBillingUrl(team) : null;

  return (
    <Dialog open={team !== null} onOpenChange={onOpenChange}>
      <DialogContent size="sm">
        {team && (
          <>
            <DialogHeader>
              <DialogTitle>{team.name} is locked</DialogTitle>
              <DialogDescription>
                This Team's subscription is no longer active, so its files are closed for now. Nothing is deleted, and your Personal workspace still works.{" "}
                {team.canManage
                  ? "Renew the subscription in your ERDBPro account to open the Team again."
                  : "Ask the Team owner to renew the subscription to open the Team again."}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
              {billingUrl && (
                <Button
                  type="button"
                  onClick={() => {
                    window.open(billingUrl, "_blank", "noopener,noreferrer");
                    onOpenChange(false);
                  }}
                >
                  Open billing
                </Button>
              )}
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
