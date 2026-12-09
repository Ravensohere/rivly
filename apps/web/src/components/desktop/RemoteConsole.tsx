import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { desktopCall, DesktopContext } from '@/lib/desktopApi';
import { LOCAL_DESKTOP_URL } from '@/lib/localDesktop';
import { ArrowLeft, Check, GitBranch, Plus, Send, TerminalSquare, X } from 'lucide-react';

// Lazy: this pulls in all of @xterm/xterm (~345kB). NotchPage imports usePolled from this same
// file, and is always loaded (even for phone/cloud users who never get a live terminal) - a static
// import here would drag xterm into that always-on bundle.
const LiveTerminal = lazy(() =>
  import('@/components/desktop/LiveTerminal').then((m) => ({ default: m.LiveTerminal })),
);

export interface Pane {
  id: number;
  call_sign: string;
  cli_tool: string;
  status: string;
  submission_state: string;
  project_path: string | null;
}

export interface Approval {
  id: number;
  pane_id: number | null;
  action_description: string;
  risk_level: string;
  status: string;
}

interface Polled<T> {
  data: T | null;
  error: string | null;
  refresh: () => void;
}

/** Poll `fetcher` every `intervalMs` while enabled and the tab is visible. Requests never overlap
 * (a cloud rpc takes seconds), and the next one is scheduled only after the previous settles. */
export function usePolled<T>(fetcher: () => Promise<T>, intervalMs: number, enabled: boolean): Polled<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;
  const kick = useRef<() => void>(() => {});

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let running = false;

    const run = async () => {
      if (cancelled || running) return;
      running = true;
      if (!document.hidden) {
        try {
          const next = await fetcherRef.current();
          if (!cancelled) {
            setData(next);
            setError(null);
          }
        } catch (e) {
          if (!cancelled) setError(e instanceof Error ? e.message : String(e));
        }
      }
      running = false;
      if (!cancelled) timer = setTimeout(run, intervalMs);
    };
    kick.current = () => {
      if (timer) clearTimeout(timer);
      void run();
    };
    void run();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [enabled, intervalMs]);

  return { data, error, refresh: () => kick.current() };
}

const STATE_STYLE: Record<string, string> = {
  running: 'bg-warning',
  idle: 'bg-muted-foreground',
};

// Text-color counterpart to STATE_STYLE's dot colors, for the pane-status chip — same semantic
// colors, just a discrete badge shape rather than bare colored text (Raycast/Warp convention).
const STATE_TEXT_STYLE: Record<string, string> = {
  running: 'text-warning',
  idle: 'text-[hsl(230,10%,42%)] dark:text-[hsl(230,10%,55%)]',
};

// bg-current/10 emits no CSS in Tailwind v3 (no color-mix() for currentColor until v4), so the
// pane-status chip needs its own real tinted background per status rather than reusing text color.
const STATE_BG_STYLE: Record<string, string> = {
  running: 'bg-warning/10',
  idle: 'bg-muted',
};

export function TerminalsPanel({ ctx, shellConnected }: { ctx: DesktopContext; shellConnected: boolean | null }) {
  const [selected, setSelected] = useState<Pane | null>(null);
  const panes = usePolled(() => desktopCall<Pane[]>(ctx, { method: 'GET', path: '/panes' }), 5000, selected === null);

  if (selected) {
    return <PaneView ctx={ctx} pane={selected} shellConnected={shellConnected} onBack={() => setSelected(null)} />;
  }

  return (
    <div className="w-full flex flex-col gap-2">
      {shellConnected === false && <ShellBanner />}
      {panes.error && <p className="text-sm text-destructive">{panes.error}</p>}
      {/* text-muted-foreground on this plain bg-background measures ~4.4:1, below AA; same
          hand-verified fix applied across this page's other flat-background sites. */}
      {panes.data === null && !panes.error && (
        <p className="text-sm text-[hsl(230,10%,42%)] dark:text-[hsl(230,10%,55%)] text-center">Loading terminals…</p>
      )}
      {panes.data?.length === 0 && (
        <p className="text-sm text-[hsl(230,10%,42%)] dark:text-[hsl(230,10%,55%)] text-center">No terminals yet — create one below.</p>
      )}
      {panes.data?.map((pane) => (
        <button
          key={pane.id}
          type="button"
          onClick={() => setSelected(pane)}
          className="rounded-2xl border border-border bg-card/40 p-3 text-sm flex items-center gap-3 text-left hover:bg-accent/40 transition-colors"
        >
          <span className={`w-2 h-2 rounded-full shrink-0 ${STATE_STYLE[pane.status] ?? 'bg-muted-foreground'}`} />
          <TerminalSquare className="w-4 h-4 text-muted-foreground shrink-0" />
          <span className="flex-1 min-w-0">
            <span className="font-medium font-mono">{pane.call_sign}</span>
            <span className="block text-xs text-[hsl(230,10%,42%)] dark:text-[hsl(230,10%,55%)] truncate">{pane.project_path ?? 'no project folder'}</span>
          </span>
          <span
            className={`text-[10px] uppercase tracking-wide font-medium px-1.5 py-0.5 rounded-full ${
              STATE_BG_STYLE[pane.status] ?? 'bg-muted'
            } ${STATE_TEXT_STYLE[pane.status] ?? 'text-[hsl(230,10%,42%)] dark:text-[hsl(230,10%,55%)]'}`}
          >
            {pane.status}
          </span>
        </button>
      ))}
      <NewPaneForm ctx={ctx} onCreated={(pane) => setSelected(pane)} />
    </div>
  );
}

