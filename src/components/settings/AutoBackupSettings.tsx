import { useState, useEffect, useId } from 'react';
import { Loader2, RotateCcwKey } from 'lucide-react';
import { toast } from 'sonner';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { apiFetch } from '@/lib/api';

const INTERVAL_OPTIONS = [
  { value: 15, label: '15 minutes' },
  { value: 30, label: '30 minutes' },
  { value: 60, label: '1 hour' },
  { value: 360, label: '6 hours' },
  { value: 720, label: '12 hours' },
  { value: 1440, label: '24 hours' },
];

export function AutoBackupSettings() {
  const [settings, setSettings] = useState({ enabled: false, interval: 60, retention: 10 }); // interval in minutes
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const toggleId = useId();
  const { enabled, interval, retention } = settings;

  useEffect(() => {
    loadSettings();
  }, []);

  const loadSettings = async () => {
    try {
      const res = await apiFetch('/api/backups/settings/auto');
      if (res.ok) {
        const data = await res.json();
        setSettings({
          enabled: data.enabled,
          // Convert seconds to minutes for UI
          interval: Math.floor((data.interval || 3600) / 60),
          retention: data.retention || 10,
        });
      }
    } catch (err) {
      console.error('Failed to load auto-backup settings', err);
    } finally {
      setLoading(false);
    }
  };

  // Nothing can be changed during a save, so `settings` is what the server has: a change that it does not store goes back to that.
  const save = async (change: Partial<typeof settings>) => {
    setSettings({ ...settings, ...change });
    setSaving(true);
    try {
      const res = await apiFetch('/api/backups/settings/auto', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(change),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setSettings(settings);
        toast.error(err.error || 'Failed to save');
      }
    } catch {
      setSettings(settings);
      toast.error('Failed to save settings');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="px-6 py-3 border-b bg-muted/20 shrink-0 flex items-center gap-2 text-xs text-muted-foreground">
        <Loader2 className="w-3.5 h-3.5 animate-spin" />
        Loading auto-backup settings...
      </div>
    );
  }

  return (
    <div className="px-6 py-4 border-b bg-muted/20 shrink-0 space-y-3">
      {/* Header row */}
      <div className="flex items-center justify-between">
        <label htmlFor={toggleId} className="flex items-center gap-2 cursor-pointer">
          <RotateCcwKey className="w-4 h-4 text-muted-foreground" />
          <span className="text-sm font-medium text-foreground">Auto Backup</span>
        </label>
        <Switch id={toggleId} checked={enabled} onCheckedChange={(checked) => { save({ enabled: checked }); }} disabled={saving} />
      </div>

      {/* Settings (only when enabled) */}
      {enabled && (
        <div className="grid grid-cols-2 gap-4 pt-1">
          {/* Interval */}
          <div className="space-y-1">
            <label className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground/50">
              Interval
            </label>
            <Select value={String(interval)} onValueChange={(v: any) => { save({ interval: Number(v) }); }} disabled={saving}>
              <SelectTrigger className="h-8 text-xs bg-background"><SelectValue>{INTERVAL_OPTIONS.find(o => o.value === interval)?.label}</SelectValue></SelectTrigger>
              <SelectContent>{INTERVAL_OPTIONS.map(opt => (<SelectItem key={opt.value} value={String(opt.value)} className="text-xs">{opt.label}</SelectItem>))}</SelectContent>
            </Select>
          </div>

          {/* Retention */}
          <div className="space-y-1">
            <label className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground/50">
              Keep
            </label>
            <Select value={String(retention)} onValueChange={(v: any) => { save({ retention: Number(v) }); }} disabled={saving}>
              <SelectTrigger className="h-8 text-xs bg-background"><SelectValue>Last {retention} backups</SelectValue></SelectTrigger>
              <SelectContent>{[3, 5, 10, 20, 30, 50].map((n: number) => (<SelectItem key={n} value={String(n)} className="text-xs">Last {n} backups</SelectItem>))}</SelectContent>
            </Select>
          </div>
        </div>
      )}

      {saving && (
        <div className="flex items-center gap-2 text-[10px] text-muted-foreground">
          <Loader2 className="w-3 h-3 animate-spin" />
          Saving...
        </div>
      )}
    </div>
  );
}
