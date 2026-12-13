import React from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Bot, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { apiFetch } from '@/lib/api';

type ProposalStatus = { status: string; summary: string; client_name: string | null; workspace_name: string | null };

const STATUS_TEXT: Record<string, string> = {
  pending: 'Waiting for your decision. Review the request in the dialog on this page.',
  approved: 'Allowed. The AI agent is applying the changes.',
  applying: 'The AI agent is applying the changes.',
  applied: 'The changes were applied.',
  failed: 'The changes could not be applied completely.',
  rejected: 'You rejected this request. Nothing was changed.',
  expired: 'This request expired after 10 minutes without a decision. Ask the AI agent to propose it again.',
};

/**
 * ERD-009: the link a Web App agent gives the user. The decision itself is made in McpApprovalPrompt, which shows
 * this request first while the page is open; this page only says where the request stands.
 */
export function McpApprovalRoute() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const [proposal, setProposal] = React.useState<ProposalStatus | null>(null);
  const [missing, setMissing] = React.useState(false);

  React.useEffect(() => {
    let active = true;
    const load = async () => {
      const response = await apiFetch(`/api/mcp/local/proposals/${encodeURIComponent(id)}`).catch(() => null);
      if (!active) return;
      if (!response?.ok) {
        setMissing(true);
        return;
      }
      setProposal((await response.json()).proposal);
    };
    void load();
    const timer = window.setInterval(() => void load(), 3000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [id]);

  return (
    <div className="flex h-full w-full items-center justify-center p-6">
      <div className="flex max-w-md flex-col items-center gap-4 text-center">
        <div className="flex size-12 items-center justify-center rounded-full bg-primary/10">
          <Bot className="size-6 text-primary" aria-hidden />
        </div>
        <h1 className="text-xl font-semibold tracking-tight">Request from an AI agent</h1>
        {missing ? (
          <p className="text-sm text-muted-foreground">This request was not found. It may belong to another account.</p>
        ) : !proposal ? (
          <Loader2 className="size-5 animate-spin text-muted-foreground" aria-label="Loading" />
        ) : (
          <>
            <p className="text-sm">
              {proposal.client_name || 'An AI agent'}{proposal.workspace_name ? ` · Team ${proposal.workspace_name}` : ' · Personal'}
            </p>
            <p className="text-sm text-muted-foreground">{proposal.summary}</p>
            <p role="status" className="text-sm font-medium">{STATUS_TEXT[proposal.status] ?? proposal.status}</p>
          </>
        )}
        <Button variant="outline" onClick={() => navigate('/')}>Back to Home</Button>
      </div>
    </div>
  );
}
