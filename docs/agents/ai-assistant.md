# AI Assistant

Read this before you change the chat panel, AI actions, chat sessions or the AI proxy. Flowchart limits are in [flowchart.md](./flowchart.md).

## Applying an answer

```
AIChatPanel → applyContent(content, strategy) → the handler the active view gave to registerContentHandler
  → a preview with the differences → the user confirms → marked.parse → DOMPurify → save
```

- Never apply an answer without the user's confirmation, and never while it is still streaming.
- Always clean HTML from an answer with DOMPurify before it is stored.
- In Notes, `confirmLockRef` stops a second click, and `originalContent` is the content from when the preview opened, not the live state. When the save fails, keep the preview open.
- On the ERD canvas the answer itself picks the action, not the tool that was picked last: DBML, SQL and column changes (`hasColumnMutations`) show Append. Never Replace. A table that the answer names needs no selection. Flowchart shows Replace and Append only for flowchart JSON.
- The Notes button (`NoteFromTextDialog`) is shown in every view. Another button appears only when the answer holds that kind of content.
- `buildViewInstruction` tells the model which buttons the current view has. Update it when you change them.

## Building the request

- Put the context of the open file and the selected text in the user message, before the request. Some models give less weight to system messages.
- Send the prompt of a picked action as its own system message (`actionPrompt`), and show the user only their own text.
- `@` mentions resolve to files of the same Project. Strip HTML and shorten each file before adding it, and keep `@FileName` in the stored message.

## Chat sessions

- `project_id` on `ai_chat_sessions` decides which Project a session belongs to. Query the Project's files on every message; do not store a list of files with the session, because files are moved and deleted.
- `GET` sessions with a Project and a file returns the sessions of that Project plus the file's sessions without a Project. With only a file it returns that file's sessions without a Project. Without either it returns `[]`: returning every session without a Project shows chats of other files.
- `sendMessage` reads the Project from `projectIdRef`, not from state, and updates the session when it changed. The callback is memoized, so state in it is stale.

## Proxy

- A guest needs `GUEST_AI_ENABLED=true` and their own API key in the request. Never use a stored key for someone who does not own it.
- Answer 502 when the provider fails, never its 401: the browser takes a 401 from our API as a signed-out user.
- In Express, watch `res.on("close")` for a client that left. `req.on("close")` fires as soon as the body is read.
- `api/ai-proxy.ts` is a separate Vercel function that does not go through Express. A rule added to the Express proxy has to be added there too.
