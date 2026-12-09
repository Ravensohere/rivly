import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { desktopCall, DesktopContext } from '@/lib/desktopApi';
import { usePolled } from '@/components/desktop/RemoteConsole';
import { SectionCard } from '@/components/desktop-settings/SectionCard';
import { ArrowLeft, MessageCircle, QrCode, RefreshCw, Send } from 'lucide-react';

const MUTED = 'text-muted-foreground';
// WhatsApp Web round-trips drive real browser automation and the backend budgets up to ~200s
// for them (see desktop remote_rpc.py's _SLOW_PATHS) - the relay call below is given a matching
// timeout, and loading copy says so up front instead of looking stuck on a plain spinner.
const RELAY_TIMEOUT_MS = 210_000;
const SLOW_HINT = ' This can take up to a few minutes.';

interface WhatsAppStatus {
  logged_in: boolean;
  needs_qr: boolean;
}

interface WhatsAppChat {
  name: string;
  last_message: string;
  unread_count: number;
}

interface WhatsAppMessage {
  from_me: boolean;
  text: string;
  timestamp: string;
}

/** WhatsApp control surface: QR login when not yet paired, then a chat list with read/send -
 * mirrors OfficePanel/RemoteConsole's SectionCard + usePolled conventions. Round-trips here hit a
 * real browser automation session and can take up to ~180-200s, so this never mocks a fast local
 * timeout - usePolled's own fetch has no client-side deadline, and a slow response just leaves the
 * existing "Loading…" state up rather than erroring out early. */
export function WhatsAppPanel({ ctx }: { ctx: DesktopContext }) {
  const status = usePolled<WhatsAppStatus>(
    () => desktopCall<WhatsAppStatus>(ctx, { method: 'GET', path: '/whatsapp/status' }, RELAY_TIMEOUT_MS),
    5000,
    true,
  );

  if (status.error) {
    return <p className="text-sm text-destructive">{status.error}</p>;
  }
  if (!status.data) {
    return <p className={`text-sm ${MUTED} text-center`}>Checking WhatsApp status…{SLOW_HINT}</p>;
  }
  if (status.data.needs_qr) {
    return <QrCard ctx={ctx} />;
  }
  // status.data is always exactly one of {needs_qr: true} or {logged_in: true} - the backend's
  // status() never returns {logged_in: false, needs_qr: false} (see whatsapp_control.py), so
  // there is no third "not connected, not needing a QR" state left to render here.
  return <ChatsCard ctx={ctx} />;
}

function QrCard({ ctx }: { ctx: DesktopContext }) {
  const qr = usePolled<{ image_base64: string; mime_type: string }>(
    () => desktopCall(ctx, { method: 'GET', path: '/whatsapp/qr' }, RELAY_TIMEOUT_MS),
    20000,
    true,
  );

  return (
    <SectionCard title="Scan to connect WhatsApp" icon={<QrCode className="w-4 h-4 text-primary" />}>
      <p className={`text-xs ${MUTED}`}>
        Open WhatsApp on your phone, go to Linked Devices, and scan this code. The status above refreshes
        automatically once it's scanned.
      </p>
      {qr.error && <p className="text-xs text-destructive">{qr.error}</p>}
      {!qr.error && !qr.data && <p className={`text-xs ${MUTED} text-center`}>Loading QR code…{SLOW_HINT}</p>}
      {qr.data && (
        <img
          src={`data:${qr.data.mime_type};base64,${qr.data.image_base64}`}
          alt="WhatsApp login QR code"
          className="w-48 h-48 mx-auto rounded-xl border border-border"
        />
      )}
      <Button variant="outline" className="rounded-full self-center" onClick={() => qr.refresh()}>
        <RefreshCw className="w-4 h-4 mr-1" /> Refresh code
      </Button>
    </SectionCard>
  );
}

