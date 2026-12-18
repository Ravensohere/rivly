import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SectionCard } from '@/components/desktop-settings/SectionCard';
import { api } from '@/lib/api';
import { HeartPulse, UserPlus, Bell, Check, HelpCircle } from 'lucide-react';

const MUTED = 'text-muted-foreground';

interface FamilyMember {
  id: string;
  name: string;
  relationship: string | null;
  status: 'invited' | 'accepted' | 'revoked';
}

interface Reminder {
  id: string;
  family_member_id: string | null;
  label: string;
  dosage_instructions: string;
  schedule_time: string;
  active: boolean;
}

interface OverviewRow {
  reminder_id: string;
  label: string;
  family_member_name: string | null;
  occurrence_id: string | null;
  scheduled_for: string | null;
  status: string | null;
}

/** Family-care (catalogue G01-G12): invite a family member, set up a medicine reminder, and
 * acknowledge doses as they come due — the first UI for worker/src/routes/family.ts, which until
 * now was backend-only (tested, never clicked through by a human). Works independent of desktop
 * pairing since the data lives in the Worker's own D1 database, not on the user's PC. */
export function FamilyPanel() {
  const [members, setMembers] = useState<FamilyMember[]>([]);
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [overview, setOverview] = useState<OverviewRow[]>([]);
  const [entitlements, setEntitlements] = useState<{ used: number; limit: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastInviteLink, setLastInviteLink] = useState<{ name: string; token: string; id: string } | null>(null);

  async function refresh() {
    setError(null);
    try {
      const [m, r, o, e] = await Promise.all([
        api.family.listMembers(),
        api.family.listReminders(),
        api.family.overview(),
        api.family.entitlements(),
      ]);
      setMembers(m.members ?? []);
      setReminders(r.reminders ?? []);
      setOverview(o.overview ?? []);
      setEntitlements(e);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  const [inviteName, setInviteName] = useState('');
  const [inviteRelationship, setInviteRelationship] = useState('');
  const [inviting, setInviting] = useState(false);

  async function sendInvite() {
    if (!inviteName.trim()) return;
    setInviting(true);
    setError(null);
    try {
      const { member, invite_token } = await api.family.invite({
        name: inviteName.trim(),
        relationship: inviteRelationship.trim() || undefined,
      });
      setLastInviteLink({ name: member.name, token: invite_token, id: member.id });
      setInviteName('');
      setInviteRelationship('');
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setInviting(false);
    }
  }

  async function revoke(id: string) {
    setError(null);
    try {
      await api.family.revokeMember(id);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  const [reminderLabel, setReminderLabel] = useState('');
  const [reminderDosage, setReminderDosage] = useState('');
  const [reminderTime, setReminderTime] = useState('');
  const [reminderFor, setReminderFor] = useState('');
  const [creatingReminder, setCreatingReminder] = useState(false);

  async function createReminder() {
    if (!reminderLabel.trim() || !reminderDosage.trim() || !reminderTime.trim()) return;
    setCreatingReminder(true);
    setError(null);
    try {
      await api.family.createReminder({
        label: reminderLabel.trim(),
        dosage_instructions: reminderDosage.trim(),
        schedule_time: reminderTime.trim(),
        family_member_id: reminderFor || undefined,
      });
      setReminderLabel('');
      setReminderDosage('');
      setReminderTime('');
      setReminderFor('');
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setCreatingReminder(false);
    }
  }

  async function markDueNow(reminderId: string) {
    setError(null);
    try {
      await api.family.markDueNow(reminderId);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function ack(row: OverviewRow) {
    if (!row.occurrence_id) return;
    setError(null);
    try {
      await api.family.ack(row.reminder_id, row.occurrence_id);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  // G07-G09: text-only assistant help, kept here since it's scoped to this account's family
  // context (a member's preferred language for recipes), not a general chat surface.
  type AssistMode = 'recipe' | 'app-guidance' | 'health-explain';
  const [assistMode, setAssistMode] = useState<AssistMode>('recipe');
  const [assistQuery, setAssistQuery] = useState('');
  const [assistFor, setAssistFor] = useState('');
  const [assistBusy, setAssistBusy] = useState(false);
  const [assistResult, setAssistResult] = useState<{ response: string; disclaimer?: string } | null>(null);

  async function runAssist() {
    if (!assistQuery.trim()) return;
    setAssistBusy(true);
    setError(null);
    setAssistResult(null);
    try {
      const result =
        assistMode === 'recipe'
          ? await api.family.assistRecipe(assistQuery.trim(), assistFor || undefined)
          : assistMode === 'app-guidance'
            ? await api.family.assistAppGuidance(assistQuery.trim())
            : await api.family.assistHealthExplain(assistQuery.trim());
      setAssistResult(result);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setAssistBusy(false);
    }
  }

  if (loading) return <p className={`text-sm ${MUTED} text-center`}>Loading family care…</p>;

  const pending = overview.filter((row) => row.status === 'pending');
  const acceptedMembers = members.filter((m) => m.status === 'accepted');

  return (
    <div className="w-full flex flex-col gap-4">
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      {pending.length > 0 && (
        <SectionCard title="Due now" icon={<Bell className="w-4 h-4 text-primary" />}>
          {pending.map((row) => (
            <div key={row.occurrence_id} className="flex items-center justify-between gap-2 text-sm">
              <span>
                {row.label}
                {row.family_member_name ? ` — ${row.family_member_name}` : ''}
              </span>
              <Button size="sm" variant="outline" className="rounded-full h-7 px-3" onClick={() => ack(row)}>
                <Check className="w-3.5 h-3.5 mr-1" /> Done
              </Button>
            </div>
          ))}
        </SectionCard>
      )}

      <SectionCard title="Family members" icon={<UserPlus className="w-4 h-4 text-primary" />}>
        {entitlements && (
          <p className={`text-xs ${MUTED}`}>
            {entitlements.used} of {entitlements.limit} invited on your plan
          </p>
        )}
        {members.length === 0 && <p className={`text-sm ${MUTED}`}>No one invited yet.</p>}
        {members.map((m) => (
          <div key={m.id} className="flex items-center justify-between gap-2 text-sm">
            <span>
              {m.name}
              {m.relationship ? ` (${m.relationship})` : ''} —{' '}
              <span className={m.status === 'accepted' ? 'text-green-600' : MUTED}>{m.status}</span>
            </span>
            {m.status !== 'revoked' && (
              <button type="button" className="text-xs underline text-destructive" onClick={() => revoke(m.id)}>
                Revoke
              </button>
            )}
          </div>
        ))}
        {lastInviteLink && (
          <p className="text-xs text-primary break-all">
            Invite token for {lastInviteLink.name} (share this once, it's shown only now): {lastInviteLink.token}
          </p>
        )}
        <div className="flex gap-2">
          <Input
            placeholder="Name"
            aria-label="Family member's name"
            value={inviteName}
            onChange={(e) => setInviteName(e.target.value)}
            className="rounded-full"
          />
          <Input
            placeholder="Relationship (optional)"
            aria-label="Relationship (optional)"
            value={inviteRelationship}
            onChange={(e) => setInviteRelationship(e.target.value)}
            className="rounded-full"
          />
          <Button className="rounded-full shrink-0" disabled={inviting || !inviteName.trim()} onClick={sendInvite}>
            Invite
          </Button>
        </div>
      </SectionCard>

      <SectionCard title="Medicine reminders" icon={<HeartPulse className="w-4 h-4 text-primary" />}>
        {reminders.length === 0 && <p className={`text-sm ${MUTED}`}>No reminders set up yet.</p>}
        {reminders.map((r) => (
          <div key={r.id} className="flex items-center justify-between gap-2 text-sm">
            <span>
              {r.label} — {r.dosage_instructions} at {r.schedule_time}
            </span>
            <Button size="sm" variant="outline" className="rounded-full h-7 px-3" onClick={() => markDueNow(r.id)}>
              Mark due now
            </Button>
          </div>
        ))}
        <div className="flex flex-wrap gap-2">
          <Input
            placeholder="Label (e.g. Blood pressure pill)"
            aria-label="Reminder label"
            value={reminderLabel}
            onChange={(e) => setReminderLabel(e.target.value)}
            className="rounded-full"
          />
          <Input
            placeholder="Dosage (e.g. 1 tablet after breakfast)"
            aria-label="Dosage instructions"
            value={reminderDosage}
            onChange={(e) => setReminderDosage(e.target.value)}
            className="rounded-full"
          />
          <Input
            placeholder="Time (e.g. 08:00)"
            aria-label="Schedule time"
            value={reminderTime}
            onChange={(e) => setReminderTime(e.target.value)}
            className="rounded-full w-28"
          />
          {acceptedMembers.length > 0 && (
            <select
              aria-label="Reminder is for"
              value={reminderFor}
              onChange={(e) => setReminderFor(e.target.value)}
              className="rounded-full border border-border bg-background px-3 text-sm"
            >
              <option value="">For myself</option>
              {acceptedMembers.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          )}
          <Button
            className="rounded-full shrink-0"
            disabled={creatingReminder || !reminderLabel.trim() || !reminderDosage.trim() || !reminderTime.trim()}
            onClick={createReminder}
          >
            Add
          </Button>
        </div>
      </SectionCard>

      <SectionCard title="Ask for help" icon={<HelpCircle className="w-4 h-4 text-primary" />}>
        <div className="flex gap-2 text-xs">
          {(
            [
              ['recipe', 'Recipe'],
              ['app-guidance', 'App guidance'],
              ['health-explain', 'Explain a health report'],
            ] as [AssistMode, string][]
          ).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              onClick={() => {
                setAssistMode(mode);
                setAssistResult(null);
              }}
              className={`px-3 py-1 rounded-full ${
                assistMode === mode ? 'bg-primary text-primary-foreground' : `border border-border ${MUTED}`
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        {assistMode === 'recipe' && acceptedMembers.length > 0 && (
          <select
            aria-label="Recipe is for"
            value={assistFor}
            onChange={(e) => setAssistFor(e.target.value)}
            className="rounded-full border border-border bg-background px-3 text-sm self-start"
          >
            <option value="">For myself</option>
            {acceptedMembers.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        )}
        <textarea
          aria-label={
            assistMode === 'recipe' ? 'What do you want to cook' : assistMode === 'app-guidance' ? 'What do you need help with' : 'Paste the health-report text'
          }
          placeholder={
            assistMode === 'recipe'
              ? 'e.g. a simple dal for dinner'
              : assistMode === 'app-guidance'
                ? 'e.g. how do I video call on WhatsApp'
                : 'Paste the report text here'
          }
          value={assistQuery}
          onChange={(e) => setAssistQuery(e.target.value)}
          rows={3}
          className="rounded-xl border border-border bg-background px-3 py-2 text-sm w-full"
        />
        <Button className="rounded-full self-start" disabled={assistBusy || !assistQuery.trim()} onClick={runAssist}>
          {assistBusy ? 'Asking…' : 'Ask'}
        </Button>
        {assistResult && (
          <div className="text-sm whitespace-pre-wrap border-l-2 border-border pl-2">
            {assistResult.response}
            {assistResult.disclaimer && <p className={`text-xs ${MUTED} mt-1`}>{assistResult.disclaimer}</p>}
          </div>
        )}
      </SectionCard>
    </div>
  );
}
