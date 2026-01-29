"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Badge,
  Box,
  Button,
  Flex,
  Tabs,
  Text,
} from "@radix-ui/themes";
import * as ContextMenu from "@radix-ui/react-context-menu";
import { useScope } from "@/ui/ScopeContext";
import { runOp, runQuery } from "@/ui/serverApi";
import { ViewShell } from "@/ui/views/ViewShell";
import { useDrawer } from "@/ui/DrawerContext";

type CalendarItem = {
  id: string;
  title: string;
  due_at: number | null;
  estimate_minutes: number;
  schedule_start_at: number | null;
  schedule_end_at: number | null;
  assignee_user_id: string | null;
};

type CalendarData = {
  items: CalendarItem[];
  blocks: CalendarItem[];
};

const START_HOUR = 6;
const END_HOUR = 20;
const MINUTES_PER_DAY = (END_HOUR - START_HOUR) * 60;
const SNAP_MINUTES = 15;
const PX_PER_MINUTE = 1.2;

function getGridRect(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return null;
  const grid = target.closest(".mw-calendar-grid");
  if (!grid) return null;
  return grid.getBoundingClientRect();
}

function startOfDay(date: Date) {
  const next = new Date(date);
  next.setHours(0, 0, 0, 0);
  return next;
}

function addDays(date: Date, days: number) {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

function getWeekStart(date: Date) {
  const day = date.getDay();
  const diff = (day + 6) % 7;
  const start = startOfDay(date);
  start.setDate(start.getDate() - diff);
  return start;
}

function snapMinutes(minutes: number) {
  return Math.max(0, Math.round(minutes / SNAP_MINUTES) * SNAP_MINUTES);
}

function minutesToY(minutes: number) {
  return minutes * PX_PER_MINUTE;
}

function yToMinutes(y: number) {
  return snapMinutes(y / PX_PER_MINUTE);
}

function clampMinutes(minutes: number) {
  return Math.min(MINUTES_PER_DAY, Math.max(0, minutes));
}

export function CalendarView() {
  const { scopeType, scopeId } = useScope();
  const { openDrawer } = useDrawer();
  const queryClient = useQueryClient();
  const enabled = Boolean(scopeId);
  const [mode, setMode] = useState<"week" | "month">("week");
  const [dragSelection, setDragSelection] = useState<{
    dayIndex: number;
    startMinutes: number;
    endMinutes: number;
  } | null>(null);
  const [dragMove, setDragMove] = useState<{
    itemId: string;
    startMinutes: number;
    offsetMinutes: number;
    dayIndex: number;
  } | null>(null);
  const [dragResize, setDragResize] = useState<{
    itemId: string;
    startMinutes: number;
    durationMinutes: number;
    dayIndex: number;
  } | null>(null);

  const calendarQuery = useQuery({
    queryKey: ["calendar_view", scopeType, scopeId],
    queryFn: () =>
      runQuery({
        name: "calendar_view",
        params: scopeType === "project" ? { scope: "project", project_id: scopeId } : { scope: "user", user_id: scopeId },
      }),
    enabled,
  });

  const data = (calendarQuery.data as { data?: CalendarData })?.data;
  const items = data?.items ?? [];
  const blocks = data?.blocks ?? [];

  const createItem = useMutation({
    mutationFn: (payload: {
      title: string;
      start_at: number;
      duration_minutes: number;
      assignee_user_id: string | null;
    }) =>
      runOp({
        name: "item.create",
        payload: {
          project_id: scopeType === "project" ? scopeId : null,
          type: "task",
          title: payload.title,
          parent_id: scopeType === "project" ? scopeId : null,
          estimate_minutes: Math.max(15, payload.duration_minutes),
          estimate_mode: "manual",
          status: "ready",
          priority: 0,
          assignee_user_id: payload.assignee_user_id,
        },
      }),
    onSuccess: async (result, variables) => {
      if (!result.ok) return;
      const itemId = (result.result as { item_id: string }).item_id;
      await runOp({
        name: "scheduled_block.upsert",
        payload: {
          project_id: scopeType === "project" ? scopeId : null,
          item_id: itemId,
          start_at: variables.start_at,
          duration_minutes: Math.max(15, variables.duration_minutes),
        },
      });
      queryClient.invalidateQueries({ queryKey: ["calendar_view", scopeType, scopeId] });
      queryClient.invalidateQueries({ queryKey: ["list_view", scopeType, scopeId] });
    },
  });

  const moveBlock = useMutation({
    mutationFn: (payload: { item_id: string; start_at: number }) =>
      runOp({
        name: "scheduled_block.move",
        payload: {
          project_id: scopeType === "project" ? scopeId : null,
          item_id: payload.item_id,
          start_at: payload.start_at,
        },
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["calendar_view", scopeType, scopeId] });
      queryClient.invalidateQueries({ queryKey: ["list_view", scopeType, scopeId] });
    },
  });

  const resizeBlock = useMutation({
    mutationFn: (payload: { item_id: string; duration_minutes: number }) =>
      runOp({
        name: "scheduled_block.resize",
        payload: {
          project_id: scopeType === "project" ? scopeId : null,
          item_id: payload.item_id,
          duration_minutes: payload.duration_minutes,
        },
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["calendar_view", scopeType, scopeId] });
      queryClient.invalidateQueries({ queryKey: ["list_view", scopeType, scopeId] });
    },
  });

  const deleteBlock = useMutation({
    mutationFn: (payload: { item_id: string }) =>
      runOp({
        name: "scheduled_block.delete",
        payload: {
          project_id: scopeType === "project" ? scopeId : null,
          item_id: payload.item_id,
        },
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["calendar_view", scopeType, scopeId] });
      queryClient.invalidateQueries({ queryKey: ["list_view", scopeType, scopeId] });
    },
  });

  const duplicateBlock = useMutation({
    mutationFn: (payload: { item_id: string }) => {
      const item = items.find((entry) => entry.id === payload.item_id);
      if (!item || item.schedule_start_at == null || item.schedule_end_at == null) {
        return Promise.resolve();
      }
      return runOp({
        name: "item.create",
        payload: {
          project_id: scopeType === "project" ? scopeId : null,
          type: "task",
          title: `${item.title} (copy)`,
          parent_id: scopeType === "project" ? scopeId : null,
          estimate_minutes: item.estimate_minutes,
          estimate_mode: "manual",
          status: "ready",
          priority: 0,
          assignee_user_id: item.assignee_user_id,
        },
      }).then(async (result) => {
        if (!result || !(result as { ok: boolean }).ok) return;
        const itemId = (result as { result: { item_id: string } }).result.item_id;
        await runOp({
          name: "scheduled_block.upsert",
          payload: {
            project_id: scopeType === "project" ? scopeId : null,
            item_id: itemId,
            start_at: item.schedule_start_at,
            duration_minutes: item.estimate_minutes,
          },
        });
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["calendar_view", scopeType, scopeId] });
      queryClient.invalidateQueries({ queryKey: ["list_view", scopeType, scopeId] });
    },
  });

  const weekStart = useMemo(() => getWeekStart(new Date()), []);
  const weekDays = useMemo(() => Array.from({ length: 7 }, (_, idx) => addDays(weekStart, idx)), [weekStart]);

  const monthStart = useMemo(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  }, []);

  const monthDays = useMemo(() => {
    const days: Date[] = [];
    const start = startOfDay(monthStart);
    const startOffset = start.getDay();
    const gridStart = addDays(start, -startOffset);
    for (let i = 0; i < 42; i += 1) {
      days.push(addDays(gridStart, i));
    }
    return days;
  }, [monthStart]);

  const dueByDay = useMemo(() => {
    const map = new Map<string, CalendarItem[]>();
    for (const item of items) {
      if (!item.due_at) continue;
      const key = new Date(item.due_at).toDateString();
      const list = map.get(key) ?? [];
      list.push(item);
      map.set(key, list);
    }
    return map;
  }, [items]);

  const blocksByDay = useMemo(() => {
    const map = new Map<string, CalendarItem[]>();
    for (const block of blocks) {
      if (block.schedule_start_at == null) continue;
      const key = new Date(block.schedule_start_at).toDateString();
      const list = map.get(key) ?? [];
      list.push(block);
      map.set(key, list);
    }
    return map;
  }, [blocks]);

  const handleGridMouseDown = (dayIndex: number, event: React.MouseEvent<HTMLDivElement>) => {
    if (scopeType !== "project" && scopeType !== "user") return;
    if (mode !== "week") return;
    const rect = event.currentTarget.getBoundingClientRect();
    const y = event.clientY - rect.top;
    const minutes = clampMinutes(yToMinutes(y));
    setDragSelection({ dayIndex, startMinutes: minutes, endMinutes: minutes + SNAP_MINUTES });
  };

  const handleGridMouseMove = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!dragSelection) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const y = event.clientY - rect.top;
    const minutes = clampMinutes(yToMinutes(y));
    const start = dragSelection.startMinutes;
    const end = Math.max(minutes, start + SNAP_MINUTES);
    setDragSelection({ ...dragSelection, endMinutes: end });
  };

  const handleGridMouseUp = () => {
    if (!dragSelection) return;
    const day = weekDays[dragSelection.dayIndex];
    const start = new Date(day);
    start.setHours(START_HOUR, 0, 0, 0);
    const startAt = start.getTime() + dragSelection.startMinutes * 60000;
    const duration = dragSelection.endMinutes - dragSelection.startMinutes;
    const assignee = scopeType === "user" ? scopeId : null;
    createItem.mutate({
      title: "New task",
      start_at: startAt,
      duration_minutes: Math.max(15, duration),
      assignee_user_id: assignee,
    });
    setDragSelection(null);
  };

  const handleBlockMouseDown = (
    item: CalendarItem,
    dayIndex: number,
    event: React.MouseEvent<HTMLDivElement>,
  ) => {
    event.stopPropagation();
    if (item.schedule_start_at == null) return;
    const rect = getGridRect(event.target);
    if (!rect) return;
    const y = event.clientY - rect.top;
    const startMinutes = clampMinutes(yToMinutes(y));
    const baseStart = clampMinutes(
      (item.schedule_start_at - new Date(weekDays[dayIndex]).setHours(START_HOUR, 0, 0, 0)) /
        60000,
    );
    setDragMove({ itemId: item.id, startMinutes: baseStart, offsetMinutes: startMinutes - baseStart, dayIndex });
  };

  const handleBlockMouseMove = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!dragMove) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const y = event.clientY - rect.top;
    const minutes = clampMinutes(yToMinutes(y));
    const start = clampMinutes(minutes - dragMove.offsetMinutes);
    setDragMove({ ...dragMove, startMinutes: start });
  };

  const handleBlockMouseUp = () => {
    if (!dragMove) return;
    const day = weekDays[dragMove.dayIndex];
    const start = new Date(day);
    start.setHours(START_HOUR, 0, 0, 0);
    const startAt = start.getTime() + dragMove.startMinutes * 60000;
    moveBlock.mutate({ item_id: dragMove.itemId, start_at: startAt });
    setDragMove(null);
  };

  const handleResizeMouseDown = (
    item: CalendarItem,
    dayIndex: number,
    event: React.MouseEvent<HTMLDivElement>,
  ) => {
    event.stopPropagation();
    if (item.schedule_start_at == null || item.schedule_end_at == null) return;
    const baseStart = clampMinutes(
      (item.schedule_start_at - new Date(weekDays[dayIndex]).setHours(START_HOUR, 0, 0, 0)) /
        60000,
    );
    const duration = Math.max(15, Math.round((item.schedule_end_at - item.schedule_start_at) / 60000));
    setDragResize({ itemId: item.id, startMinutes: baseStart, durationMinutes: duration, dayIndex });
  };

  const handleResizeMouseMove = (event: React.MouseEvent<HTMLDivElement>) => {
    if (!dragResize) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const y = event.clientY - rect.top;
    const minutes = clampMinutes(yToMinutes(y));
    const newDuration = Math.max(15, minutes - dragResize.startMinutes);
    setDragResize({ ...dragResize, durationMinutes: newDuration });
  };

  const handleResizeMouseUp = () => {
    if (!dragResize) return;
    resizeBlock.mutate({ item_id: dragResize.itemId, duration_minutes: dragResize.durationMinutes });
    setDragResize(null);
  };

  const renderWeekView = () => (
    <Box
      style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", borderTop: "1px solid #eee" }}
    >
      {weekDays.map((day, dayIndex) => {
        const dayKey = day.toDateString();
        const dayBlocks = blocksByDay.get(dayKey) ?? [];
        const dayDue = dueByDay.get(dayKey) ?? [];
        return (
          <Box key={dayKey} style={{ borderLeft: "1px solid #eee", minHeight: 600 }}>
            <Box style={{ padding: 8, borderBottom: "1px solid #eee" }}>
              <Text size="2" weight="bold">
                {day.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })}
              </Text>
              <Flex gap="1" mt="2" wrap="wrap">
                {dayDue.map((item) => (
                  <Badge key={item.id} color="red">
                    {item.title}
                  </Badge>
                ))}
              </Flex>
            </Box>
            <Box
              className="mw-calendar-grid"
              style={{ position: "relative", height: minutesToY(MINUTES_PER_DAY), cursor: "crosshair" }}
              onMouseDown={(event) => handleGridMouseDown(dayIndex, event)}
              onMouseMove={(event) => {
                handleGridMouseMove(event);
                handleBlockMouseMove(event);
                handleResizeMouseMove(event);
              }}
              onMouseUp={() => {
                handleGridMouseUp();
                handleBlockMouseUp();
                handleResizeMouseUp();
              }}
            >
              {Array.from({ length: END_HOUR - START_HOUR + 1 }, (_, idx) => (
                <Box
                  key={idx}
                  style={{
                    position: "absolute",
                    top: minutesToY(idx * 60),
                    left: 0,
                    right: 0,
                    borderTop: "1px dashed #e5e5e5",
                    fontSize: 10,
                    color: "#999",
                  }}
                >
                  <Text size="1">{START_HOUR + idx}:00</Text>
                </Box>
              ))}
              {dayBlocks.map((item) => {
                if (item.schedule_start_at == null || item.schedule_end_at == null) return null;
                const overdue = item.due_at != null && item.due_at < Date.now();
                const startMinutes = clampMinutes(
                  (item.schedule_start_at - new Date(day).setHours(START_HOUR, 0, 0, 0)) / 60000,
                );
                const duration = Math.max(15, Math.round((item.schedule_end_at - item.schedule_start_at) / 60000));
                const activeMove = dragMove?.itemId === item.id && dragMove.dayIndex === dayIndex;
                const activeResize = dragResize?.itemId === item.id && dragResize.dayIndex === dayIndex;
                const top = minutesToY(activeMove ? dragMove.startMinutes : startMinutes);
                const height = minutesToY(activeResize ? dragResize.durationMinutes : duration);
                return (
                  <ContextMenu.Root key={item.id}>
                    <ContextMenu.Trigger asChild>
                      <Box
                        style={{
                          position: "absolute",
                          top,
                          left: 8,
                          right: 8,
                          height,
                          background: overdue ? "#fee2e2" : "#dbeafe",
                          border: overdue ? "1px solid #f87171" : "1px solid transparent",
                          borderRadius: 6,
                          padding: 6,
                          cursor: "grab",
                        }}
                        onMouseDown={(event) => handleBlockMouseDown(item, dayIndex, event)}
                        onClick={(event) => {
                          event.stopPropagation();
                          openDrawer({ mode: "edit-item", itemId: item.id });
                        }}
                      >
                        <Text size="2" weight="bold">
                          {item.title}
                        </Text>
                        <Box
                          style={{ position: "absolute", bottom: 2, right: 4, width: 12, height: 12, cursor: "ns-resize" }}
                          onMouseDown={(event) => handleResizeMouseDown(item, dayIndex, event)}
                        />
                      </Box>
                    </ContextMenu.Trigger>
                    <ContextMenu.Content>
                      <ContextMenu.Item onSelect={() => openDrawer({ mode: "edit-item", itemId: item.id })}>
                        Edit
                      </ContextMenu.Item>
                      <ContextMenu.Item onSelect={() => duplicateBlock.mutate({ item_id: item.id })}>
                        Duplicate
                      </ContextMenu.Item>
                      <ContextMenu.Item onSelect={() => deleteBlock.mutate({ item_id: item.id })}>
                        Delete
                      </ContextMenu.Item>
                    </ContextMenu.Content>
                  </ContextMenu.Root>
                );
              })}
              {dragSelection && dragSelection.dayIndex === dayIndex && (
                <Box
                  style={{
                    position: "absolute",
                    top: minutesToY(dragSelection.startMinutes),
                    left: 8,
                    right: 8,
                    height: minutesToY(dragSelection.endMinutes - dragSelection.startMinutes),
                    background: "rgba(37, 99, 235, 0.2)",
                    borderRadius: 4,
                  }}
                />
              )}
            </Box>
          </Box>
        );
      })}
    </Box>
  );

  const renderMonthView = () => (
    <Box style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 8 }}>
      {monthDays.map((day) => {
        const dayKey = day.toDateString();
        const dayBlocks = blocksByDay.get(dayKey) ?? [];
        const dayDue = dueByDay.get(dayKey) ?? [];
        return (
          <Box key={dayKey} style={{ border: "1px solid #eee", padding: 8 }}>
            <Text size="2" weight="bold">
              {day.getDate()}
            </Text>
            <Flex gap="1" wrap="wrap" mt="2">
              {dayBlocks.map((item) => (
                <Badge key={item.id} color="blue">
                  {item.title}
                </Badge>
              ))}
              {dayDue.map((item) => (
                <Badge
                  key={`due-${item.id}`}
                  color={item.due_at != null && item.due_at < Date.now() ? "red" : "orange"}
                >
                  {item.title}
                </Badge>
              ))}
            </Flex>
          </Box>
        );
      })}
    </Box>
  );

  if (!enabled) {
    return (
      <ViewShell title="Calendar View">
        <Text color="gray">Select a scope to load data.</Text>
      </ViewShell>
    );
  }

  return (
    <ViewShell title="Calendar View">
      <Tabs.Root value={mode} onValueChange={(value) => setMode(value as "week" | "month")}>
        <Tabs.List>
          <Tabs.Trigger value="week">Week</Tabs.Trigger>
          <Tabs.Trigger value="month">Month</Tabs.Trigger>
        </Tabs.List>
      </Tabs.Root>
      <Box mt="4">{mode === "week" ? renderWeekView() : renderMonthView()}</Box>
      <Flex mt="3" gap="2">
        <Button size="1" variant="soft" onClick={() => queryClient.invalidateQueries()}>
          Refresh
        </Button>
      </Flex>
    </ViewShell>
  );
}
