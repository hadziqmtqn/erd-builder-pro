import { Bot, User, Replace, ArrowDownToLine, Database, FileText, Copy, Info } from 'lucide-react';

/** Static preview of AI chat flow showing Button Actions on an SQL response */
export function ChatFlowPreview() {
  return (
    <div className="w-full max-w-4xl mx-auto px-6 pb-6">
      {/* Section header */}
      <div className="flex items-center gap-2.5 mb-4">
        <div className="h-px flex-1 bg-border" />
        <div className="flex items-center gap-1.5 text-xs font-semibold uppercase text-muted-foreground">
          <Info className="size-3" />
          AI Chat & Button Actions Preview
        </div>
        <div className="h-px flex-1 bg-border" />
      </div>

      {/* Chat conversation — scrollable */}
      <div className="rounded-xl border border-border bg-card/30 overflow-hidden">
        {/* Chat header */}
        <div className="flex items-center gap-2 px-4 py-2.5 border-b border-border bg-muted/50 shrink-0">
          <Bot className="size-3.5 text-primary" />
          <span className="text-xs font-semibold">AI Assistant</span>
          <span className="ml-auto text-xs text-muted-foreground font-medium uppercase">Preview • static</span>
        </div>

        {/* Scrollable messages */}
        <div className="p-4 space-y-5 overflow-y-auto custom-scrollbar" style={{ maxHeight: 340 }}>
          {/* ── User message 1 ── */}
          <div className="flex gap-3 flex-row-reverse">
            <div className="shrink-0 size-7 rounded-full bg-primary/10 text-primary flex items-center justify-center">
              <User className="size-3.5" />
            </div>
            <div className="flex flex-col items-end max-w-[85%] min-w-0">
              <div className="rounded-bubble px-3.5 py-2.5 text-xs leading-relaxed bg-primary text-primary-foreground">
                Generate an ERD schema for an e-commerce system with users, products, orders, order_items, and payments
              </div>
              <span className="text-xs text-muted-foreground px-1 mt-0.5">2 min ago</span>
            </div>
          </div>

          {/* ── AI response 1 ── */}
          <div className="flex gap-3 flex-row group/msg">
            <div className="shrink-0 size-7 rounded-full bg-muted text-muted-foreground flex items-center justify-center">
              <Bot className="size-3.5" />
            </div>
            <div className="flex flex-col items-start max-w-[85%] min-w-0">
              <div className="rounded-bubble px-3.5 py-2.5 text-xs leading-relaxed bg-muted/50 border border-border w-full">
                <p className="mb-2 text-muted-foreground">Here's the ERD schema for an e-commerce system:</p>
                {/* SQL code block */}
                <div className="bg-muted rounded-lg border border-border overflow-hidden mb-2">
                  <div className="flex items-center gap-1.5 px-3 py-1.5 border-b border-border bg-muted/50">
                    <span className="size-2 rounded-full bg-destructive/60" />
                    <span className="size-2 rounded-full bg-feature-notes/60" />
                    <span className="size-2 rounded-full bg-feature-flowchart/60" />
                    <span className="ml-2 text-xs text-muted-foreground font-medium">SQL</span>
                  </div>
                  <pre className="p-3 text-xs font-mono leading-relaxed text-foreground/80 overflow-x-auto">{`CREATE TABLE users (\n  id SERIAL PRIMARY KEY,\n  email VARCHAR(255) UNIQUE NOT NULL,\n  name VARCHAR(100) NOT NULL,\n  created_at TIMESTAMP DEFAULT NOW()\n);\n\nCREATE TABLE products (\n  id SERIAL PRIMARY KEY,\n  name VARCHAR(200) NOT NULL,\n  price DECIMAL(10,2) NOT NULL,\n  stock INT NOT NULL DEFAULT 0\n);\n\nCREATE TABLE orders (\n  id SERIAL PRIMARY KEY,\n  user_id INT REFERENCES users(id),\n  total DECIMAL(10,2) NOT NULL,\n  status VARCHAR(20) DEFAULT 'pending'\n);\n\nCREATE TABLE order_items (\n  id SERIAL PRIMARY KEY,\n  order_id INT REFERENCES orders(id),\n  product_id INT REFERENCES products(id),\n  quantity INT NOT NULL,\n  unit_price DECIMAL(10,2) NOT NULL\n);`}</pre>
                </div>
                <p className="text-muted-foreground text-xs">You can apply this schema directly to your ERD canvas, or save it for reference.</p>
              </div>

              <span className="text-xs text-muted-foreground px-1 mt-0.5">1 min ago</span>

              {/* ── AI Action Buttons ── */}
              <div className="flex items-center gap-1.5 h-8 mt-1">
                <button aria-label="Replace All" className="flex items-center justify-center size-8 bg-destructive/10 text-destructive border border-destructive/20 rounded-md transition-colors cursor-default" title="Replace All">
                  <Replace className="size-4" />
                </button>
                <button aria-label="Append" className="flex items-center justify-center size-8 bg-primary/10 text-primary border border-primary/20 rounded-md transition-colors cursor-default" title="Append">
                  <ArrowDownToLine className="size-4" />
                </button>
                <div className="w-px h-6 bg-border mx-1" />
                <button aria-label="Save as Note" className="flex items-center justify-center size-8 bg-feature-notes/10 text-feature-notes border border-feature-notes/30 rounded-md transition-colors cursor-default" title="Save as Note">
                  <FileText className="size-4" />
                </button>
                <button aria-label="Create or update ERD from this SQL" className="flex items-center justify-center size-8 bg-feature-erd/10 text-feature-erd border border-feature-erd/30 rounded-md transition-colors cursor-default" title="Create or update ERD from this SQL">
                  <Database className="size-4" />
                </button>
                <div className="w-px h-6 bg-border mx-1" />
                <button aria-label="Copy message" className="flex items-center justify-center size-8 bg-muted/50 border border-border text-muted-foreground rounded-md transition-colors cursor-default" title="Copy message">
                  <Copy className="size-4" />
                </button>
              </div>
            </div>
          </div>

          {/* ── User message 2 ── */}
          <div className="flex gap-3 flex-row-reverse">
            <div className="shrink-0 size-7 rounded-full bg-primary/10 text-primary flex items-center justify-center">
              <User className="size-3.5" />
            </div>
            <div className="flex flex-col items-end max-w-[85%] min-w-0">
              <div className="rounded-bubble px-3.5 py-2.5 text-xs leading-relaxed bg-primary text-primary-foreground">
                Add a payments table with payment_method, status, and reference to orders
              </div>
              <span className="text-xs text-muted-foreground px-1 mt-0.5">30s ago</span>
            </div>
          </div>

          {/* ── AI response 2 ── */}
          <div className="flex gap-3 flex-row group/msg">
            <div className="shrink-0 size-7 rounded-full bg-muted text-muted-foreground flex items-center justify-center">
              <Bot className="size-3.5" />
            </div>
            <div className="flex flex-col items-start max-w-[85%] min-w-0">
              <div className="rounded-bubble px-3.5 py-2.5 text-xs leading-relaxed bg-muted/50 border border-border w-full">
                <p className="mb-2 text-muted-foreground">Here's the payments table to add:</p>
                <div className="bg-muted rounded-lg border border-border overflow-hidden">
                  <pre className="p-3 text-xs font-mono leading-relaxed text-foreground/80 overflow-x-auto">{`CREATE TABLE payments (\n  id SERIAL PRIMARY KEY,\n  order_id INT REFERENCES orders(id),\n  amount DECIMAL(10,2) NOT NULL,\n  payment_method VARCHAR(30) NOT NULL,\n  status VARCHAR(20) DEFAULT 'pending',\n  paid_at TIMESTAMP\n);`}</pre>
                </div>
              </div>

              <span className="text-xs text-muted-foreground px-1 mt-0.5">Just now</span>

              {/* ── AI Action Buttons ── */}
              <div className="flex items-center gap-1.5 h-8 mt-1">
                <button aria-label="Replace All" className="flex items-center justify-center size-8 bg-destructive/10 text-destructive border border-destructive/20 rounded-md transition-colors cursor-default" title="Replace All">
                  <Replace className="size-4" />
                </button>
                <button aria-label="Append" className="flex items-center justify-center size-8 bg-primary/10 text-primary border border-primary/20 rounded-md transition-colors cursor-default" title="Append">
                  <ArrowDownToLine className="size-4" />
                </button>
                <div className="w-px h-6 bg-border mx-1" />
                <button aria-label="Save as Note" className="flex items-center justify-center size-8 bg-feature-notes/10 text-feature-notes border border-feature-notes/30 rounded-md transition-colors cursor-default" title="Save as Note">
                  <FileText className="size-4" />
                </button>
                <button aria-label="Create or update ERD from this SQL" className="flex items-center justify-center size-8 bg-feature-erd/10 text-feature-erd border border-feature-erd/30 rounded-md transition-colors cursor-default" title="Create or update ERD from this SQL">
                  <Database className="size-4" />
                </button>
                <div className="w-px h-6 bg-border mx-1" />
                <button aria-label="Copy message" className="flex items-center justify-center size-8 bg-muted/50 border border-border text-muted-foreground rounded-md transition-colors cursor-default" title="Copy message">
                  <Copy className="size-4" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Legend */}
      <div className="flex flex-wrap items-center gap-3 mt-3 px-1">
        <span className="text-xs text-muted-foreground font-medium uppercase">Button actions:</span>
        <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
          <span className="size-2 rounded-sm bg-destructive/20 border border-destructive/30" /> Replace
        </span>
        <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
          <span className="size-2 rounded-sm bg-primary/20 border border-primary/30" /> Append
        </span>
        <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
          <span className="size-2 rounded-sm bg-feature-notes/10 border border-feature-notes/30" /> Note
        </span>
        <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
          <span className="size-2 rounded-sm bg-feature-erd/10 border border-feature-erd/30" /> ERD
        </span>
      </div>
    </div>
  );
}