function ChatsCard({ ctx }: { ctx: DesktopContext }) {
  const [selected, setSelected] = useState<string | null>(null);
  const chats = usePolled<{ chats: WhatsAppChat[] }>(
    () => desktopCall(ctx, { method: 'GET', path: '/whatsapp/chats' }, RELAY_TIMEOUT_MS),
    15000,
    selected === null,
  );

  if (selected) {
    return <ChatView ctx={ctx} chatName={selected} onBack={() => setSelected(null)} />;
  }

  const items = chats.data?.chats ?? [];
  return (
    <SectionCard title="WhatsApp" icon={<MessageCircle className="w-4 h-4 text-primary" />}>
      {chats.error && <p className="text-xs text-destructive">{chats.error}</p>}
      {chats.data === null && !chats.error && (
        <p className={`text-xs ${MUTED} text-center`}>Loading chats…{SLOW_HINT}</p>
      )}
      {chats.data && items.length === 0 && <p className={`text-xs ${MUTED} text-center`}>No chats found.</p>}
      <div className="flex flex-col gap-1.5 max-h-72 overflow-auto">
        {items.map((c) => (
          <button
            key={c.name}
            type="button"
            onClick={() => setSelected(c.name)}
            className="flex items-center gap-2 rounded-xl px-2 py-1.5 hover:bg-accent/40 text-sm text-left"
          >
            <span className="flex-1 min-w-0">
              <span className="font-medium truncate block">{c.name}</span>
              <span className={`block text-xs ${MUTED} truncate`}>{c.last_message}</span>
            </span>
            {c.unread_count > 0 && (
              <span className="text-[10px] font-medium rounded-full bg-primary text-primary-foreground px-1.5 py-0.5 shrink-0">
                {c.unread_count}
              </span>
            )}
          </button>
        ))}
      </div>
    </SectionCard>
  );
}

function ChatView({ ctx, chatName, onBack }: { ctx: DesktopContext; chatName: string; onBack: () => void }) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const messages = usePolled<{ messages: WhatsAppMessage[] }>(
    () =>
      desktopCall(
        ctx,
        {
          method: 'GET',
          path: `/whatsapp/chats/${encodeURIComponent(chatName)}/messages`,
          query: { limit: 50 },
        },
        RELAY_TIMEOUT_MS,
      ),
    15000,
    true,
  );

  const send = async () => {
    const value = text.trim();
    if (!value || sending) return;
    setSending(true);
    setSendError(null);
    try {
      await desktopCall(
        ctx,
        { method: 'POST', path: '/whatsapp/send', body: { chat_name: chatName, text: value } },
        RELAY_TIMEOUT_MS,
      );
      setText('');
      messages.refresh();
    } catch (e) {
      setSendError(e instanceof Error ? e.message : String(e));
    } finally {
      setSending(false);
    }
  };

  const items = messages.data?.messages ?? [];
  return (
    <div className="w-full flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <button type="button" onClick={onBack} className="p-2 rounded-full hover:bg-accent" title="Back to chats">
          <ArrowLeft className="w-4 h-4" />
        </button>
        <span className="font-medium flex-1 truncate">{chatName}</span>
      </div>
      {messages.error && <p className="text-xs text-destructive">{messages.error}</p>}
      <div className="flex flex-col gap-1.5 max-h-72 overflow-auto rounded-2xl border border-border bg-card/40 p-3">
        {!messages.error && messages.data && items.length === 0 && (
          <p className={`text-xs ${MUTED} text-center`}>No messages yet.</p>
        )}
        {!messages.error && !messages.data && (
          <p className={`text-xs ${MUTED} text-center`}>Loading messages…{SLOW_HINT}</p>
        )}
        {items.map((m, i) => (
          <div
            key={i}
            className={`max-w-[80%] rounded-xl px-3 py-1.5 text-sm break-words ${
              m.from_me ? 'self-end bg-primary text-primary-foreground' : 'self-start bg-muted'
            }`}
          >
            {m.text}
          </div>
        ))}
      </div>
      <div className="flex gap-2">
        <Input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void send()}
          placeholder={`Message ${chatName}`}
          disabled={sending}
          className="rounded-full flex-1"
        />
        <Button onClick={() => void send()} disabled={sending || !text.trim()} size="icon" className="rounded-full shrink-0">
          <Send className="w-4 h-4" />
        </Button>
      </div>
      {sending && <p className={`text-xs ${MUTED}`}>Sending…{SLOW_HINT}</p>}
      {sendError && <p className="text-xs text-destructive">{sendError}</p>}
    </div>
  );
}
