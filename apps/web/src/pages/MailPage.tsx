import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Archive, Check, Loader2, Mail, Reply, Link2 } from 'lucide-react';
import { PageTransition } from '@/components/ui/PageTransition';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import { useInboxRadar } from '@/hooks/useInboxRadar';
import { connectGoogleOffline } from '@/lib/googleConnect';
import { api } from '@/lib/api';

interface MailListItem {
  id: string;
  subject: string;
  snippet: string;
  sender: string;
  date: string;
}

interface MailMessage {
  id: string;
  threadId: string;
  messageId: string;
  subject: string;
  from: string;
  to: string;
  date: string;
  body: string;
  bodyType: string;
}

export default function MailPage() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { status } = useInboxRadar();

  const [messages, setMessages] = useState<MailListItem[]>([]);
  const [nextPageToken, setNextPageToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  const [selected, setSelected] = useState<MailMessage | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const [replyText, setReplyText] = useState('');
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const connected = !!status?.connected;
  const gmailConnected = !!status?.gmailConnected;
  const needsReconnect = !!status?.needsReconnect;
  const canLoad = connected && gmailConnected && !needsReconnect;
  const gmailNeverRequested = connected && !gmailConnected && !needsReconnect;

  const loadMessages = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.mail.list();
      setMessages(data.messages || []);
      setNextPageToken(data.nextPageToken ?? null);
    } catch (err: any) {
      toast({ title: 'Mail', description: err?.message || 'Could not load messages.', variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    // Deliberately keyed only on canLoad — loadMessages closes over `toast`,
    // whose identity is not guaranteed stable across renders, and this must
    // run once per connection state change, not once per render.
    if (canLoad) loadMessages();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canLoad]);

  const handleLoadMore = async () => {
    if (!nextPageToken) return;
    setLoadingMore(true);
    try {
      const data = await api.mail.list(nextPageToken);
      setMessages((prev) => [...prev, ...(data.messages || [])]);
      setNextPageToken(data.nextPageToken ?? null);
    } catch (err: any) {
      toast({ title: 'Mail', description: err?.message || 'Could not load more messages.', variant: 'destructive' });
    } finally {
      setLoadingMore(false);
    }
  };

  const handleOpen = async (id: string) => {
    setOpening(id);
    try {
      const full = await api.mail.get(id);
      setSelected(full);
      setReplyText('');
    } catch (err: any) {
      toast({ title: 'Mail', description: err?.message || 'Could not open message.', variant: 'destructive' });
    } finally {
      setOpening(null);
    }
  };

  const handleReply = async () => {
    if (!selected || !replyText.trim()) return;
    setBusyAction('reply');
    try {
      await api.mail.reply(selected.id, replyText);
      toast({ title: 'Mail', description: 'Reply sent.' });
      setReplyText('');
    } catch (err: any) {
      toast({ title: 'Mail', description: err?.message || 'Could not send reply.', variant: 'destructive' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleArchive = async (id: string) => {
    setBusyAction('archive');
    try {
      await api.mail.archive(id);
      setMessages((prev) => prev.filter((m) => m.id !== id));
      if (selected?.id === id) setSelected(null);
      toast({ title: 'Mail', description: 'Message archived.' });
    } catch (err: any) {
      toast({ title: 'Mail', description: err?.message || 'Could not archive.', variant: 'destructive' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleMarkRead = async (id: string) => {
    setBusyAction('markRead');
    try {
      await api.mail.markRead(id);
      toast({ title: 'Mail', description: 'Marked as read.' });
    } catch (err: any) {
      toast({ title: 'Mail', description: err?.message || 'Could not mark as read.', variant: 'destructive' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleReconnect = async () => {
    try {
      await connectGoogleOffline(true);
    } catch (err: any) {
      toast({ title: 'Connect failed', description: err?.message || 'Try again.', variant: 'destructive' });
    }
  };

  return (
    <PageTransition className="flex flex-col flex-1" style={{ minHeight: '100dvh', paddingBottom: 'var(--nav-height)' }}>
      <header className="sticky top-0 z-40 flex items-center gap-2.5 px-4 py-3 border-b border-border/40 bg-background/95">
        <Button variant="ghost" size="icon" onClick={() => navigate(-1)}>
          <ArrowLeft className="w-5 h-5" />
        </Button>
        <Mail className="w-5 h-5 text-primary" />
        <h1 className="text-lg font-semibold text-foreground">Mail</h1>
      </header>

      <div className="flex-1 overflow-y-auto px-4 py-4">
        {!connected && (
          <div className="rounded-xl border border-border/60 bg-muted/30 p-4 text-center">
            <p className="text-sm text-muted-foreground mb-3">Connect your Google account to read your mail.</p>
            <Button size="sm" onClick={handleReconnect} className="gap-2">
              <Link2 className="w-4 h-4" /> Connect Google
            </Button>
          </div>
        )}

        {connected && needsReconnect && (
          <div className="rounded-xl border border-warning/40 bg-warning/10 p-4 text-center">
            <p className="text-sm text-warning mb-3">
              Your Gmail access needs to be renewed for full inbox access.
            </p>
            <Button size="sm" variant="outline" onClick={handleReconnect} className="gap-2">
              <Link2 className="w-4 h-4" /> Reconnect for full Gmail access
            </Button>
          </div>
        )}

        {gmailNeverRequested && (
          <div className="rounded-xl border border-border/60 bg-muted/30 p-4 text-center">
            <p className="text-sm text-muted-foreground mb-3">Connect Gmail to read your mail here.</p>
            <Button size="sm" onClick={handleReconnect} className="gap-2">
              <Link2 className="w-4 h-4" /> Connect Gmail
            </Button>
          </div>
        )}

        {canLoad && (
          <>
            {loading && (
              <div className="flex justify-center py-10">
                <Loader2 className="w-5 h-5 animate-spin text-primary" />
              </div>
            )}

            {!loading && messages.length === 0 && (
              <p className="text-sm text-muted-foreground text-center py-10">No messages.</p>
            )}

            <ul className="space-y-2">
              {messages.map((m) => (
                <li
                  key={m.id}
                  className="rounded-xl border border-border/50 bg-card p-3 cursor-pointer hover:border-primary/40"
                  onClick={() => handleOpen(m.id)}
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-medium text-foreground truncate">{m.subject}</p>
                    {opening === m.id && <Loader2 className="w-4 h-4 animate-spin text-primary shrink-0" />}
                  </div>
                  <p className="text-xs text-muted-foreground truncate">{m.sender}</p>
                  <p className="text-xs text-muted-foreground truncate">{m.snippet}</p>

                  <div className="flex gap-2 mt-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={(e) => { e.stopPropagation(); handleArchive(m.id); }}
                      disabled={busyAction === 'archive'}
                      className="gap-1"
                    >
                      <Archive className="w-3.5 h-3.5" /> Archive
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={(e) => { e.stopPropagation(); handleMarkRead(m.id); }}
                      disabled={busyAction === 'markRead'}
                      className="gap-1"
                    >
                      <Check className="w-3.5 h-3.5" /> Mark read
                    </Button>
                  </div>
                </li>
              ))}
            </ul>

            {nextPageToken && (
              <div className="flex justify-center mt-4">
                <Button size="sm" variant="outline" onClick={handleLoadMore} disabled={loadingMore}>
                  {loadingMore ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Load more'}
                </Button>
              </div>
            )}
          </>
        )}

        {selected && (
          <div className="fixed inset-0 z-50 bg-background/95 flex flex-col p-4">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-base font-semibold truncate flex-1 mr-2">{selected.subject}</h2>
              <Button variant="ghost" size="icon" onClick={() => setSelected(null)}>
                <ArrowLeft className="w-5 h-5" />
              </Button>
            </div>
            <p className="text-xs text-muted-foreground mb-3">From {selected.from}</p>
            <div className="flex-1 overflow-y-auto text-sm text-foreground whitespace-pre-wrap mb-4">
              {selected.body}
            </div>

            <Textarea
              placeholder="Write a reply..."
              value={replyText}
              onChange={(e) => setReplyText(e.target.value)}
              className="mb-2"
            />
            <div className="flex gap-2">
              <Button onClick={handleReply} disabled={busyAction === 'reply' || !replyText.trim()} className="gap-2">
                {busyAction === 'reply' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Reply className="w-4 h-4" />}
                Reply
              </Button>
              <Button variant="outline" onClick={() => handleArchive(selected.id)} disabled={busyAction === 'archive'} className="gap-2">
                <Archive className="w-4 h-4" /> Archive
              </Button>
              <Button variant="outline" onClick={() => handleMarkRead(selected.id)} disabled={busyAction === 'markRead'} className="gap-2">
                <Check className="w-4 h-4" /> Mark read
              </Button>
            </div>
          </div>
        )}
      </div>
    </PageTransition>
  );
}
