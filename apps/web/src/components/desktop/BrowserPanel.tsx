import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { desktopCall, DesktopContext } from '@/lib/desktopApi';
import { SectionCard } from '@/components/desktop-settings/SectionCard';
import { Globe, Search, FileText, MousePointerClick, PenLine, UploadCloud, DownloadCloud, Eye, RadioTower } from 'lucide-react';

const MUTED = 'text-muted-foreground';
// browser_control.py's own action timeout is 25s (one dedicated Playwright thread); give the
// relay round-trip a little headroom above that, matching app/backend/remote_rpc.py's
// _SLOW_PATHS entries for these same routes.
const RELAY_TIMEOUT_MS = 40_000;

/** Browser & web research control surface (master doc J01-J12) — same card/busy/error
 * convention as FilesPanel/OfficePanel. Every action drives Nova's single persistent,
 * visible Playwright/Edge session on the desktop: a real logged-in browser, not a headless
 * scraper, so site logins (J05's ChatGPT/Claude, J07's reservation sites, etc.) carry over.
 * Search doubles as J06/J07/J08/J09 (news, weather, restaurant/date research, YouTube,
 * comparisons are all this same web search with a caller-crafted query) — there is no
 * separate backend path per topic, kept lean on purpose. */
export function BrowserPanel({ ctx }: { ctx: DesktopContext }) {
  return (
    <div className="w-full flex flex-col gap-4">
      <p className={`text-xs ${MUTED} px-1`}>
        Drives the real, visible browser on your desktop — logins and sessions carry over, and nothing is sent
        anywhere beyond your own paired desktop. The hard stop before anything irreversible (payment, submit, send,
        delete) still applies; this panel can navigate, read, search, fill forms and transfer files, nothing more.
      </p>
      <NavigateCard ctx={ctx} />
      <SearchCard ctx={ctx} />
      <ReadCard ctx={ctx} />
      <ClickCard ctx={ctx} />
      <FillCard ctx={ctx} />
      <StatusCard ctx={ctx} />
      <DownloadCard ctx={ctx} />
      <UploadCard ctx={ctx} />
      <WatchCard ctx={ctx} />
    </div>
  );
}

function ResultBlock({ result, error }: { result: unknown; error: string | null }) {
  if (error) return <p className="text-xs text-destructive whitespace-pre-wrap">{error}</p>;
  if (result === null || result === undefined) return null;
  return (
    <pre className="text-xs bg-accent/30 rounded-xl p-2 overflow-auto max-h-48 whitespace-pre-wrap break-all">
      {typeof result === 'string' ? result : JSON.stringify(result, null, 2)}
    </pre>
  );
}

function useAction<T>() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<T | null>(null);
  const run = async (fn: () => Promise<T>) => {
    setBusy(true);
    setError(null);
    try {
      setResult(await fn());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setResult(null);
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, result, run };
}

function NavigateCard({ ctx }: { ctx: DesktopContext }) {
  const [url, setUrl] = useState('');
  const { busy, error, result, run } = useAction<{ title: string; text: string }>();
  const go = () =>
    void run(() =>
      desktopCall(ctx, { method: 'POST', path: '/browser/navigate', body: { url: url.trim() } }, RELAY_TIMEOUT_MS),
    );
  return (
    <SectionCard title="Open a site" icon={<Globe className="w-4 h-4 text-primary" />}>
      <p className={`text-xs ${MUTED}`}>Opens or switches the desktop browser to this address — J01/J05.</p>
      <div className="flex gap-2">
        <Input
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && url.trim() && go()}
          placeholder="https://chat.openai.com"
          disabled={busy}
          className="rounded-full flex-1"
        />
        <Button onClick={go} disabled={busy || !url.trim()} className="rounded-full shrink-0">
          {busy ? 'Opening…' : 'Go'}
        </Button>
      </div>
      <ResultBlock result={result} error={error} />
    </SectionCard>
  );
}

