import { createContext, useContext } from 'react';

export interface AssistantToggle { open: boolean; answering?: boolean; onToggle: () => void; shortcut: { label: string; ariaKeyShortcuts: string } }

/** What belongs to the whole page rather than to one file. On a phone the menu of the file has it, because there is no top bar. */
export const PageToolsContext = createContext<{ assistant?: AssistantToggle }>({});
export const usePageTools = () => useContext(PageToolsContext);
