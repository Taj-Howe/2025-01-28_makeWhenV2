"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Box, Button, Flex, Text } from "@radix-ui/themes";
import { useScope } from "@/ui/ScopeContext";
import { runOp, runQuery } from "@/ui/serverApi";
import { ViewShell } from "@/ui/views/ViewShell";

type KanbanItem = Record<string, unknown> & {
  id: string;
  title: string;
  status: string;
};

const STATUS_COLUMNS = [
  "backlog",
  "ready",
  "in_progress",
  "blocked",
  "review",
  "done",
  "canceled",
];

export function KanbanView() {
  const { scopeType, scopeId } = useScope();
  const enabled = Boolean(scopeId);
  const queryClient = useQueryClient();
  const [dragId, setDragId] = useState<string | null>(null);

  const query = useQuery({
    queryKey: ["kanban_view", scopeType, scopeId],
    queryFn: () =>
      runQuery({
        name: "kanban_view",
        params: scopeType === "project" ? { scope: "project", project_id: scopeId } : { scope: "user", user_id: scopeId },
      }),
    enabled,
  });

  const updateStatus = useMutation({
    mutationFn: (payload: { item_id: string; status: string }) =>
      runOp({
        name: "item.status.set",
        payload: { project_id: scopeId, item_id: payload.item_id, status: payload.status },
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["kanban_view", scopeType, scopeId] });
      queryClient.invalidateQueries({ queryKey: ["list_view", scopeType, scopeId] });
    },
  });

  const createItem = useMutation({
    mutationFn: (payload: { status: string }) =>
      runOp({
        name: "item.create",
        payload: {
          project_id: scopeId,
          type: "task",
          title: "New task",
          parent_id: scopeId,
          estimate_minutes: 30,
          status: payload.status,
        },
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["kanban_view", scopeType, scopeId] });
      queryClient.invalidateQueries({ queryKey: ["list_view", scopeType, scopeId] });
    },
  });

  if (!enabled) {
    return (
      <ViewShell title="Kanban View">
        <Text color="gray">Select a scope to load data.</Text>
      </ViewShell>
    );
  }

  const columns = ((query.data as { data?: { columns?: Record<string, KanbanItem[]> } })?.data?.columns ??
    {}) as Record<string, KanbanItem[]>;

  return (
    <ViewShell title="Kanban View">
      <Flex gap="3" wrap="wrap">
        {STATUS_COLUMNS.map((status) => {
          const items = columns[status] ?? [];
          return (
            <Box
              key={status}
              style={{ minWidth: 220, flex: "1 1 220px", border: "1px solid #eee", padding: 8 }}
              onDragOver={(event) => event.preventDefault()}
              onDrop={() => {
                if (dragId && scopeType === "project") {
                  updateStatus.mutate({ item_id: dragId, status });
                }
                setDragId(null);
              }}
            >
              <Flex align="center" justify="between" mb="2">
                <Text weight="bold">{status}</Text>
                <Button
                  size="1"
                  variant="soft"
                  disabled={scopeType !== "project"}
                  onClick={() => createItem.mutate({ status })}
                >
                  + Add
                </Button>
              </Flex>
              <Flex direction="column" gap="2">
                {items.map((item) => (
                  <Box
                    key={item.id}
                    draggable
                    onDragStart={() => setDragId(item.id)}
                    onDragEnd={() => setDragId(null)}
                    style={{
                      border: "1px solid #e5e7eb",
                      borderRadius: 6,
                      padding: 8,
                      background: "#fff",
                    }}
                  >
                    <Text size="2">{item.title}</Text>
                  </Box>
                ))}
                {items.length === 0 && <Text size="1" color="gray">No items</Text>}
              </Flex>
            </Box>
          );
        })}
      </Flex>
    </ViewShell>
  );
}
