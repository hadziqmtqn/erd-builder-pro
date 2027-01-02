import { useState, useEffect } from 'react';
import { BookText, Cable, Database, Share2, Save, Loader2, AlertCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useAIRules, ViewType } from '@/hooks/useAIRules';
import { toast } from 'sonner';

const VIEW_TABS: { id: ViewType; label: string; icon: React.ReactNode }[] = [
  { id: 'erd', label: 'ERD', icon: <Database className="w-4 h-4" /> },
  { id: 'notes', label: 'Notes', icon: <BookText className="w-4 h-4" /> },
  { id: 'flowchart', label: 'Flowchart', icon: <Share2 className="w-4 h-4" /> },
  { id: 'db-client', label: 'DB Client', icon: <Cable className="w-4 h-4" /> },
];

export function AIRulesTab() {
  const [activeView, setActiveView] = useState<ViewType>('erd');
  const { rules, isLoading, isSaving, saveRules } = useAIRules(activeView);
  const [draft, setDraft] = useState('');
  const canEdit = rules?.can_edit === true;

  useEffect(() => {
    setDraft(rules?.content ?? '');
  }, [rules]);

  const handleSave = async () => {
    await saveRules(draft);
    toast.success(`Rules saved for ${activeView.toUpperCase()}`);
  };

  return (
    <div className="p-6 space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-foreground">AI Rules</h2>
        <p className="text-sm text-muted-foreground mt-1 max-w-2xl">
          {canEdit
            ? 'Define custom rules the AI should follow when generating content in each view.'
            : 'These shared rules are managed by your SuperAdmin and apply to AI output in each view.'}
          {' '}Rules are advisory — if you explicitly ask the AI to do something that contradicts a rule,
          your request takes precedence.
        </p>
      </div>

      {/* View type tabs */}
      <div className="flex gap-1 bg-muted border border-border rounded-lg p-1 w-fit">
        {VIEW_TABS.map(tab => (
          <button
            key={tab.id}
            onClick={() => setActiveView(tab.id)}
            className={`flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-semibold transition-colors ${
              activeView === tab.id
                ? 'bg-card text-foreground shadow-segment'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            {tab.icon}
            {tab.label}
          </button>
        ))}
      </div>

      {/* Rules editor */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
            Rules for {activeView.toUpperCase()}
          </label>
          {rules && !rules.is_enabled && (
            <span className="flex items-center gap-1 text-xs text-warning font-semibold">
              <AlertCircle className="w-3 h-3" />
              Disabled
            </span>
          )}
        </div>

        {isLoading ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="w-5 h-5 text-muted-foreground animate-spin" />
          </div>
        ) : (
          <textarea
            aria-label="AI rules"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            readOnly={!canEdit}
            placeholder={`e.g. for ${activeView.toUpperCase()}:\n- Always use snake_case for naming\n- Every table must have created_at and updated_at columns\n- Use English for all identifiers\n- ...`}
            className="w-full min-h-70 bg-muted/50 border border-border rounded-lg p-4 text-sm font-mono text-foreground focus:outline-none focus:border-primary/50 resize-y placeholder:text-muted-foreground"
          />
        )}
      </div>

      {/* Footer */}
      <div className="flex items-center justify-between pt-2">
        <p className="text-xs text-muted-foreground max-w-lg">
          The AI follows these rules unless you explicitly request otherwise in your prompt.
        </p>
        {canEdit && (
          <Button
            onClick={handleSave}
            disabled={isSaving || isLoading}
            variant="outline"
            size="sm"
            className="h-8.5 px-4 border-border hover:bg-muted bg-muted/50 text-xs font-semibold"
          >
            {isSaving ? (
              <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
            ) : (
              <Save className="w-3.5 h-3.5 mr-1.5" />
            )}
            Save Rules
          </Button>
        )}
      </div>
    </div>
  );
}
