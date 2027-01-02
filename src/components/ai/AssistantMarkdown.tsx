import { memo } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { CodeBlock } from './CodeBlock';
import { normalizePlanMarkdown } from './plan-question-utils';

interface AssistantMarkdownProps {
  content: string;
  isStreaming: boolean;
}

export const AssistantMarkdown = memo(function AssistantMarkdown({ content, isStreaming }: AssistantMarkdownProps) {
  const normalizedContent = normalizePlanMarkdown(content);

  return (
    <div className="prose prose-sm dark:prose-invert max-w-none text-xs" style={{ '--tw-prose-pre-bg': 'transparent' } as React.CSSProperties}>
      {isStreaming && !content ? (
        <span className="inline-flex gap-1 py-1">
          <span className="size-1.5 rounded-full bg-foreground/40 animate-bounce" style={{ animationDelay: '0ms' }} />
          <span className="size-1.5 rounded-full bg-foreground/40 animate-bounce" style={{ animationDelay: '150ms' }} />
          <span className="size-1.5 rounded-full bg-foreground/40 animate-bounce" style={{ animationDelay: '300ms' }} />
        </span>
      ) : (
        <>
          <ReactMarkdown
            remarkPlugins={[remarkGfm]}
            components={{
              table({ children, ...props }) {
                return <div className="overflow-x-auto -mx-3.5 px-3.5"><table className="min-w-full border-collapse" {...props}>{children}</table></div>;
              },
              code({ className, children, ...props }) {
                if (className || String(children).includes('\n')) return <CodeBlock className={className} children={children} />;
                return <code className="bg-muted px-1 py-0.5 rounded-sm text-xs!" {...props}>{children}</code>;
              },
            }}
          >{normalizedContent}</ReactMarkdown>
          {isStreaming && <span className="inline-block size-1.5 rounded-full bg-foreground/40 animate-pulse ml-0.5" />}
        </>
      )}
    </div>
  );
});