function SearchCard({ ctx }: { ctx: DesktopContext }) {
  const [q, setQ] = useState('');
  const { busy, error, result, run } = useAction<{
    query: string;
    results: Array<{ title: string | null; snippet: string | null; url: string | null }>;
  }>();
  const go = () =>
    void run(() =>
      desktopCall(
        ctx,
        { method: 'POST', path: '/browser/search', body: { query: q.trim(), max_results: 5 } },
        RELAY_TIMEOUT_MS,
      ),
    );
  return (
    <SectionCard title="Search the web" icon={<Search className="w-4 h-4 text-primary" />}>
      <p className={`text-xs ${MUTED}`}>
        Fresh search with real source links for every result — covers J02 (general search), J06 (news/weather, e.g.
        "weather in Austin today"), J07 (restaurants/dates, e.g. "best ramen near downtown reviews"), J08 (YouTube,
        e.g. "site:youtube.com cast iron seasoning"), and J09 (compare results — run it twice and read both).
      </p>
      <div className="flex gap-2">
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && q.trim() && go()}
          placeholder="weather in Austin today"
          disabled={busy}
          className="rounded-full flex-1"
        />
        <Button onClick={go} disabled={busy || !q.trim()} className="rounded-full shrink-0">
          {busy ? 'Searching…' : 'Search'}
        </Button>
      </div>
      {error && <p className="text-xs text-destructive whitespace-pre-wrap">{error}</p>}
      {result && (
        <div className="flex flex-col gap-2 max-h-72 overflow-auto">
          {result.results.map((r, i) => (
            <a
              key={i}
              href={r.url ?? '#'}
              target="_blank"
              rel="noreferrer"
              className="rounded-xl border border-border bg-card/40 p-2 text-xs flex flex-col gap-0.5 hover:bg-accent/30"
            >
              <span className="font-medium">{r.title}</span>
              <span className={MUTED}>{r.snippet}</span>
              <span className="text-primary truncate">{r.url}</span>
            </a>
          ))}
        </div>
      )}
    </SectionCard>
  );
}

function ReadCard({ ctx }: { ctx: DesktopContext }) {
  const { busy, error, result, run } = useAction<{ text: string }>();
  const go = () => void run(() => desktopCall(ctx, { method: 'GET', path: '/browser/read' }, RELAY_TIMEOUT_MS));
  return (
    <SectionCard title="Explain the current page" icon={<FileText className="w-4 h-4 text-primary" />}>
      <p className={`text-xs ${MUTED}`}>Reads the page's visible text right now — J03 (tabs/explain the page).</p>
      <Button onClick={go} disabled={busy} variant="outline" className="rounded-full self-start text-xs">
        {busy ? 'Reading…' : 'Read current page'}
      </Button>
      <ResultBlock result={result} error={error} />
    </SectionCard>
  );
}

