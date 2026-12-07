import { useState } from "react";
import { fetchWithAuth } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/components/ui/use-toast";
import { Loader2 } from "lucide-react";

interface UserSummary {
  id: string;
  email: string;
  name: string;
  createdAt: string;
}

interface UserDetail {
  user: { id: string; email: string; name: string; createdAt: string; emailVerified: boolean };
  profile: { creditsBalance: number; subscriptionTier: string; calendarConnected: boolean } | null;
  waitlist: { status: string; approvedBy: string | null; approvedAt: string | null } | null;
  subscription: { tier_id: string; plan_id: string; status: string; end_date: string } | null;
  authMethods: Array<{ provider: string; hasPassword: boolean }>;
  devices: Array<{ id: string; label: string | null; lastSeenAt: string | null; revoked: boolean }>;
}

export function AdminUsersView() {
  const [search, setSearch] = useState("");
  const [users, setUsers] = useState<UserSummary[]>([]);
  const [selected, setSelected] = useState<UserDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const { toast } = useToast();

  const runSearch = async () => {
    setLoading(true);
    try {
      const data = await fetchWithAuth(`/admin/users?search=${encodeURIComponent(search)}`);
      setUsers(data.users || []);
    } catch (error) {
      toast({ title: "Error loading users", description: String(error), variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  const openUser = async (id: string) => {
    setLoading(true);
    try {
      const data = await fetchWithAuth(`/admin/users/${id}`);
      setSelected(data);
    } catch (error) {
      toast({ title: "Error loading user", description: String(error), variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-5xl">
      <div className="flex gap-2 mb-4">
        <Input
          placeholder="Search by email or name"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && runSearch()}
        />
        <Button onClick={runSearch} disabled={loading}>
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : "Search"}
        </Button>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div className="border rounded-md divide-y max-h-[500px] overflow-y-auto">
          {users.length === 0 && <div className="p-4 text-sm text-muted-foreground">No users loaded. Search above.</div>}
          {users.map((u) => (
            <button
              key={u.id}
              onClick={() => openUser(u.id)}
              className="w-full text-left p-3 hover:bg-muted text-sm"
            >
              <div className="font-medium">{u.email}</div>
              <div className="text-muted-foreground text-xs">{u.name || "-"}</div>
            </button>
          ))}
        </div>

        <div className="border rounded-md p-4 text-sm space-y-3">
          {!selected && <div className="text-muted-foreground">Select a user to view details.</div>}
          {selected && (
            <>
              <div>
                <div className="font-semibold">{selected.user.email}</div>
                <div className="text-muted-foreground text-xs">{selected.user.id}</div>
                <Badge variant={selected.user.emailVerified ? "default" : "secondary"} className="mt-1">
                  {selected.user.emailVerified ? "verified" : "unverified"}
                </Badge>
              </div>
              {selected.profile && (
                <div>
                  <div className="font-medium text-xs text-muted-foreground mb-1">Profile</div>
                  Credits: {selected.profile.creditsBalance} · Tier: {selected.profile.subscriptionTier} · Calendar: {selected.profile.calendarConnected ? "connected" : "not connected"}
                </div>
              )}
              {selected.waitlist && (
                <div>
                  <div className="font-medium text-xs text-muted-foreground mb-1">Waitlist</div>
                  {selected.waitlist.status} {selected.waitlist.approvedBy && `(by ${selected.waitlist.approvedBy})`}
                </div>
              )}
              {selected.subscription && (
                <div>
                  <div className="font-medium text-xs text-muted-foreground mb-1">Subscription</div>
                  {selected.subscription.plan_id} · {selected.subscription.status} · ends {selected.subscription.end_date}
                </div>
              )}
              <div>
                <div className="font-medium text-xs text-muted-foreground mb-1">Auth methods</div>
                {selected.authMethods.map((a) => (
                  <Badge key={a.provider} variant="secondary" className="mr-1">
                    {a.provider}{a.hasPassword ? " (password)" : ""}
                  </Badge>
                ))}
              </div>
              <div>
                <div className="font-medium text-xs text-muted-foreground mb-1">Paired devices</div>
                {selected.devices.length === 0 && <span className="text-muted-foreground">None</span>}
                {selected.devices.map((d) => (
                  <div key={d.id} className="text-xs">
                    {d.label || d.id} — {d.revoked ? "revoked" : d.lastSeenAt || "never seen"}
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
