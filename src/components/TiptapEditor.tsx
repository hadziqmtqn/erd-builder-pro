import React, { useRef, useEffect, useState } from 'react';
import { useEditor, EditorContent, ReactRenderer } from '@tiptap/react';
import { mergeAttributes } from '@tiptap/core';
import { DOMParser as ProseMirrorDOMParser } from '@tiptap/pm/model';
import type { EditorView } from '@tiptap/pm/view';
import { useAIAction } from '@/contexts/AIActionContext';
import { apiFetch } from '@/lib/api';
import { blankClickFocusPoint, isBlankAreaClick } from '@/lib/notes/blank-click-focus';
import StarterKit from '@tiptap/starter-kit';
import Placeholder from '@tiptap/extension-placeholder';
import ImageResize from 'tiptap-extension-resize-image';
import TaskItem from '@tiptap/extension-task-item';
import TaskList from '@tiptap/extension-task-list';
import { Table } from '@tiptap/extension-table';
import { Color } from '@tiptap/extension-color';
import { TextStyle } from '@tiptap/extension-text-style';
import TextAlign from '@tiptap/extension-text-align';
import { SmartTableRow, SmartTableCell, SmartTableHeader, SmartTableEngine } from '../lib/tiptap/smart-table';
import TiptapLink from '@tiptap/extension-link';
import TiptapImage from '@tiptap/extension-image';
import Underline from '@tiptap/extension-underline';
import DragHandle from '@tiptap/extension-drag-handle';
import Mention from '@tiptap/extension-mention';

import { compressImage, IMAGE_INPUT_ACCEPT } from '../lib/image-compression';
import { SlashMenu } from './SlashMenu';
import { AnimatePresence } from 'framer-motion';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { toast } from 'sonner';
import { NoteImporter } from '../lib/importers/note-importer';

import {
  LucideIconExtension,
  IconSpaceReset,
  ToggleExtension,
  Badge,
  CalendarNode,
  CustomKeyboardShortcuts,
  TrailingNode,
  ExecutableCodeBlock,
  CompanionReference,
  NoteCommentAnchor,
  NoteCommentDecorations,
} from './editor/extensions';

import { TextBubbleMenu } from './editor/menus/TextBubbleMenu';
import { TableBubbleMenu } from './editor/menus/TableBubbleMenu';
import { TableContextMenu } from './editor/menus/TableContextMenu';
import { DocumentOutline, HeadingInfo } from './editor/panels/DocumentOutline';
import { LinkDialog } from './editor/dialogs/LinkDialog';
import { FileMentionMenu, FileMentionMenuRef, FileMentionOption } from './editor/FileMentionMenu';
import { useNavigate } from 'react-router-dom';
import { localPersistence } from '@/lib/localPersistence';
import { applyToErdContent } from '@/components/ai/actions/erdActions';
import { loadDbmlCore } from '@/lib/dbml-core';
import { previewFlowchartContent } from '@/components/ai/actions/flowchartActions';
import { edgeToRelationship } from '@/lib/diagram-payload';
import { NestedTaskList } from '../lib/tiptap/nested-task-list';
import { useWorkspace } from '@/providers/WorkspaceContext';
import { ErdFromSqlDialog } from '@/components/ai/ErdFromSqlDialog';
import { FlowchartFromJsonDialog } from '@/components/ai/FlowchartFromJsonDialog';
import { CODE_BLOCK_CONVERT_EVENT, type CodeBlockConversionDetail } from './editor/extensions/ExecutableCodeBlock';
import { openNotesCompanion } from './editor/extensions/CompanionReference';
import { useNoteCommentAnchor } from '@/hooks/useNoteCommentAnchor';
import { NOTE_PANE_SNAPSHOT } from '@/lib/file-panes';
import { NoteCommentsLayer } from '@/components/notes/NoteCommentsLayer';
import type { CommentFileRef } from '@/lib/fileComments';

