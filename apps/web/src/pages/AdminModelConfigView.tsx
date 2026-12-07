import { useEffect, useState } from "react";
import { fetchWithAuth } from "@/lib/api";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/components/ui/use-toast";
import { Loader2 } from "lucide-react";

interface TaskConfig {
  task: string;
  defaultModel: string;
  activeModel: string;
  isOverridden: boolean;
  updatedBy: string | null;
  updatedAt: string | null;
}

export function AdminModelConfigView() {
  const [availableModels, setAvailableModels] = useState<string[]>([]);
  const [tasks, setTasks] = useState<TaskConfig[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<string | null>(null);
  const { toast } = useToast();

  const load = async () => {
    setLoading(true);
    try {
      const data = await fetchWithAuth("/admin/model-config");
      setAvailableModels(data.availableModels || []);
      setTasks(data.tasks || []);
    } catch (error) {
      toast({ title: "Error loading model config", description: String(error), variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const setModel = async (task: string, model: string | null) => {
    setSaving(task);
    try {
      const data = await fetchWithAuth(`/admin/model-config/${task}`, {
        method: "PUT",
        body: JSON.stringify({ model }),
      });
      setTasks((prev) =>
        prev.map((t) =>
          t.task === task ? { ...t, activeModel: data.activeModel, isOverridden: data.isOverridden, updatedBy: data.updatedBy ?? null } : t
        )
      );
    } catch (error) {
      toast({ title: "Error updating model", description: String(error), variant: "destructive" });
    } finally {
      setSaving(null);
    }
  };

  if (loading) {
    return <Loader2 className="h-6 w-6 animate-spin" />;
  }

  return (
    <div className="max-w-3xl space-y-3">
      {tasks.map((t) => (
        <div key={t.task} className="border rounded-md p-3 flex items-center justify-between">
          <div>
            <div className="font-medium text-sm">{t.task}</div>
            <div className="text-xs text-muted-foreground">
              default: {t.defaultModel}
              {t.isOverridden && <Badge variant="secondary" className="ml-2">overridden</Badge>}
            </div>
          </div>
          <div className="flex items-center gap-2">
            {saving === t.task && <Loader2 className="h-4 w-4 animate-spin" />}
            <Select
              value={t.activeModel}
              onValueChange={(model) => setModel(t.task, model === t.defaultModel ? null : model)}
              disabled={saving === t.task}
            >
              <SelectTrigger className="w-[220px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {availableModels.map((m) => (
                  <SelectItem key={m} value={m}>
                    {m}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      ))}
    </div>
  );
}
