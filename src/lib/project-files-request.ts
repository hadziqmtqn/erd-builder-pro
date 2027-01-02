const REQUEST = 'project-files:open';
export type ProjectFilesList = 'new' | 'all';

/** The menu of a file on a phone asks for a list of the Project: there is no tab bar there. `ProjectFileTabs` shows it. */
export const requestProjectFiles = (list: ProjectFilesList): void => { window.dispatchEvent(new CustomEvent(REQUEST, { detail: list })); };

export function onProjectFilesRequest(handler: (list: ProjectFilesList) => void): () => void {
  const answer = (event: Event) => handler((event as CustomEvent<ProjectFilesList>).detail);
  window.addEventListener(REQUEST, answer);
  return () => window.removeEventListener(REQUEST, answer);
}