const MARKDOWN_PATTERNS = [
  /^\s{0,3}#{1,6}\s+\S/m,
  /^\s{0,3}(?:[-*+])\s+\S/m,
  /^\s{0,3}\d+\.\s+\S/m,
  /^\s{0,3}>\s+\S/m,
  /^\s{0,3}```[\s\S]*?^\s{0,3}```/m,
  /^\s{0,3}[-*_]{3,}\s*$/m,
  /^\s{0,3}- \[[ xX]\]\s+\S/m,
  /\[[^\]]+\]\([^)]+\)/,
  /(?:^|[^\w])(?:\*\*|__)[^\n]+(?:\*\*|__)(?:[^\w]|$)/,
  /(?:^|[^\w])~~[^\n]+~~(?:[^\w]|$)/,
  /`[^`\n]+`/,
];

function isMarkdownTable(text: string): boolean {
  const lines = text.trim().split(/\r?\n/);
  return lines.some((line, index) => {
    if (index === 0) return false;
    const previous = lines[index - 1];
    return previous.includes('|') && /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line);
  });
}

function isLikelyMarkdown(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (isMarkdownTable(trimmed)) return true;
  return MARKDOWN_PATTERNS.some(pattern => pattern.test(trimmed));
}

function unwrapMarkdownFence(text: string): string {
  const match = text.trim().match(/^```(?:markdown|md)?\s*\n([\s\S]*?)\n```$/i);
  if (!match) return text;
  const inner = match[1].trim();
  return isLikelyMarkdown(inner) ? inner : text;
}

function insertHtmlIntoView(view: EditorView, html: string): void {
  const container = document.createElement('div');
  container.innerHTML = html;
  const slice = ProseMirrorDOMParser.fromSchema(view.state.schema).parseSlice(container);
  view.dispatch(view.state.tr.replaceSelection(slice).scrollIntoView());
}

const FileMention = Mention.extend({
  parseHTML() {
    return [
      { tag: 'span[data-type="mention"]', priority: 1000 },
      { tag: 'a[data-type="mention"]', priority: 1000 },
    ];
  },
});

interface TiptapEditorProps {
  content: string;
  onChange?: (content: string) => void;
  isReadOnly?: boolean;
  /** When true, selection text is NOT synced to AI context (e.g. Notes — selection is for editing, not AI) */
  disableAISelection?: boolean;
  targetProjectId: string | number | null;
  noteTitle: string;
  compactLayout?: boolean;
  onRequestCompanion?: (type: 'erd' | 'flowchart' | 'drawing', editor: any, range: { from: number; to: number }) => void;
  onRequestComment?: (request: { id: string; beforeContent: string; content: string }) => Promise<boolean>;
  /** The Note as a comment target; with onRequestComment it turns on Notion-style block comments. */
  commentFile?: CommentFileRef | null;
  /** The Note being edited, so its uploads count against its image budget (CLD-010 G4). */
  documentUid?: string | null;
}

export function TiptapEditor({ content, onChange, isReadOnly = false, disableAISelection = false, targetProjectId, noteTitle, compactLayout = false, onRequestCompanion, onRequestComment, commentFile = null, documentUid = null }: TiptapEditorProps) {
  const { setSelectionText } = useAIAction();
  const {
    diagrams, flowcharts,
    handleSidebarDiagramCreate, handleSidebarFlowchartCreate,
    handleDiagramSelect, handleFlowchartSelect, triggerPendingErdDiff,
  } = useWorkspace();
  const navigate = useNavigate();
  const [headings, setHeadings] = React.useState<HeadingInfo[]>([]);
  const [isCoarsePointer, setIsCoarsePointer] = React.useState<boolean | null>(null);
  const [isLinkDialogOpen, setIsLinkDialogOpen] = React.useState(false);
  const [linkUrl, setLinkUrl] = React.useState('');
  const [erdDialogSchema, setErdDialogSchema] = React.useState<string | null>(null);
  const [flowchartDialogJson, setFlowchartDialogJson] = React.useState<string | null>(null);
  const [conversionPosition, setConversionPosition] = React.useState<number | undefined>();
  const fileInputRef = useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    const pointerQuery = window.matchMedia('(pointer: coarse)');
    const updatePointerMode = () => setIsCoarsePointer(pointerQuery.matches);
    updatePointerMode();
    pointerQuery.addEventListener('change', updatePointerMode);
    return () => pointerQuery.removeEventListener('change', updatePointerMode);
  }, []);

  React.useEffect(() => {
    const handleConvert = (event: Event) => {
      const detail = (event as CustomEvent<CodeBlockConversionDetail>).detail;
      if (!detail?.content) return;
      setConversionPosition(detail.position);
      if (detail.kind === 'erd') setErdDialogSchema(detail.content);
      if (detail.kind === 'flowchart') setFlowchartDialogJson(detail.content);
    };
    window.addEventListener(CODE_BLOCK_CONVERT_EVENT, handleConvert);
    return () => window.removeEventListener(CODE_BLOCK_CONVERT_EVENT, handleConvert);
  }, []);

  const mentionFilesPromiseRef = useRef<Promise<FileMentionOption[]> | null>(null);
  const loadMentionFiles = () => {
    if (mentionFilesPromiseRef.current) return mentionFilesPromiseRef.current;

    mentionFilesPromiseRef.current = (async () => {
      if (sessionStorage.getItem('auth_mode') === 'guest') {
        const [diagrams, notes, drawings, flowcharts, projects] = await Promise.all([
          localPersistence.getAllResources('erd'),
          localPersistence.getAllResources('notes'),
          localPersistence.getAllResources('drawings'),
          localPersistence.getAllResources('flowchart'),
          localPersistence.getAllResources('project'),
        ]);
        const projectNames = new Map(projects.map((project: any) => [String(project.id), project.name]));
        const mapLocal = (items: any[], type: FileMentionOption['type'], nameField: string) => items
          .filter(item => !(item.is_deleted ?? item.isDeleted))
          .map(item => {
            const uid = String(item.uid ?? item.id);
            return {
              name: item[nameField] || 'Untitled',
              type,
              uid,
              href: `/${type === 'note' ? 'notes' : type === 'diagram' ? 'diagrams' : `${type}s`}/${uid}`,
              workspaceName: projectNames.get(String(item.project_id ?? item.projectId)) || null,
            };
          });
        return [
          ...mapLocal(notes, 'note', 'title'),
          ...mapLocal(diagrams, 'diagram', 'name'),
          ...mapLocal(flowcharts, 'flowchart', 'title'),
          ...mapLocal(drawings, 'drawing', 'title'),
        ].sort((a, b) => a.name.localeCompare(b.name));
      }

      const response = await apiFetch('/api/search/files');
      const json = response.ok ? await response.json() : { data: [] };
      return (Array.isArray(json.data) ? json.data : []).map((file: any) => ({
        name: file.name || 'Untitled',
        type: file.type,
        uid: String(file.uid ?? file.id),
        href: `/${file.type === 'note' ? 'notes' : file.type === 'diagram' ? 'diagrams' : `${file.type}s`}/${file.uid ?? file.id}`,
        workspaceName: file.workspaceName,
      }));
    })().catch(() => {
      mentionFilesPromiseRef.current = null;
      return [];
    });

    return mentionFilesPromiseRef.current;
  };
  
  const handleImageUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      try {
        const compressedFile = await compressImage(file);

        const formData = new FormData();
        formData.append('image', compressedFile);
        formData.append('feature', 'notes');
        if (documentUid) formData.append('document', documentUid);

        const response = await apiFetch('/api/upload', {
          method: 'POST',
          body: formData,
          credentials: 'include',
        });

        const data = await response.json();
        
        if (!response.ok) {
          console.error('Upload failed:', data);
          throw new Error(data.error || 'Upload failed');
        }

        if (data.url) {
          // Sanitize URL - remove escaped newlines
          const cleanUrl = data.url.replace(/\\n/g, '').replace(/\\r/g, '').trim();
          
          editor?.chain()
            .focus()
            .setImage({ src: cleanUrl })
            .run();

          editor?.commands.focus('end');
        }
      } catch (error) {
        console.error('Error uploading image:', error);
        toast.error(`Failed to upload image: ${error instanceof Error ? error.message : 'Upload failed'}`);
      }
    }
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const [slashMenu, setSlashMenu] = React.useState<{
    isOpen: boolean;
    query: string;
    range: { from: number; to: number };
    coords: { top: number; left: number; bottom: number };
  }>({
    isOpen: false,
    query: '',
    range: { from: 0, to: 0 },
    coords: { top: 0, left: 0, bottom: 0 }
  });
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const [pageElement, setPageElement] = useState<HTMLDivElement | null>(null);
  const [scrollElement, setScrollElement] = useState<HTMLDivElement | null>(null);
  const [commentsWide, setCommentsWide] = useState(false);

  const extensions = React.useMemo(() => [
    TextStyle,
    Color,
    Badge,
    ToggleExtension,
    StarterKit.configure({
      link: false,
      underline: false,
      codeBlock: false,
    }),
    NoteCommentAnchor,
    NoteCommentDecorations,
    ExecutableCodeBlock,
    CompanionReference,
    TrailingNode,
    ImageResize.configure({
      inline: false,
    } as Record<string, any>),
    TaskList,
    TaskItem.configure({
      nested: true,
    }),
    NestedTaskList,
    SmartTableRow,
    SmartTableHeader,
    SmartTableCell,
    Table.configure({
      resizable: true,
      lastColumnResizable: false,
    }),
    SmartTableEngine,
    TextAlign.configure({
      types: ['heading', 'paragraph', 'tableCell', 'tableHeader'],
    }),
    Placeholder.configure({
      includeChildren: true,
      placeholder: ({ node, editor }) => {
        if (editor.isEmpty) {
          return "Type '/' for commands or start writing...";
        }
        if (node.type.name === 'paragraph') {
          return "Text";
        }
        return "";
      },
    }),
    TiptapImage.configure({
      inline: true,
      allowBase64: true,
      // Images below the fold load only when scrolled near, keeping page weight down (CLD-010 G5).
      HTMLAttributes: { loading: 'lazy', decoding: 'async' },
    }),
    LucideIconExtension,
    IconSpaceReset,
    TiptapLink.configure({
      openOnClick: false,
      HTMLAttributes: {
        class: 'text-primary underline cursor-pointer',
      },
    }),
    FileMention.configure({
      HTMLAttributes: {
        class: 'text-primary no-underline cursor-pointer font-medium bg-primary/10 rounded px-0.5',
      },
      renderHTML: ({ options, node, suggestion }) => [
        'a',
        mergeAttributes(options.HTMLAttributes, { href: String(node.attrs.id ?? '') }),
        `${suggestion?.char ?? '@'}${node.attrs.label ?? node.attrs.id ?? ''}`,
      ],
      suggestion: {
        char: '@',
        allowSpaces: true,
        items: async ({ query }) => {
          const normalizedQuery = query.trim().toLowerCase();
          const files = await loadMentionFiles();
          return files.filter(file => file.name.toLowerCase().includes(normalizedQuery));
        },
        command: ({ editor, range, props }) => {
          const file = props as unknown as FileMentionOption;
          const nodeAfter = editor.view.state.selection.$to.nodeAfter;
          const to = nodeAfter?.text?.startsWith(' ') ? range.to + 1 : range.to;
          editor.chain()
            .focus()
            .insertContentAt({ from: range.from, to }, [
              {
                type: 'mention',
                attrs: {
                  id: file.href,
                  label: file.name,
                  mentionSuggestionChar: '@',
                },
              },
              { type: 'text', text: ' ' },
            ])
            .run();
        },
        render: () => {
          let renderer: ReactRenderer<FileMentionMenuRef> | null = null;
          let unmount: (() => void) | null = null;

          return {
            onStart: (props: any) => {
              renderer = new ReactRenderer(FileMentionMenu, {
                editor: props.editor,
                props,
              });
              unmount = props.mount(renderer.element);
            },
            onUpdate: (props: any) => renderer?.updateProps(props),
            onKeyDown: ({ event }: { event: KeyboardEvent }) => renderer?.ref?.onKeyDown(event) ?? false,
            onExit: () => {
              unmount?.();
              renderer?.destroy();
              renderer = null;
              unmount = null;
            },
          };
        },
      },
    }),
    Underline,
    CalendarNode,
    CustomKeyboardShortcuts,
    DragHandle.configure({
      render: () => {
        const element = document.createElement('div');
        element.className = 'tiptap-block-drag-handle';
        element.setAttribute('aria-label', 'Drag block');
        element.setAttribute('title', 'Drag to move block');
        element.textContent = '⋮⋮';
        return element;
      },
      nested: true,
      dragImageProperties: [
        'color',
        'background-color',
        'font-family',
        'font-size',
        'font-weight',
        'line-height',
        'padding',
        'border',
        'border-radius',
      ],
    }),
  ], []);

  const editor = useEditor({
    extensions,
    content,
    editable: !isReadOnly,
    editorProps: {
      attributes: {
        className: 'tiptap-editor-content focus:outline-none focus:ring-0 border-none outline-none min-h-[500px] pb-[350px] [&_img]:block [&_img]:mx-auto [&_img]:my-6 [&_.tiptap-extension-resize-image]:block [&_.tiptap-extension-resize-image]:mx-auto [&_code]:text-primary',
      },
      handleDOMEvents: {
        click: (_view, event) => {
          const target = event.target;
          const anchor = target instanceof Element
            ? target.closest<HTMLAnchorElement>('a')
            : null;
          const href = anchor?.getAttribute('href');
          if (!href?.startsWith('/') || href.startsWith('//')) return false;

          event.preventDefault();
          navigate(href);
          return true;
        },
      },
      handlePaste: (view, event) => {
        const text = event.clipboardData?.getData('text/plain');
        const html = event.clipboardData?.getData('text/html');
        const markdownText = text ? unwrapMarkdownFence(text) : '';

        // Detect Excel/Sheets/Table paste
        const isTablePaste = html && (
          html.includes('google-sheets-html-origin') || 
          html.includes('office:excel') || 
          html.includes('mso-') || 
          (html.includes('<table') && (html.includes('style=') || html.includes('width=')))
        );

        if (isTablePaste && html) {
          (async () => {
            try {
              // Strip all inline styles, classes, and presentation attributes to ensure clean look
              const cleanHtml = DOMPurify.sanitize(html, {
                FORBID_ATTR: ['style', 'class', 'width', 'height', 'bgcolor', 'valign', 'align'],
                ADD_TAGS: ['table', 'thead', 'tbody', 'tr', 'th', 'td', 'p', 'span', 'b', 'i', 'strong', 'em', 'ul', 'ol', 'li'],
                ADD_ATTR: ['colspan', 'rowspan'] // Preserve structural attributes
              });
              
              // Normalize structure via NoteImporter (ensures thead/tbody etc)
              const processedHtml = await NoteImporter.processHtmlForEditor(cleanHtml);
              
              insertHtmlIntoView(view, processedHtml);
            } catch (error) {
              console.error('Error processing table paste:', error);
            }
          })();
          return true;
        }

        if (markdownText && isLikelyMarkdown(markdownText)) {
            // We use an async IIFE because handlePaste expects a boolean return but processing might be async
            (async () => {
              try {
                // Parse markdown to HTML
                const parsedHtml = await marked.parse(markdownText, { gfm: true, breaks: true });
                
                // Use NoteImporter's robust processing (handles tables, task lists, etc.)
                const processedHtml = await NoteImporter.processHtmlForEditor(parsedHtml);
                
                // Final sanitize
                const cleanHtml = DOMPurify.sanitize(processedHtml, {
                  ADD_ATTR: ['data-type', 'data-checked'], // Allow Tiptap specific attributes
                  ADD_TAGS: ['table', 'thead', 'tbody', 'tr', 'th', 'td']
                });
                
                insertHtmlIntoView(view, cleanHtml);
              } catch (error) {
                console.error('Error parsing markdown on paste:', error);
                // Fallback to default paste if parsing fails
                view.dispatch(view.state.tr.insertText(markdownText));
              }
            })();
            return true; // We handled the paste
        }

        // If it's already HTML and does not look like Markdown source, let Tiptap
        // preserve the existing rich clipboard structure.
        if (html) return false;

        return false;
      },
    },
  });

  // useEditor keeps the `editable` it was created with, and the role can change while the note is open (BUG-061).
  useEffect(() => {
    if (editor && !editor.isDestroyed && editor.isEditable === isReadOnly) editor.setEditable(!isReadOnly, false);
  }, [editor, isReadOnly]);

  const insertGeneratedCompanion = React.useCallback((type: 'erd' | 'flowchart', file: any) => {
    if (!editor) return;
    const at = conversionPosition === undefined
      ? editor.state.selection.to
      : conversionPosition + (editor.state.doc.nodeAt(conversionPosition)?.nodeSize ?? 0);
    requestAnimationFrame(() => {
      if (editor.isDestroyed) return;
      editor.chain().insertContentAt(at, [
        { type: 'companionReference', attrs: { targetType: type, targetUid: String(file.uid ?? file.id), title: file.name ?? file.title ?? 'Untitled' } },
        { type: 'paragraph' },
      ]).run();
      toast.success(`${type === 'erd' ? 'ERD' : 'Flowchart'} created. Open it from the card below this code block.`);
    });
  }, [conversionPosition, editor]);

  const persistGeneratedErd = React.useCallback(async (file: any, schema: string) => {
    try {
      await loadDbmlCore();
      const result = applyToErdContent([], [], 'erd-generate-sql', schema);
      if (!result) throw new Error('Invalid DBML or SQL schema');
      const entities = result.nodes.map(node => ({ ...node.data, x: node.position.x, y: node.position.y }));
      const relationships = result.edges.map(edgeToRelationship);
      if (sessionStorage.getItem('auth_mode') === 'guest') {
        const local = await localPersistence.getResource(file.uid ?? file.id);
        if (local) await localPersistence.saveResource({ ...local, entities, relationships, data: null, dbml_source: schema });
      } else {
        const response = await apiFetch(`/api/diagrams/save/${file.uid ?? file.id}`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ entities, relationships, viewport: { x: 0, y: 0, zoom: 1 }, data: null, dbmlSource: schema }),
        });
        if (!response.ok) throw new Error('Could not save generated ERD');
      }
      insertGeneratedCompanion('erd', file);
    } catch {
      toast.error('The ERD was created but the DBML could not be applied.');
    }
  }, [insertGeneratedCompanion]);

  const previewUpdatedErd = React.useCallback((file: any, schema: string) => {
    openNotesCompanion('erd', String(file.uid ?? file.id), file.name ?? 'Untitled', schema);
    toast.info('Review the schema changes in the split-pane');
  }, []);

  const persistGeneratedFlowchart = React.useCallback(async (file: any, json: string) => {
    try {
      const result = previewFlowchartContent(json);
      if (!result?.nodes.length) throw new Error('Invalid flowchart definition');
      const data = JSON.stringify({ nodes: result.nodes, edges: result.edges });
      if (sessionStorage.getItem('auth_mode') === 'guest') {
        const local = await localPersistence.getResource(file.uid ?? file.id);
        if (local) await localPersistence.saveResource({ ...local, data });
      } else {
        const response = await apiFetch(`/api/flowcharts/${file.uid ?? file.id}`, {
          method: 'PUT', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: file.title, data, project_id: file.project_id ?? null }),
        });
        if (!response.ok) throw new Error('Could not save generated Flowchart');
      }
      insertGeneratedCompanion('flowchart', file);
    } catch {
      toast.error('The Flowchart was created but could not be applied.');
    }
  }, [insertGeneratedCompanion]);

  // ─── Selection tracking ──────────────────────────────
  const selectionTextRef = useRef<string | null>(null);

  // Clear AI selection context when this editor is in a non-AI context (e.g. Notes)
  useEffect(() => {
    if (disableAISelection) {
      setSelectionText(null);
      selectionTextRef.current = null;
    }
  }, [disableAISelection, setSelectionText]);

  useEffect(() => {
    if (!editor) return;

    const handleSelectionUpdate = () => {
      const { from, to, empty } = editor.state.selection;
      if (!empty && !disableAISelection) {
        const text = editor.state.doc.textBetween(from, to, ' ');
        if (selectionTextRef.current !== text) {
          selectionTextRef.current = text;
          setSelectionText(text);
        }
      }

      setSlashMenu(prev => {
        if (prev.isOpen) return { ...prev, isOpen: false };
        return prev;
      });
    };

    editor.on('selectionUpdate', handleSelectionUpdate);

    return () => {
      editor.off('selectionUpdate', handleSelectionUpdate);
    };
  }, [editor, setSelectionText, disableAISelection]);

  // Normalize HTML for comparison — preserves format attrs (style) but strips
  // Tiptap normalization noise (empty class, whitespace). Used to detect real
  // content changes including format-only edits like text alignment.
  const htmlContent = (html: string) =>
    html.replace(/\s*class=""\s*/g, '').replace(/\s+/g, ' ').trim();

  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const recentLocalContentRef = useRef<string[]>([]);
  const rememberLocalContent = React.useCallback((html: string) => {
    const normalized = htmlContent(html);
    recentLocalContentRef.current = [
      normalized,
      ...recentLocalContentRef.current.filter(item => item !== normalized),
    ].slice(0, 20);
  }, []);

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    if (typeof content !== 'string') return;

    const normalizedIncoming = htmlContent(content);

    // Autosave writes the same local edits back into React state after async
    // persistence. Re-applying that content with setContent resets ProseMirror
    // selection and can throw the caret to another paragraph while the user is
    // still typing.
    if (recentLocalContentRef.current.includes(normalizedIncoming)) {
      return;
    }

    const currentHtml = editor.getHTML();
    if (currentHtml === content) return;

    // If the only difference is serializer noise, keep the live editor document
    // untouched so selection stays exactly where the user left it.
    if (htmlContent(currentHtml) === normalizedIncoming) {
      return;
    }

    editor.commands.setContent(content, { emitUpdate: false });
  }, [editor, content]);

  // Debounce ref for onChange — prevents cascading re-renders on every keystroke
  const onChangeTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  useEffect(() => {
    if (!editor || isReadOnly) return;
    const snapshot = (event: Event) => {
      const detail = (event as CustomEvent<{ uid: string; content: string | null }>).detail;
      if (detail.uid !== documentUid) return;
      detail.content = editor.getHTML();
      rememberLocalContent(detail.content);
      if (onChangeTimeoutRef.current) clearTimeout(onChangeTimeoutRef.current);
      onChangeTimeoutRef.current = null;
    };
    window.addEventListener(NOTE_PANE_SNAPSHOT, snapshot);
    return () => window.removeEventListener(NOTE_PANE_SNAPSHOT, snapshot);
  }, [editor, isReadOnly, documentUid, rememberLocalContent]);
  const headingUpdateTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const { requestCommentAtBlock, requestCommentAtSelection } = useNoteCommentAnchor({
    editor,
    onRequestComment,
    onChangeTimeoutRef,
    isReadOnly,
  });

  const commentsOn = Boolean(commentFile && onRequestComment);
  // Floating comment cards need room beside the text: below this width they become count buttons with a bottom sheet.
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container || !commentsOn || compactLayout || typeof ResizeObserver === 'undefined') { setCommentsWide(false); return; }
    const measure = () => setCommentsWide(container.clientWidth >= 900);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    return () => observer.disconnect();
  }, [commentsOn, compactLayout]);

  useEffect(() => {
    if (!editor) return;

    const extractHeadings = () => {
      const extracted: HeadingInfo[] = [];
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === 'heading' && node.attrs.level <= 5) {
          extracted.push({
            text: node.textContent,
            level: node.attrs.level,
            pos: pos + 1
          });
        }
      });
      setHeadings(current => current.length === extracted.length
        && current.every((heading, index) => heading.text === extracted[index].text
          && heading.level === extracted[index].level
          && heading.pos === extracted[index].pos)
        ? current
        : extracted);
    };

    const handleUpdate = ({ transaction }: { transaction: any }) => {
      if (transaction.getMeta('noteCommentAnchor')) {
        extractHeadings();
        return;
      }
      // Debounce onChange to avoid firing on every keystroke.
      // The parent (handleNoteChange) also has its own 400ms debounce for the actual save.
      if (onChangeTimeoutRef.current) {
        clearTimeout(onChangeTimeoutRef.current);
      }
      onChangeTimeoutRef.current = setTimeout(() => {
        if (onChangeRef.current) {
          const latestHtml = editor.getHTML();
          rememberLocalContent(latestHtml);
          onChangeRef.current(latestHtml);
        }
      }, 150);

      if (headingUpdateTimeoutRef.current) {
        clearTimeout(headingUpdateTimeoutRef.current);
      }
      headingUpdateTimeoutRef.current = setTimeout(extractHeadings, 250);

      // Slash Menu Logic
      const { $from } = editor.state.selection;
      const textFromStartContent = $from.parent.textBetween(0, $from.parentOffset, undefined, "\ufffc");
      const slashIndex = textFromStartContent.lastIndexOf('/');

      if (slashIndex !== -1) {
        const query = textFromStartContent.slice(slashIndex + 1);
        const charBeforeSlash = textFromStartContent[slashIndex - 1];
        const isValidBoundary = !charBeforeSlash || /\s/.test(charBeforeSlash) || charBeforeSlash === '\ufffc';
        
        if (isValidBoundary) {
          if (!query.includes(' ')) {
            const from = $from.pos - (textFromStartContent.length - slashIndex);
            const to = $from.pos;
            const coords = editor.view.coordsAtPos(from);
            
            setSlashMenu({ isOpen: true, query, range: { from, to }, coords });
            return;
          }
        }
      }

      setSlashMenu(prev => {
        if (prev.isOpen) return { ...prev, isOpen: false };
        return prev;
      });
    };

    editor.on('update', handleUpdate);
    extractHeadings();
    return () => {
      editor.off('update', handleUpdate);
      if (onChangeTimeoutRef.current) {
        clearTimeout(onChangeTimeoutRef.current);
      }
      if (headingUpdateTimeoutRef.current) {
        clearTimeout(headingUpdateTimeoutRef.current);
      }
    };
  }, [editor, rememberLocalContent]);

  const openLinkDialog = () => {
    if (editor) {
      const previousUrl = editor.getAttributes('link').href || '';
      setLinkUrl(previousUrl);
      setIsLinkDialogOpen(true);
    }
  };

  const handleLinkSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (editor) {
      if (linkUrl === '') {
        editor.chain().focus().extendMarkRange('link').unsetLink().run();
      } else {
        editor.chain().focus().extendMarkRange('link').setLink({ href: linkUrl }).run();
      }
      setIsLinkDialogOpen(false);
    }
  };

  // BUG-110: the editor is only as tall as its text, so a click on the empty page around or below it put the cursor
  // nowhere. Such a click now focuses the editor at the nearest point, or at the end of the note below the text.
  const focusFromBlankArea = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!editor || isReadOnly || event.button !== 0 || event.defaultPrevented) return;
    const container = event.currentTarget;
    // A click on the container's own scrollbar keeps scrolling.
    if (event.clientX >= container.getBoundingClientRect().left + container.clientLeft + container.clientWidth) return;
    const dom = editor.view.dom;
    if (!isBlankAreaClick(event.target, dom)) return;
    event.preventDefault();
    const point = blankClickFocusPoint(dom.getBoundingClientRect(), event.clientX, event.clientY);
    if (typeof point === 'string') { editor.commands.focus(point); return; }
    const hit = editor.view.posAtCoords(point);
    editor.commands.focus(hit ? hit.pos : 'end');
  };

  const scrollToHeading = (pos: number) => {
    if (editor) {
      editor.commands.focus(pos);
      setTimeout(() => {
        const domAtPos = editor.view.domAtPos(pos);
        if (domAtPos.node instanceof HTMLElement) {
          domAtPos.node.scrollIntoView({ behavior: 'smooth', block: 'center' });
        } else if (domAtPos.node.parentElement) {
          domAtPos.node.parentElement.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, 50);
    }
  };

  return (
    <div className="relative flex min-w-0 flex-col h-full bg-background text-foreground overflow-hidden">
      <input
        type="file"
        id="tiptap-image-upload"
        accept={IMAGE_INPUT_ACCEPT}
        ref={fileInputRef}
        onChange={handleImageUpload}
        className="hidden"
      />

      <DocumentOutline headings={headings} scrollToHeading={scrollToHeading} />
      <div
        ref={(element) => { scrollContainerRef.current = element; setScrollElement(element); }}
        onMouseDown={focusFromBlankArea}
        className={`flex-1 overflow-y-auto overflow-x-visible custom-scrollbar bg-background relative ${compactLayout ? 'px-2 sm:px-3' : 'px-4 sm:px-6 md:px-12'}`}
      >
        {commentsOn && editor && commentFile && onRequestComment && (
          <NoteCommentsLayer
            editor={editor}
            page={pageElement}
            container={scrollElement}
            file={commentFile}
            wide={commentsWide}
            requestCommentAtBlock={requestCommentAtBlock}
          />
        )}
        <div
          ref={setPageElement}
          className={`mx-auto my-0 min-h-[calc(100vh-200px)] bg-card border-x border-b sm:border border-border/40 shadow-none rounded-none sm:rounded-xl relative tiptap-editor-lined ${compactLayout ? 'max-w-none sm:my-3 p-4 sm:p-7' : 'max-w-4xl sm:my-6 p-4 sm:p-16'}`}
        >


          {editor && !isReadOnly && (
            <>
              <TextBubbleMenu
                editor={editor}
                openLinkDialog={openLinkDialog}
                showSendToAIButton={disableAISelection}
                onRequestComment={onRequestComment ? requestCommentAtSelection : undefined}
              />
              {isCoarsePointer && <TableBubbleMenu editor={editor} />}
            </>
          )}

          <div className="prose prose-sm sm:prose-base dark:prose-invert max-w-none tiptap-editor prose-code:before:content-none prose-code:after:content-none prose-blockquote:before:content-none prose-blockquote:after:content-none">
            <TableContextMenu
              editor={editor}
              disabled={isCoarsePointer !== false}
              onRequestComment={onRequestComment ? requestCommentAtBlock : undefined}
            >
              <EditorContent editor={editor} />
            </TableContextMenu>
          </div>

        </div>
      </div>

      <LinkDialog
        isOpen={isLinkDialogOpen}
        onOpenChange={setIsLinkDialogOpen}
        url={linkUrl}
        onUrlChange={setLinkUrl}
        onSubmit={handleLinkSubmit}
      />

      {erdDialogSchema && (
        <ErdFromSqlDialog
          schema={erdDialogSchema}
          onClose={() => { setErdDialogSchema(null); setConversionPosition(undefined); }}
          diagrams={diagrams}
          targetProjectId={targetProjectId}
          erdDefaultName={noteTitle}
          handleSidebarDiagramCreate={handleSidebarDiagramCreate}
          handleDiagramSelect={handleDiagramSelect}
          triggerPendingErdDiff={triggerPendingErdDiff}
          createSilently
          onCreated={persistGeneratedErd}
          onUpdated={previewUpdatedErd}
        />
      )}

      {flowchartDialogJson && (
        <FlowchartFromJsonDialog
          json={flowchartDialogJson}
          onClose={() => { setFlowchartDialogJson(null); setConversionPosition(undefined); }}
          flowcharts={flowcharts}
          targetProjectId={targetProjectId}
          flowchartDefaultName={noteTitle}
          handleSidebarFlowchartCreate={handleSidebarFlowchartCreate}
          handleFlowchartSelect={handleFlowchartSelect}
          createSilently
          onCreated={persistGeneratedFlowchart}
        />
      )}

      <AnimatePresence>
        {slashMenu.isOpen && (
          <SlashMenu 
            editor={editor}
            query={slashMenu.query}
            range={slashMenu.range}
            coords={slashMenu.coords}
            onClose={() => setSlashMenu(prev => ({ ...prev, isOpen: false }))}
            onRequestCompanion={onRequestCompanion}
          />
        )}
      </AnimatePresence>
    </div>
  );
}

export default TiptapEditor;
