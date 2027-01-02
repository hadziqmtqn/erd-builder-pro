# Notifications

Read this before you add an event, change who receives one, or change the bell. Notifications do not exist in Desktop and CLI; the bell is hidden there.

## Creating one

- Write one `notifications` row per recipient. Call `createNotifications()` (`server/lib/notifications.ts`) after the main change is committed.
- Store metadata only, never the text of a message, comment or document.
- Event, scope and feature types are allowlists; add a new event there. A repeated `sourceEventId` for the same recipient is skipped, and nobody is notified of their own action.
- `link` must be a path inside the app, such as `/diagrams/<uid>?thread=<id>`; anything else is dropped. A link is never proof of access: the target route checks it again.
- After the rows are stored, call `publishUserNotification(recipients)` (`server/lib/cloud-live-sync.ts`). It sends `notification.created` without content.
- Notify only for a real change. A repeated request, an autosave that sends the same Project, and a refused save (409) send nothing.

## Reading them

- `GET /api/notifications` lists the rows of the signed-in user across every workspace. For a Team the user can no longer open, return only the Team name and the event type.
- The read endpoints answer the generic not-found for another user's id.
- The bell (`NotificationBell`) loads again on focus, when the tab becomes visible, and from its live channel, never on a timer.
- The daily storage maintenance deletes read rows after `NOTIFICATION_READ_RETENTION_DAYS` and every row after `NOTIFICATION_RETENTION_DAYS`.

## Live channel

- `/api/notifications/live` runs in Cloud and in Self-host on PostgreSQL. `GET /api/notifications` returns `live`, so the bell connects only where the channel exists.
- The handshake needs the same origin, the `token` session cookie and a user who still exists. In Cloud the user must also still be linked to SSO.
- Team sockets (`/api/cloud/live-sync`) stay Cloud-only and never carry notifications. `src/lib/live-socket.ts` holds the reconnect logic both use.
- A reverse proxy in front of Self-host must forward WebSocket upgrades, or the bell only loads on focus.

## Who hears about what

Only active members of the Team, and never the person who did it. One exception: `team.member_removed` also goes to the member who was removed.

| Event | Source | Recipients | Link |
|-------|--------|------------|------|
| `discussion.reply` | `server/routes/diagrams/discussion-notifications.ts` | The thread's creator and earlier authors | `?thread=<id>` opens the thread |
| `comment.created` (also a reply) | same file | The thread's creator, earlier authors and the file's creator | `?comment=<id>` opens the Comments tab |
| `file.deleted` (to the Trash), `file.restored` | `server/lib/file-notifications.ts` | The Project's editors | The Project page; a restored file links to itself |
| `file.moved` | same file | The editors of both Projects, once each | The file |
| `project.access_granted`, `project.role_changed` | `server/lib/project-notifications.ts` | The member, and the Project's creator when someone else made the change | |
| `team.member_added`, `team.member_removed` | `server/lib/team-notifications.ts` | The member and the other Managers | None for a removed member |

- The editors of a Project (`projectEditors`) are its creator, unless a Manager limited them to Viewer or Commenter, every Team Manager, and every member with an Editor grant.
- A comment notification names the node, never the comment. Its link loads the thread to learn its node and centres ERD tables, relationships and Flowchart symbols. A deleted node, a Note block or a Drawing element only opens the thread, and a thread the user cannot load shows "This comment is no longer available."
- Only the services that trash or restore a single file send file events. Project-wide trash, Empty Trash, auto-purge and permanent delete send nothing.
- The row of a Manager or a Project's creator also names the member it is about.
- Project events come from `setProjectAccess` and `clearProjectAccess` when the stored role really changed, with the audit event id as `source_event_id`. There is no `project.access_revoked`: an active member never drops below the default Commenter.
- Team events come from the Self-host Team service: adding or reactivating a member, and deactivating, banning or quarantining one. In Cloud the members come from the control plane, so the runtime never creates these events there.
