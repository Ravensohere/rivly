import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { desktopCall, DesktopContext } from '@/lib/desktopApi';
import { usePolled } from '@/components/desktop/RemoteConsole';
import { BookText, Plus, Trash2 } from 'lucide-react';

// Always-local, same as ApprovedFoldersSection.tsx: this settings screen only exists inside the
// Electron shell today, so there is no pairing/cloud mode to resolve.
const ctx: DesktopContext = { mode: 'local' };

interface DictionaryEntry {
  id: number;
  word: string;
}

/** Settings for voice dictation's personal dictionary: names, jargon, or acronyms dictation
 * doesn't recognize by default. Ported from Nova's DictionaryEditor.tsx onto the desktopCall/
 * SectionCard pattern OfficePanel.tsx's cards use (backend: GET/POST/DELETE /dictionary, see
 * Nova's api.ts:109-113). */
export default function DictionarySection() {
  const [input, setInput] = useState('');
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const words = usePolled(
    () => desktopCall<DictionaryEntry[]>(ctx, { method: 'GET', path: '/dictionary' }),
    15000,
    true,
  );

  const add = async () => {
    const word = input.trim();
    if (!word) return;
    setAdding(true);
    setError(null);
    try {
      await desktopCall(ctx, { method: 'POST', path: '/dictionary', body: { word } });
      setInput('');
      words.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setAdding(false);
    }
  };

  const remove = async (entry: DictionaryEntry) => {
    try {
      await desktopCall(ctx, { method: 'DELETE', path: `/dictionary/${entry.id}` });
      words.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const items = words.data ?? [];
  return (
    <SectionCard title="Personal dictionary" icon={<BookText className="w-4 h-4 text-primary" />}>
      <p className="text-xs text-muted-foreground">
        Names, jargon, or acronyms dictation doesn't recognize by default.
      </p>
      <div className="flex gap-2">
        <Input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void add()}
          placeholder="e.g. Ravenso"
          disabled={adding}
          className="rounded-full flex-1"
        />
        <Button size="icon" className="rounded-full shrink-0" disabled={adding || !input.trim()} onClick={() => void add()}>
          <Plus className="w-4 h-4" />
        </Button>
      </div>
      {(words.error || error) && <p className="text-xs text-destructive">{error ?? words.error}</p>}
      {items.length === 0 && !words.error && (
        <p className="text-xs text-muted-foreground text-center">No custom words yet.</p>
      )}
      <ul className="flex flex-col gap-1.5 max-h-56 overflow-auto list-none p-0 m-0">
        {items.map((w) => (
          <li key={w.id} className="flex items-center gap-2 rounded-xl px-2 py-1.5 hover:bg-accent/40 text-sm">
            <span className="flex-1 truncate">{w.word}</span>
            <button
              type="button"
              onClick={() => void remove(w)}
              aria-label={`Remove ${w.word}`}
              className="text-muted-foreground hover:text-destructive shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </li>
        ))}
      </ul>
    </SectionCard>
  );
}

function SectionCard({ title, icon, children }: { title: string; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="w-full rounded-2xl border border-border bg-card/40 p-4 flex flex-col gap-3">
      <p className="font-bold flex items-center gap-2 text-sm">
        {icon}
        {title}
      </p>
      {children}
    </div>
  );
}
