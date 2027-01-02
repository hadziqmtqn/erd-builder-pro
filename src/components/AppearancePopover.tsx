import { useCallback, useId, useRef, useState, type ReactNode } from 'react';
import { Radio } from '@base-ui/react/radio';
import { Monitor, Moon, Sun, SunMoon } from 'lucide-react';
import { BottomSheet } from '@/components/ui/bottom-sheet';
import { Capsule, CapsuleButton } from '@/components/ui/capsule';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { FileSessionContext } from '@/contexts/FileSessionContext';
import { useIsMobile } from '@/hooks/use-mobile';
import { setAppearance, useAppearance, useOpenAppearance, type Appearance } from '@/lib/appearance';
import { cn } from '@/lib/utils';
import { useWorkspace } from '@/providers/WorkspaceContext';

const THEMES = [{ value: 'light', label: 'Light', icon: Sun }, { value: 'dark', label: 'Dark', icon: Moon }, { value: 'system', label: 'System', icon: Monitor }] as const;
const ACCENTS = { graphite: 'Graphite', blue: 'Blue' };
const FONTS = { geist: 'Geist', system: 'System' };

/** The button at the end of the top bar. Its panel is a popover, and a sheet on a phone. */
export function AppearanceButton() {
  const [open, setOpen] = useState(false);
  const capsuleRef = useRef<HTMLDivElement>(null);
  const isMobile = useIsMobile();
  useOpenAppearance(useCallback(() => setOpen(true), []));
  return (
    // The button belongs to the window: its panel must not open inside the file in use.
    <FileSessionContext.Provider value={null}>
      <Capsule ref={capsuleRef}>
        {isMobile ? (
          <>
            <CapsuleButton size="bar-icon" aria-label="Appearance" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}><SunMoon /></CapsuleButton>
            <BottomSheet open={open} onOpenChange={setOpen} title="Appearance"><AppearanceFields className="gap-5 px-2 pt-1 pb-2" /></BottomSheet>
          </>
        ) : (
          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger render={<CapsuleButton size="bar-icon" aria-label="Appearance" title="Appearance" />}><SunMoon /></PopoverTrigger>
            <PopoverContent anchor={capsuleRef} align="end" sideOffset={6} aria-label="Appearance" className="w-73 p-4.25"><AppearanceFields className="gap-4" /></PopoverContent>
          </Popover>
        )}
      </Capsule>
    </FileSessionContext.Provider>
  );
}

/** Every choice applies at once and stays in this browser. */
export function AppearanceFields({ className }: { className?: string }) {
  const { theme, setTheme } = useWorkspace();
  const { accent, font, reduceEffects } = useAppearance();
  const id = useId();
  return (
    <div className={cn('grid', className)}>
      <Part id={`${id}-theme`} label="Appearance">
        <RadioGroup aria-labelledby={`${id}-theme`} value={theme} onValueChange={value => setTheme(value as typeof theme)} className="flex h-8 gap-0 rounded-lg bg-muted p-0.5 pointer-coarse:h-11">
          {THEMES.map(({ value, label, icon: Icon }) => (
            <Radio.Root key={value} value={value} nativeButton render={<button type="button" />}
              className="flex h-full flex-auto cursor-pointer items-center justify-center gap-1.5 rounded-md px-2 text-[13px] font-medium max-md:flex-1 text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/55 data-checked:bg-card data-checked:text-foreground data-checked:shadow-segment dark:data-checked:bg-foreground/16">
              <Icon aria-hidden="true" className="size-4" />{label}
            </Radio.Root>
          ))}
        </RadioGroup>
      </Part>
      <Part id={`${id}-accent`} label="Accent">
        <RadioGroup aria-labelledby={`${id}-accent`} value={accent} onValueChange={value => setAppearance({ accent: value as Appearance['accent'] })} className="flex gap-5">
          {Object.entries(ACCENTS).map(([value, label]) => (
            <label key={value} className="flex h-8 cursor-pointer items-center gap-2 text-sm pointer-coarse:h-11"><RadioGroupItem value={value} />{label}</label>
          ))}
        </RadioGroup>
      </Part>
      <Part id={`${id}-font`} label="Font">
        <Select items={FONTS} value={font} onValueChange={value => setAppearance({ font: value as Appearance['font'] })}>
          <SelectTrigger aria-labelledby={`${id}-font`} aria-describedby={`${id}-font-hint`} className="border-transparent bg-secondary hover:bg-foreground/13 max-md:rounded-tile [&>svg]:size-3.5"><SelectValue /></SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            {Object.entries(FONTS).map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}
          </SelectContent>
        </Select>
        <p id={`${id}-font-hint`} className="text-[13px] leading-[1.4] text-muted-foreground">System shows Apple’s own font on Apple devices.</p>
      </Part>
      <div className="flex items-center gap-4 border-t pt-4">
        <label htmlFor={`${id}-effects`} className="min-w-0 flex-1 text-sm leading-none font-medium">
          Reduce effects
          <span id={`${id}-effects-hint`} className="block text-[13px] leading-[1.4] font-normal text-muted-foreground">No blur or motion. Best for older laptops.</span>
        </label>
        <Switch id={`${id}-effects`} aria-label="Reduce effects" aria-describedby={`${id}-effects-hint`} checked={reduceEffects} onCheckedChange={checked => setAppearance({ reduceEffects: checked })} />
      </div>
    </div>
  );
}

const Part = ({ id, label, children }: { id: string; label: string; children: ReactNode }) => (
  <div className="grid gap-2"><span id={id} className="text-sm leading-none font-medium">{label}</span>{children}</div>
);
