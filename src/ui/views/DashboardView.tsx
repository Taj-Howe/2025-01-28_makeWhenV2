"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Badge, Box, Button, Flex, Heading, Text } from "@radix-ui/themes";
import { useScope } from "@/ui/ScopeContext";
import { runQuery } from "@/ui/serverApi";
import { ViewShell } from "@/ui/views/ViewShell";

type ItemRow = Record<string, unknown> & {
  id: string;
  title: string;
  status: string;
  priority: number;
  due_at: number | null;
  slack_minutes: number | null;
  schedule_start_at: number | null;
  schedule_end_at: number | null;
  blocked: boolean;
};

type ExecutionWindow = {
  scheduled_now: ItemRow[];
  scheduled_next: ItemRow[];
  available_now: ItemRow[];
  back_pocket: ItemRow[];
};

type BlockedView = {
  blocked_by_dependencies: ItemRow[];
  blocked_by_blockers: ItemRow[];
  scheduled_but_blocked: ItemRow[];
};

type DueOverdue = {
  overdue: ItemRow[];
  due_soon: ItemRow[];
  project_deadlines: ItemRow[];
};

function formatDate(value: number | null) {
  if (!value) return "—";
  return new Date(value).toLocaleDateString();
}

function sortScheduled(a: ItemRow, b: ItemRow) {
  if (a.schedule_start_at == null && b.schedule_start_at != null) return 1;
  if (a.schedule_start_at != null && b.schedule_start_at == null) return -1;
  if (a.schedule_start_at != null && b.schedule_start_at != null) {
    return a.schedule_start_at - b.schedule_start_at;
  }
  return a.title.localeCompare(b.title);
}

function sortAvailable(a: ItemRow, b: ItemRow) {
  if (a.due_at == null && b.due_at != null) return 1;
  if (a.due_at != null && b.due_at == null) return -1;
  if (a.due_at != null && b.due_at != null && a.due_at !== b.due_at) {
    return a.due_at - b.due_at;
  }
  if (a.priority !== b.priority) return b.priority - a.priority;
  if (a.slack_minutes != null && b.slack_minutes != null && a.slack_minutes !== b.slack_minutes) {
    return a.slack_minutes - b.slack_minutes;
  }
  return a.title.localeCompare(b.title);
}