function ShellBanner() {
  return (
    <p className="text-xs rounded-2xl border border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400 p-3">
      The terminal app isn't running on your PC, so panes can be listed but can't receive input or show output.
      Start the desktop assistant window to use them.
    </p>
  );
}

function NewPaneForm({ ctx, onCreated }: { ctx: DesktopContext; onCreated: (pane: Pane) => void }) {
  const [open, setOpen] = useState(false);
  const [callSign, setCallSign] = useState('');
  const [projectPath, setProjectPath] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create() {
    setBusy(true);
    setError(null);
    try {
      const pane = await desktopCall<Pane>(ctx, {
        method: 'POST',
        path: '/panes',
        body: { call_sign: callSign.trim(), project_path: projectPath.trim() || null },
      });
      setOpen(false);
      setCallSign('');
      setProjectPath('');
      onCreated(pane);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <Button variant="outline" className="rounded-full" onClick={() => setOpen(true)}>
        <Plus className="w-4 h-4 mr-1" /> New terminal
      </Button>
    );
  }
  return (
    <div className="rounded-2xl border border-border bg-card/60 p-3 flex flex-col gap-2">
      <Input
        placeholder="Call sign (e.g. GT1)"
        value={callSign}
        onChange={(e) => setCallSign(e.target.value)}
        maxLength={32}
        className="rounded-full"
      />
      <Input
        placeholder="Project folder on your PC (optional)"
        value={projectPath}
        onChange={(e) => setProjectPath(e.target.value)}
        className="rounded-full"
      />
      {error && <p className="text-xs text-destructive">{error}</p>}
      <div className="flex gap-2">
        <Button className="rounded-full flex-1" disabled={busy || !callSign.trim()} onClick={create}>
          Create
        </Button>
        <Button variant="ghost" className="rounded-full" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

interface GitStatus {
  branch: string;
  clean: boolean;
  files: { status: string; path: string }[];
}

function PaneView({
  ctx,
  pane,
  shellConnected,
  onBack,
}: {
  ctx: DesktopContext;
  pane: Pane;
  shellConnected: boolean | null;
  onBack: () => void;
}) {
  const callSign = pane.call_sign;
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [diffPath, setDiffPath] = useState<string | null>(null);
  const [view, setView] = useState<'output' | 'git'>('output');
  const outputRef = useRef<HTMLPreElement>(null);

  // Local mode renders LiveTerminal instead of this polled view entirely - no point polling a
  // REST endpoint whose result is never shown.
  const output = usePolled(
    () => desktopCall<{ lines: string[] }>(ctx, { method: 'GET', path: `/panes/${callSign}/output`, query: { limit: 120 } }),
    3000,
    view === 'output' && ctx.mode !== 'local',
  );
  const git = usePolled(
    () => desktopCall<GitStatus>(ctx, { method: 'GET', path: `/panes/${callSign}/git/status` }),
    8000,
    view === 'git' && diffPath === null,
  );
  const diff = usePolled(
    () =>
      desktopCall<{ diff: string; truncated?: boolean }>(ctx, {
        method: 'GET',
        path: `/panes/${callSign}/git/diff`,
        query: diffPath ? { path: diffPath } : {},
      }),
    60000,
    view === 'git' && diffPath !== null,
  );
  // terminal-host runs on a fixed port alongside the local desktop backend; cloud mode has no
  // equivalent yet (see MERGE_LOG.md), so LiveTerminal only applies in local mode. LOCAL_DESKTOP_URL
  // is undefined when the app isn't running against a local backend at all - DesktopControlPage only
  // ever sets ctx.mode to 'local' when it's set, but PaneView guards it anyway rather than rendering
  // a garbage wsUrl.
  const localWsUrl = ctx.mode === 'local' && LOCAL_DESKTOP_URL ? `ws://${new URL(LOCAL_DESKTOP_URL).hostname}:8766` : null;

  useEffect(() => {
    const el = outputRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [output.data]);

  async function send() {
    const line = text.trim();
    if (!line || sending) return;
    setSending(true);
    setSendError(null);
    try {
      await desktopCall(ctx, { method: 'POST', path: `/panes/${callSign}/send`, body: { text: line } });
      setText('');
      output.refresh();
    } catch (e) {
      setSendError(e instanceof Error ? e.message : String(e));
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="w-full flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <button type="button" onClick={onBack} className="p-2 rounded-full hover:bg-accent" title="Back to terminals">
          <ArrowLeft className="w-4 h-4" />
        </button>
        <span className="font-medium font-mono flex-1">{callSign}</span>
        <div className="flex rounded-full border border-border p-0.5 text-xs">
          {(['output', 'git'] as const).map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => {
                setView(v);
                setDiffPath(null);
              }}
              className={`px-3 py-1 rounded-full flex items-center gap-1 ${view === v ? 'bg-primary text-primary-foreground' : 'text-[hsl(230,10%,42%)] dark:text-[hsl(230,10%,55%)]'}`}
            >
              {v === 'git' && <GitBranch className="w-3 h-3" />}
              {v === 'output' ? 'Output' : 'Git'}
            </button>
          ))}
        </div>
      </div>

      {/* terminal-host is a detached process that outlives Electron, so a local-mode live terminal
          keeps working even when shellConnected is false - this banner would otherwise falsely
          claim it's broken. LiveTerminal's own connection-state status line is the accurate message
          for that case. Cloud mode's use of this banner is untouched. */}
      {shellConnected === false && !(ctx.mode === 'local' && view === 'output' && localWsUrl) && <ShellBanner />}

      {/* Kept mounted (just hidden) rather than unmounted on tab switch - unmounting closes the
          websocket and disposes the xterm instance, and terminal-host has no scrollback replay on
          reattach, so switching back would show a blank box. FitAddon.fit() on a hidden/zero-size
          element is a safe no-op. */}
      {ctx.mode === 'local' && localWsUrl && (
        <div hidden={view !== 'output'}>
          <Suspense fallback={null}>
            <LiveTerminal wsUrl={localWsUrl} paneId={pane.id} callSign={pane.call_sign} cliTool={pane.cli_tool} />
          </Suspense>
        </div>
      )}

      {view === 'output' ? (
        ctx.mode === 'local' ? (
          localWsUrl ? null : (
            <ShellBanner />
          )
        ) : (
          <>
            <pre
              ref={outputRef}
              className="rounded-2xl border border-border bg-black/80 text-green-300 font-mono text-[11px] leading-snug p-3 h-64 overflow-auto whitespace-pre-wrap break-words"
            >
              {output.error
                ? output.error
                : output.data
                  ? output.data.lines.join('\n') || '(no output yet)'
                  : 'Loading…'}
            </pre>
            <div className="flex gap-2">
              <Input
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && send()}
                placeholder={`Tell ${callSign} what to do`}
                disabled={sending}
                className="rounded-full font-mono"
              />
              <Button onClick={send} disabled={sending || !text.trim()} size="icon" className="rounded-full shrink-0">
                <Send className="w-4 h-4" />
              </Button>
            </div>
            {sendError && <p className="text-xs text-destructive">{sendError}</p>}
          </>
        )
      ) : diffPath ? (
        <div className="flex flex-col gap-2">
          <button type="button" className="text-xs underline self-start" onClick={() => setDiffPath(null)}>
            ← all changed files
          </button>
          <p className="text-xs text-[hsl(230,10%,42%)] dark:text-[hsl(230,10%,55%)] break-all">{diffPath}</p>
          <pre className="rounded-2xl border border-border bg-black/80 font-mono text-[11px] leading-snug p-3 max-h-96 overflow-auto whitespace-pre">
            {diff.error ? diff.error : diff.data ? <DiffText text={diff.data.diff} /> : 'Loading…'}
          </pre>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {git.error && <p className="text-sm text-destructive">{git.error}</p>}
          {!git.data && !git.error && (
            <p className="text-sm text-[hsl(230,10%,42%)] dark:text-[hsl(230,10%,55%)] text-center">Loading…</p>
          )}
          {git.data && (
            <>
              <p className="text-xs text-[hsl(230,10%,42%)] dark:text-[hsl(230,10%,55%)] flex items-center gap-1">
                <GitBranch className="w-3 h-3" /> {git.data.branch} · {git.data.clean ? 'clean' : `${git.data.files.length} changed`}
              </p>
              {git.data.files.map((f) => (
                <button
                  key={f.path}
                  type="button"
                  onClick={() => setDiffPath(f.path)}
                  className="rounded-2xl border border-border bg-card/40 px-3 py-2 text-xs flex gap-3 text-left hover:bg-accent/40"
                >
                  <code className="shrink-0 text-primary">{f.status.trim() || '·'}</code>
                  <span className="break-all">{f.path}</span>
                </button>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function DiffText({ text }: { text: string }) {
  // This renders on the near-black bg-black/80 pre block, not the page's flat bg-background —
  // text-muted-foreground there measures ~2.7:1 (verified by hand), well below AA. text-gray-400
  // matches its sibling colors here (green-400/red-400/sky-400, all chosen for this dark bg) and
  // measures ~5.1:1.
  if (!text) return <span className="text-gray-400">(no unstaged changes)</span>;
  return (
    <>
      {text.split('\n').map((line, i) => (
        <span
          key={i}
          className={line.startsWith('+') ? 'text-green-400' : line.startsWith('-') ? 'text-red-400' : line.startsWith('@@') ? 'text-sky-400' : 'text-gray-400'}
        >
          {line + '\n'}
        </span>
      ))}
    </>
  );
}

const RISK_STYLE: Record<string, string> = {
  // text-muted-foreground on this card's bg-card/40 measures ~4.3:1 (below AA); same hand-verified fix.
  low: 'text-[hsl(230,10%,42%)] dark:text-[hsl(230,10%,55%)]',
  medium: 'text-amber-500',
  high: 'text-destructive',
};

// bg-current/10 emits no CSS in Tailwind v3 (no color-mix() for currentColor until v4), so the
// risk chip needs its own real tinted background per level rather than reusing text color.
const RISK_BG_STYLE: Record<string, string> = {
  low: 'bg-muted',
  medium: 'bg-amber-500/10',
  high: 'bg-destructive/10',
};

export function ApprovalsPanel({
  ctx,
  approvals,
  error,
  onDecided,
}: {
  ctx: DesktopContext;
  approvals: Approval[] | null;
  error: string | null;
  onDecided: () => void;
}) {
  const [busyId, setBusyId] = useState<number | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const decide = useCallback(
    async (id: number, status: 'approved' | 'denied') => {
      setBusyId(id);
      setActionError(null);
      try {
        await desktopCall(ctx, { method: 'PATCH', path: `/approvals/${id}`, body: { status } });
        onDecided();
      } catch (e) {
        setActionError(e instanceof Error ? e.message : String(e));
      } finally {
        setBusyId(null);
      }
    },
    [ctx, onDecided],
  );

  return (
    <div className="w-full flex flex-col gap-2">
      {(error || actionError) && <p className="text-sm text-destructive">{actionError ?? error}</p>}
      {approvals === null && !error && (
        <p className="text-sm text-[hsl(230,10%,42%)] dark:text-[hsl(230,10%,55%)] text-center">Loading…</p>
      )}
      {approvals?.length === 0 && (
        <p className="text-sm text-[hsl(230,10%,42%)] dark:text-[hsl(230,10%,55%)] text-center">Nothing waiting for your approval.</p>
      )}
      {approvals?.map((a) => (
        <div key={a.id} className="rounded-2xl border border-border bg-card/40 p-3 text-sm flex flex-col gap-2">
          <div className="flex items-start gap-2">
            <p className="flex-1 break-words">{a.action_description}</p>
            {/* Risk chip (Raycast/Warp genre convention) — same RISK_STYLE semantic color, just a
                discrete badge shape. bg-current/10 emits no CSS in Tailwind v3, so RISK_BG_STYLE
                supplies a real tinted background per level instead. */}
            <span
              className={`text-[10px] uppercase tracking-wide font-medium px-1.5 py-0.5 rounded-full ${
                RISK_BG_STYLE[a.risk_level] ?? 'bg-muted'
              } ${RISK_STYLE[a.risk_level] ?? 'text-[hsl(230,10%,42%)] dark:text-[hsl(230,10%,55%)]'}`}
            >
              {a.risk_level} risk
            </span>
          </div>
          <div className="flex gap-2">
            <Button className="rounded-full flex-1" disabled={busyId === a.id} onClick={() => decide(a.id, 'approved')}>
              <Check className="w-4 h-4 mr-1" /> Approve
            </Button>
            <Button variant="outline" className="rounded-full flex-1" disabled={busyId === a.id} onClick={() => decide(a.id, 'denied')}>
              <X className="w-4 h-4 mr-1" /> Deny
            </Button>
          </div>
        </div>
      ))}
    </div>
  );
}
