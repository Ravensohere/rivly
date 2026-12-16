import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { desktopCall, DesktopContext } from '@/lib/desktopApi';
import { SectionCard } from '@/components/desktop-settings/SectionCard';
import { Monitor, Send } from 'lucide-react';

const MUTED = 'text-muted-foreground';
// Local VLM describe_screen() can legitimately take up to its own ~120s model-call timeout
// (desktop backend/vision_local.py) plus the relay round-trip; give it matching headroom like
// WhatsAppPanel does for its own slow desktop calls (see desktop remote_rpc.py's _SLOW_PATHS).
const RELAY_TIMEOUT_MS = 140_000;
const SLOW_HINT = ' This can take up to two minutes — it runs a real vision model on your PC.';

interface ScreenAnswer {
  description?: string;
  error?: string;
  captured_at: string;
  question?: string | null;
}

interface Snapshot extends ScreenAnswer {
  id: number;
}

/**
 * "What's on my screen?" panel — catalogue H01-H04/H08-H11. Captures the desktop's screen fresh
 * on every ask (never a cached/stale answer) and binds each answer to the snapshot timestamp it
 * came from (master doc 7.3 rule 4), via the dedicated POST /vision/screen-question route (new;
 * everything else reuses the desktop's existing vision_local.py + relay plumbing). This panel can
 * only ever show a description — it has no click/keyboard/type capability (H07: seeing is not
 * acting), and it deliberately does not persist history anywhere but this page's own session
 * state (7.3: screen summaries are not written into permanent memory).
 */
export function ScreenPanel({ ctx }: { ctx: DesktopContext }) {
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [snapshots, setSnapshots] = useState<Snapshot[]>([]);
  const [requestError, setRequestError] = useState<string | null>(null);
  const nextId = snapshots.length;

  const ask = async (q: string | null) => {
    if (asking) return;
    setAsking(true);
    setRequestError(null);
    try {
      const answer = await desktopCall<ScreenAnswer>(
        ctx,
        { method: 'POST', path: '/vision/screen-question', body: q ? { question: q } : {} },
        RELAY_TIMEOUT_MS,
      );
      setSnapshots((prev) => [{ ...answer, id: nextId }, ...prev].slice(0, 10));
      setQuestion('');
    } catch (e) {
      setRequestError(e instanceof Error ? e.message : String(e));
    } finally {
      setAsking(false);
    }
  };

  return (
    <SectionCard title="What's on your screen" icon={<Monitor className="w-4 h-4 text-primary" />}>
      <p className={`text-xs ${MUTED}`}>
        Captures your desktop's screen right now (every monitor, combined) and describes it with a local vision
        model — nothing is sent anywhere beyond your own paired desktop.{SLOW_HINT}
      </p>
      <div className="flex gap-2">
        <Input
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void ask(question.trim() || null)}
          placeholder="Ask about what's on screen (optional)…"
          disabled={asking}
          className="rounded-full flex-1"
        />
        <Button onClick={() => void ask(question.trim() || null)} disabled={asking} size="icon" className="rounded-full shrink-0">
          <Send className="w-4 h-4" />
        </Button>
      </div>
      <Button
        variant="outline"
        className="rounded-full self-start text-xs"
        onClick={() => void ask(null)}
        disabled={asking}
      >
        {asking ? 'Looking…' : "Just tell me what's on screen"}
      </Button>
      {requestError && <p className="text-xs text-destructive">{requestError}</p>}
      <div className="flex flex-col gap-2 max-h-96 overflow-auto">
        {snapshots.length === 0 && !asking && (
          <p className={`text-xs ${MUTED} text-center`}>No snapshots yet this session.</p>
        )}
        {snapshots.map((s) => (
          <div key={s.id} className="rounded-xl border border-border bg-card/40 p-3 text-sm flex flex-col gap-1">
            {s.question && <p className="text-xs font-medium">{s.question}</p>}
            {s.error ? (
              <p className="text-xs text-destructive">{s.error}</p>
            ) : (
              <p className="text-xs whitespace-pre-wrap">{s.description}</p>
            )}
            <p className={`text-[10px] ${MUTED}`}>Captured {new Date(s.captured_at).toLocaleTimeString()}</p>
          </div>
        ))}
      </div>
    </SectionCard>
  );
}