function Section({
  title,
  items,
  renderBadge,
}: {
  title: string;
  items: ItemRow[];
  renderBadge?: (item: ItemRow) => React.ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const maxItems = 15;
  const visible = expanded ? items : items.slice(0, maxItems);
  return (
    <Box mb="4">
      <Flex align="center" justify="between" mb="2">
        <Heading size="3">{title}</Heading>
        {items.length > maxItems && (
          <Button size="1" variant="soft" onClick={() => setExpanded((v) => !v)}>
            {expanded ? "Show less" : "Show more"}
          </Button>
        )}
      </Flex>
      {visible.length === 0 ? (
        <Text color="gray">No items.</Text>
      ) : (
        <Flex direction="column" gap="2">
          {visible.map((item) => (
            <Flex key={item.id} align="center" justify="between">
              <Text>{item.title}</Text>
              <Flex gap="2" align="center">
                {renderBadge?.(item)}
                {item.due_at != null && <Badge color="red">Due {formatDate(item.due_at)}</Badge>}
              </Flex>
            </Flex>
          ))}
        </Flex>
      )}
    </Box>
  );
}

export function DashboardView() {
  const { scopeType, scopeId } = useScope();
  const enabled = Boolean(scopeId);

  const executionQuery = useQuery({
    queryKey: ["execution_window", scopeType, scopeId],
    queryFn: () =>
      runQuery({
        name: "execution_window",
        params: scopeType === "project" ? { scope: "project", project_id: scopeId } : { scope: "user", user_id: scopeId },
      }),
    enabled,
  });

  const blockedQuery = useQuery({
    queryKey: ["blocked_view", scopeType, scopeId],
    queryFn: () =>
      runQuery({
        name: "blocked_view",
        params: scopeType === "project" ? { scope: "project", project_id: scopeId } : { scope: "user", user_id: scopeId },
      }),
    enabled,
  });

  const dueQuery = useQuery({
    queryKey: ["due_overdue", scopeType, scopeId],
    queryFn: () =>
      runQuery({
        name: "due_overdue",
        params: scopeType === "project" ? { scope: "project", project_id: scopeId } : { scope: "user", user_id: scopeId },
      }),
    enabled,
  });

  const heatmapQuery = useQuery({
    queryKey: ["contributors_range", scopeType, scopeId],
    queryFn: () => {
      const end = Date.now();
      const start = end - 90 * 24 * 60 * 60000;
      return runQuery({
        name: "contributors_range",
        params:
          scopeType === "project"
            ? { scope: "project", project_id: scopeId, start_at: start, end_at: end }
            : { scope: "user", user_id: scopeId, start_at: start, end_at: end },
      });
    },
    enabled,
  });

  if (!enabled) {
    return (
      <ViewShell title="Dashboard View">
        <Text color="gray">Select a scope to load data.</Text>
      </ViewShell>
    );
  }

  const execution = (executionQuery.data as { data?: ExecutionWindow })?.data;
  const blocked = (blockedQuery.data as { data?: BlockedView })?.data;
  const due = (dueQuery.data as { data?: DueOverdue })?.data;
  const counts = (heatmapQuery.data as { data?: { counts?: Record<string, number> } })?.data?.counts ?? {};

  const scheduledNow = useMemo(() => (execution?.scheduled_now ?? []).slice().sort(sortScheduled), [execution]);
  const scheduledNext = useMemo(() => (execution?.scheduled_next ?? []).slice().sort(sortScheduled), [execution]);
  const availableNow = useMemo(() => (execution?.available_now ?? []).slice().sort(sortAvailable), [execution]);
  const backPocket = useMemo(() => (execution?.back_pocket ?? []).slice().sort(sortAvailable), [execution]);

  const heatmapDays = useMemo(() => {
    const days: string[] = [];
    const end = new Date();
    const start = new Date(end.getTime() - 90 * 24 * 60 * 60000);
    const cursor = new Date(start);
    cursor.setHours(0, 0, 0, 0);
    while (cursor <= end) {
      days.push(cursor.toISOString().slice(0, 10));
      cursor.setDate(cursor.getDate() + 1);
    }
    return days;
  }, []);

  return (
    <ViewShell title="Dashboard View">
      <Section
        title="Scheduled (Now)"
        items={scheduledNow}
        renderBadge={(item) =>
          item.schedule_start_at != null ? (
            <Badge color="blue">
              {new Date(item.schedule_start_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
            </Badge>
          ) : null
        }
      />
      <Section
        title="Scheduled (Next)"
        items={scheduledNext}
        renderBadge={(item) =>
          item.schedule_start_at != null ? (
            <Badge color="blue">
              {new Date(item.schedule_start_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
            </Badge>
          ) : null
        }
      />
      <Section title="Available Now" items={availableNow} />
      <Section title="Back Pocket" items={backPocket} />

      <Section title="Blocked by Dependencies" items={blocked?.blocked_by_dependencies ?? []} />
      <Section title="Blocked by Blockers" items={blocked?.blocked_by_blockers ?? []} />
      <Section
        title="Scheduled but Blocked"
        items={blocked?.scheduled_but_blocked ?? []}
        renderBadge={() => <Badge color="red">Blocked</Badge>}
      />

      <Section title="Overdue" items={due?.overdue ?? []} />
      <Section title="Due Soon" items={due?.due_soon ?? []} />
      <Section title="Project Deadlines" items={due?.project_deadlines ?? []} />

      <Box>
        <Heading size="3" mb="2">
          Contributions Heatmap
        </Heading>
        <Box style={{ display: "grid", gridTemplateColumns: "repeat(13, 1fr)", gap: 4 }}>
          {heatmapDays.map((day) => {
            const count = counts[day] ?? 0;
            const color =
              count === 0 ? "#f3f4f6" : count < 3 ? "#bfdbfe" : count < 6 ? "#60a5fa" : "#1d4ed8";
            return (
              <Box
                key={day}
                title={`${day}: ${count}`}
                style={{
                  width: 14,
                  height: 14,
                  background: color,
                  borderRadius: 3,
                }}
              />
            );
          })}
        </Box>
      </Box>
    </ViewShell>
  );
}
