import { expect, it } from 'vitest';
import { openShop, page, server, step, wait } from './workspace-test-page';

const relationship = { id: 'r1', source_entity_id: 'orders', target_entity_id: 'users', source_column_id: 'total', target_column_id: 'email', type: 'one-to-many', label: '1:N' };
const lastSaved = () => server.saves.filter(({ uid }) => uid === 'shop').at(-1)?.relationships[0];
const nameConstraint = () => { void page.workspace.handleRelationshipUpdate('r1', { constraint_name: 'fk_orders_user' }); };

it.each([['still waits', 50, '/diagrams/blog'], ['still waits', 50, '/notes/plan'], ['was saved', 1500, '/diagrams/blog'], ['was saved', 1500, '/notes/plan']])('does not save an older relationship over a newer one that %s (%i ms) when the page changes to %s (BUG-199)', async (_, pause, path) => {
  await openShop({}, [relationship]);
  await step(nameConstraint);
  await wait(300);
  expect(lastSaved()).toMatchObject({ constraint_name: 'fk_orders_user' });

  await step(() => page.workspace.handleEdgeUpdate('r1', { data: { on_delete: 'CASCADE' } }));
  await wait(pause);
  await step(() => page.navigate(path));
  await wait(2500);
  expect(lastSaved()).toMatchObject({ constraint_name: 'fk_orders_user', on_delete: 'CASCADE' });
});

it('keeps the name of a constraint that is saved while the file is left', async () => {
  await openShop({}, [relationship]);
  await step(() => { nameConstraint(); page.navigate('/diagrams/blog'); });
  await wait(2500);
  expect(lastSaved()).toMatchObject({ constraint_name: 'fk_orders_user' });
});
