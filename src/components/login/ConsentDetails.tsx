import type { ReactNode } from 'react';
import { Check, Pencil, X, type LucideIcon } from 'lucide-react';

export type AuthorizationDetails = {
  authorization_id: string;
  redirect_uri: string;
  scope: string;
  client: { id: string; name: string; uri?: string };
  user: { id: string; email: string };
};

/** What the app asks for, in full: this part scrolls, and the two answers below it always stay in view. */
export function ConsentDetails({ details, canWrite }: { details: AuthorizationDetails; canWrite: boolean }) {
  return (
    <div
      role="region" aria-label="What this app asks for" tabIndex={0}
      className="grid min-h-0 gap-4.5 overflow-y-auto px-6 pt-px pb-5.5 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/55 focus-visible:ring-inset max-md:px-4.5 max-md:pb-4.5"
    >
      <dl className="grid gap-2 rounded-tile bg-muted px-3.5 py-3">
        <Fact name="App"><span className="font-medium">{details.client.name}</span></Fact>
        <Fact name="Redirect"><span className="font-mono text-[13px] leading-4.5">{details.redirect_uri}</span></Fact>
        <Fact name="Account">{details.user.email}</Fact>
      </dl>
      <Group title="It can read">
        <List icon={Check} items={[
          'Projects, ERDs, Notes, Flowcharts, Drawings, and their version history',
          'In your Personal workspace and every active team you can open. It follows your access.',
        ]} />
      </Group>
      {canWrite && (
        <section className="grid gap-2 rounded-tile bg-[color-mix(in_oklab,var(--warning)_10%,var(--card))] px-3.5 py-3">
          <h2 className="font-medium">It can also propose changes</h2>
          <List icon={Pencil} items={['Ask to create and edit projects, ERDs, Notes, and Flowcharts']} />
          <p className="text-muted-foreground">
            Nothing is written until you approve it. Only if you choose <strong className="font-medium text-foreground">Always allow</strong> for this app in ERD Builder Pro, its changes are saved without asking.
          </p>
        </section>
      )}
      <Group title="It cannot">
        <List icon={X} items={[
          canWrite ? 'Delete files' : 'Change or delete anything',
          'Open DB Client, database diagrams, or database credentials, or run SQL',
          'Read files on your computer',
        ]} />
      </Group>
      <dl className="flex flex-wrap justify-between gap-x-3 gap-y-1 border-t pt-3.5">
        <dt className="text-muted-foreground">OAuth scopes</dt>
        <dd className="font-mono text-[13px] wrap-anywhere">{details.scope || 'email'}</dd>
      </dl>
    </div>
  );
}

const Fact = ({ name, children }: { name: string; children: ReactNode }) => (
  <div className="grid grid-cols-[76px_minmax(0,1fr)] items-baseline gap-2">
    <dt className="text-[13px] text-muted-foreground">{name}</dt>
    <dd className="wrap-anywhere">{children}</dd>
  </div>
);

const Group = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="grid gap-1.75">
    <h2 className="font-medium">{title}</h2>
    {children}
  </section>
);

const List = ({ icon: Icon, items }: { icon: LucideIcon; items: string[] }) => (
  <ul className="grid gap-1.5">
    {items.map(item => (
      <li key={item} className="flex items-start gap-2.25">
        <Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />{item}
      </li>
    ))}
  </ul>
);