function ClickCard({ ctx }: { ctx: DesktopContext }) {
  const [target, setTarget] = useState('');
  const { busy, error, result, run } = useAction<{ text: string }>();
  const go = () =>
    void run(() =>
      desktopCall(ctx, { method: 'POST', path: '/browser/click', body: { target: target.trim() } }, RELAY_TIMEOUT_MS),
    );
  return (
    <SectionCard title="Click something on the page" icon={<MousePointerClick className="w-4 h-4 text-primary" />}>
      <p className={`text-xs ${MUTED}`}>Matches a button/link by its visible text — part of J04/J07's workflows.</p>
      <div className="flex gap-2">
        <Input
          value={target}
          onChange={(e) => setTarget(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && target.trim() && go()}
          placeholder="e.g. Book now"
          disabled={busy}
          className="rounded-full flex-1"
        />
        <Button onClick={go} disabled={busy || !target.trim()} className="rounded-full shrink-0">
          {busy ? 'Clicking…' : 'Click'}
        </Button>
      </div>
      <ResultBlock result={result} error={error} />
    </SectionCard>
  );
}

function FillCard({ ctx }: { ctx: DesktopContext }) {
  const [target, setTarget] = useState('');
  const [text, setText] = useState('');
  const [submit, setSubmit] = useState(false);
  const { busy, error, result, run } = useAction<{ text: string }>();
  const go = () =>
    void run(() =>
      desktopCall(
        ctx,
        { method: 'POST', path: '/browser/fill', body: { target: target.trim(), text, submit } },
        RELAY_TIMEOUT_MS,
      ),
    );
  return (
    <SectionCard title="Fill a form field" icon={<PenLine className="w-4 h-4 text-primary" />}>
      <p className={`text-xs ${MUTED}`}>
        Matches a field by its label/placeholder, then types into it — J04. External side effects (an actual
        submit) only happen if you check "submit" below; nothing irreversible fires without that.
      </p>
      <Input
        value={target}
        onChange={(e) => setTarget(e.target.value)}
        placeholder="Field label, e.g. Email address"
        disabled={busy}
        className="rounded-full"
      />
      <Input
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Text to type"
        disabled={busy}
        className="rounded-full"
      />
      <label className="flex items-center gap-2 text-xs px-1">
        <input type="checkbox" checked={submit} onChange={(e) => setSubmit(e.target.checked)} disabled={busy} />
        Press Enter / submit after typing
      </label>
      <Button onClick={go} disabled={busy || !target.trim()} className="rounded-full self-start">
        {busy ? 'Filling…' : 'Fill'}
      </Button>
      <ResultBlock result={result} error={error} />
    </SectionCard>
  );
}

function StatusCard({ ctx }: { ctx: DesktopContext }) {
  const { busy, error, result, run } = useAction<{ open: boolean; url?: string; title?: string }>();
  const go = () => void run(() => desktopCall(ctx, { method: 'GET', path: '/browser/status' }, RELAY_TIMEOUT_MS));
  return (
    <SectionCard title="Browser progress" icon={<Eye className="w-4 h-4 text-primary" />}>
      <p className={`text-xs ${MUTED}`}>
        Shows the real current page/action state — J11. It never bypasses a login or CAPTCHA; if one is showing,
        this just reports it.
      </p>
      <Button onClick={go} disabled={busy} variant="outline" className="rounded-full self-start text-xs">
        {busy ? 'Checking…' : 'Check status'}
      </Button>
      <ResultBlock result={result} error={error} />
    </SectionCard>
  );
}

function DownloadCard({ ctx }: { ctx: DesktopContext }) {
  const [target, setTarget] = useState('');
  const { busy, error, result, run } = useAction<{ path: string; filename: string }>();
  const go = () =>
    void run(() =>
      desktopCall(
        ctx,
        { method: 'POST', path: '/browser/download', body: { target: target.trim() } },
        RELAY_TIMEOUT_MS,
      ),
    );
  return (
    <SectionCard title="Download a file" icon={<DownloadCloud className="w-4 h-4 text-primary" />}>
      <p className={`text-xs ${MUTED}`}>
        Clicks a download link/button and saves the result to a known folder on the desktop (backend/data/downloads)
        — J12.
      </p>
      <div className="flex gap-2">
        <Input
          value={target}
          onChange={(e) => setTarget(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && target.trim() && go()}
          placeholder="e.g. Download PDF"
          disabled={busy}
          className="rounded-full flex-1"
        />
        <Button onClick={go} disabled={busy || !target.trim()} className="rounded-full shrink-0">
          {busy ? 'Downloading…' : 'Download'}
        </Button>
      </div>
      <ResultBlock result={result} error={error} />
    </SectionCard>
  );
}

function UploadCard({ ctx }: { ctx: DesktopContext }) {
  const [target, setTarget] = useState('');
  const [path, setPath] = useState('');
  const { busy, error, result, run } = useAction<{ uploaded: string; target: string }>();
  const go = () =>
    void run(() =>
      desktopCall(
        ctx,
        { method: 'POST', path: '/browser/upload', body: { target: target.trim(), path: path.trim() } },
        RELAY_TIMEOUT_MS,
      ),
    );
  return (
    <SectionCard title="Upload a file" icon={<UploadCloud className="w-4 h-4 text-primary" />}>
      <p className={`text-xs ${MUTED}`}>
        Attaches a local file (by its path on the desktop) to a page's file-input control — J12. The file must
        already exist on the desktop; nothing is picked implicitly.
      </p>
      <Input
        value={target}
        onChange={(e) => setTarget(e.target.value)}
        placeholder="File input label, e.g. Attachment"
        disabled={busy}
        className="rounded-full"
      />
      <Input
        value={path}
        onChange={(e) => setPath(e.target.value)}
        placeholder="C:\\Users\\you\\Documents\\resume.pdf"
        disabled={busy}
        className="rounded-full"
      />
      <Button onClick={go} disabled={busy || !target.trim() || !path.trim()} className="rounded-full self-start">
        {busy ? 'Uploading…' : 'Upload'}
      </Button>
      <ResultBlock result={result} error={error} />
    </SectionCard>
  );
}

function WatchCard({ ctx }: { ctx: DesktopContext }) {
  const [url, setUrl] = useState('');
  const { busy, error, result, run } = useAction<{ url: string; changed: boolean; first_check: boolean }>();
  const go = () =>
    void run(() =>
      desktopCall(ctx, { method: 'POST', path: '/browser/watch', body: { url: url.trim() } }, RELAY_TIMEOUT_MS),
    );
  return (
    <SectionCard title="Watch a page for changes" icon={<RadioTower className="w-4 h-4 text-primary" />}>
      <p className={`text-xs ${MUTED}`}>
        Manual "check now" — J10 (partial: on-demand, not yet a background schedule; there's no cron/scheduler for
        this on the desktop yet). Press it again later on the same URL to see if the text changed since last time.
      </p>
      <div className="flex gap-2">
        <Input
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && url.trim() && go()}
          placeholder="https://example.com/page-to-watch"
          disabled={busy}
          className="rounded-full flex-1"
        />
        <Button onClick={go} disabled={busy || !url.trim()} className="rounded-full shrink-0">
          {busy ? 'Checking…' : 'Check now'}
        </Button>
      </div>
      {error && <p className="text-xs text-destructive whitespace-pre-wrap">{error}</p>}
      {result && (
        <p className="text-xs">
          {result.first_check
            ? 'First check — saved as the baseline.'
            : result.changed
              ? 'Changed since the last check.'
              : 'No change since the last check.'}
        </p>
      )}
    </SectionCard>
  );
}
