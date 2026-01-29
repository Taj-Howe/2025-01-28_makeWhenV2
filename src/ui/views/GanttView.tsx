"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Box, Button, Flex, Text } from "@radix-ui/themes";
import { useScope } from "@/ui/ScopeContext";
import { runQuery } from "@/ui/serverApi";
import { ViewShell } from "@/ui/views/ViewShell";

type GanttItem = Record<string, unknown> & {
  id: string;
  title: string;
  type: string;
  due_at: number | null;
  schedule_start_at: number | null;
  schedule_end_at: number | null;
};

function formatDate(value: number) {
  return new Date(value).toLocaleDateString();
}

export function GanttView() {
  const { scopeType, scopeId } = useScope();
  const enabled = Boolean(scopeId);
  const [zoom, setZoom] = useState<"week" | "month" | "quarter">("month");

  const query = useQuery({
    queryKey: ["gantt_view", scopeType, scopeId],
    queryFn: () =>
      runQuery({
        name: "gantt_view",
        params: scopeType === "project" ? { scope: "project", project_id: scopeId } : { scope: "user", user_id: scopeId },
      }),
    enabled,
  });

  const items = ((query.data as { data?: { items?: GanttItem[] } })?.data?.items ?? []).slice();
  items.sort((a, b) => {
    if (a.schedule_start_at == null && b.schedule_start_at != null) return 1;
    if (a.schedule_start_at != null && b.schedule_start_at == null) return -1;
    if (a.schedule_start_at != null && b.schedule_start_at != null) {
      return a.schedule_start_at - b.schedule_start_at;
    }
    if (a.due_at != null && b.due_at != null && a.due_at !== b.due_at) {
      return a.due_at - b.due_at;
    }
    return a.title.localeCompare(b.title);
  });

  const range = useMemo(() => {
    const now = Date.now();
    const scheduled = items.filter((item) => item.schedule_start_at != null && item.schedule_end_at != null);
    const min = scheduled.length
      ? Math.min(...scheduled.map((item) => Number(item.schedule_start_at)))
      : now;
    const max = scheduled.length
      ? Math.max(...scheduled.map((item) => Number(item.schedule_end_at)))
      : now + 7 * 24 * 60 * 60000;
    const padding = 2 * 24 * 60 * 60000;
    return { start: min - padding, end: max + padding };
  }, [items]);

  const dayWidth = zoom === "week" ? 60 : zoom === "month" ? 24 : 12;
  const totalDays = Math.max(1, Math.round((range.end - range.start) / (24 * 60 * 60000)));

  const renderBar = (item: GanttItem) => {
    if (item.schedule_start_at == null || item.schedule_end_at == null) {
      return <Text size="1" color="gray">Unscheduled</Text>;
    }
    const startOffsetDays = (item.schedule_start_at - range.start) / (24 * 60 * 60000);
    const durationDays = Math.max(1, (item.schedule_end_at - item.schedule_start_at) / (24 * 60 * 60000));
    return (
      <Box
        style={{
          position: "relative",
          height: 18,
          marginTop: 4,
          background: "#dbeafe",
          borderRadius: 6,
          left: startOffsetDays * dayWidth,
          width: durationDays * dayWidth,
        }}
      />
    );
  };

  if (!enabled) {
    return (
      <ViewShell title="Gantt View">
        <Text color="gray">Select a scope to load data.</Text>
      </ViewShell>
    );
  }

  return (
    <ViewShell title="Gantt View">
      <Flex gap="2" mb="3">
        <Button size="1" variant={zoom === "week" ? "solid" : "soft"} onClick={() => setZoom("week")}>
          Week
        </Button>
        <Button size="1" variant={zoom === "month" ? "solid" : "soft"} onClick={() => setZoom("month")}>
          Month
        </Button>
        <Button size="1" variant={zoom === "quarter" ? "solid" : "soft"} onClick={() => setZoom("quarter")}>
          Quarter
        </Button>
      </Flex>

      <Box style={{ overflowX: "auto", border: "1px solid #eee", padding: 8 }}>
        <Box style={{ display: "grid", gridTemplateColumns: `240px ${totalDays * dayWidth}px`, gap: 12 }}>
          <Box>
            <Text size="2" weight="bold">Item</Text>
          </Box>
          <Box>
            <Text size="2" weight="bold">
              {formatDate(range.start)} → {formatDate(range.end)}
            </Text>
          </Box>

          {items.map((item) => (
            <Box key={item.id} style={{ display: "contents" }}>
              <Box>
                <Text size="2">{item.title}</Text>
                <Text size="1" color="gray">
                  {item.type}
                </Text>
              </Box>
              <Box style={{ position: "relative", height: 28 }}>
                {renderBar(item)}
              </Box>
            </Box>
          ))}
        </Box>
      </Box>

      <Text size="1" color="gray" mt="2">
        Dependency mode and rollup bars are not yet visualized.
      </Text>
    </ViewShell>
  );
}
