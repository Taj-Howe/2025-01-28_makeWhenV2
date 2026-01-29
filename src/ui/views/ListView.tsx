"use client";

import {
  Badge,
  Box,
  Button,
  Checkbox,
  DropdownMenu,
  Flex,
  IconButton,
  Select,
  Table,
  Text,
  TextField,
  TextArea,
} from "@radix-ui/themes";
import * as Dialog from "@radix-ui/react-dialog";
import * as ContextMenu from "@radix-ui/react-context-menu";
import { ChevronDownIcon, ChevronRightIcon, PlusIcon } from "@radix-ui/react-icons";
import { useMemo, useRef, useState, type MouseEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useScope } from "@/ui/ScopeContext";
import { runOp, runQuery } from "@/ui/serverApi";
import { ViewShell } from "@/ui/views/ViewShell";
import { useDrawer } from "@/ui/DrawerContext";

const STATUS_OPTIONS = [
  "backlog",
  "ready",
  "in_progress",
  "blocked",
  "review",
  "done",
  "canceled",
];

const HEALTH_OPTIONS = ["on_track", "at_risk", "behind", "ahead", "unknown"];
const ESTIMATE_MODE_OPTIONS = ["manual", "rollup"];

type Item = Record<string, unknown> & {
  id: string;
  type: "project" | "milestone" | "task";
  title: string;
  parent_id: string | null;
  status: string;
  priority: number;
  due_at: number | null;
  estimate_minutes: number;
  estimate_mode: string;
  health: string;
  notes: string | null;
  assignee_user_id: string | null;
  sort_order: number;
  archived_at: number | null;
  schedule_start_at: number | null;
  schedule_end_at: number | null;
  scheduled_minutes_total: number;
  slack_minutes: number | null;
  completed_at: number | null;
  actual_minutes: number;
  tags: string[];
  blocked_by: Array<Record<string, unknown>>;
  blocking: Array<Record<string, unknown>>;
  blockers_count: number;
  blockers: Array<Record<string, unknown>>;
};

type UserRow = { user_id: string; display_name: string };

function formatDateInput(value: number | null): string {
  if (!value) return "";
  const date = new Date(value);
  const pad = (num: number) => String(num).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

function parseDateInput(value: string): number | null {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

function parseOptionalInt(value: string): number | null {
  if (!value.trim()) return null;
  const next = Number(value);
  if (!Number.isFinite(next)) return null;
  return Math.trunc(next);
}

function formatDateDisplay(value: number | null): string {
  if (!value) return "-";
  return new Date(value).toLocaleString();
}

function formatScheduleSummary(item: Item): string {
  if (!item.schedule_start_at || !item.schedule_end_at) return "-";
  const start = new Date(item.schedule_start_at).toLocaleString();
  const end = new Date(item.schedule_end_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return `${start} → ${end} (${item.scheduled_minutes_total}m)`;
}

function sortItems(a: Item, b: Item) {
  if (a.sort_order !== b.sort_order) return a.sort_order - b.sort_order;
  if (a.due_at == null && b.due_at != null) return 1;
  if (a.due_at != null && b.due_at == null) return -1;
  if (a.due_at != null && b.due_at != null && a.due_at !== b.due_at) {
    return a.due_at - b.due_at;
  }
  return a.title.localeCompare(b.title);
}

type DependencyEntry = {
  item_id: string;
  title?: string | null;
  type?: string;
  lag_minutes?: number;
  status?: string;
};

function DependenciesEditor({
  item,
  canWrite,
  onAdd,
  onRemove,
}: {
  item: Item;
  canWrite: boolean;
  onAdd: (itemId: string, dependsOnId: string, type: string, lagMinutes: number) => void;
  onRemove: (itemId: string, dependsOnId: string) => void;
}) {
  const [dependsOnId, setDependsOnId] = useState("");
  const [depType, setDepType] = useState("FS");
  const [lagMinutes, setLagMinutes] = useState("0");
  const deps = item.blocked_by as DependencyEntry[];

  return (
    <Dialog.Root>
      <Dialog.Trigger asChild>
        <Button size="1" variant="soft" disabled={!canWrite} onClick={(event) => event.stopPropagation()}>
          Dependencies
        </Button>
      </Dialog.Trigger>
      <Dialog.Content>
        <Dialog.Title>Dependencies</Dialog.Title>
        <Dialog.Description size="2" color="gray" mb="3">
          Manage predecessors for this item.
        </Dialog.Description>
        <Box mb="3">
          {deps.length === 0 ? (
            <Text color="gray">No dependencies.</Text>
          ) : (
            deps.map((dep) => (
              <Flex key={String(dep.item_id)} gap="2" align="center" mb="2">
                <Text size="2">{dep.title ?? dep.item_id}</Text>
                <Badge color="gray">{String(dep.type)}</Badge>
                <Badge color="blue">lag {String(dep.lag_minutes)}</Badge>
                <Badge color={dep.status === "met" ? "green" : "red"}>
                  {String(dep.status)}
                </Badge>
                <Button
                  size="1"
                  variant="ghost"
                  onClick={() => onRemove(item.id, String(dep.item_id))}
                  disabled={!canWrite}
                >
                  Remove
                </Button>
              </Flex>
            ))
          )}
        </Box>
        <Flex gap="2" align="center">
          <TextField.Root
            size="2"
            placeholder="Depends on item id"
            value={dependsOnId}
            onChange={(event) => setDependsOnId(event.target.value)}
            disabled={!canWrite}
          />
          <Select.Root value={depType} onValueChange={setDepType} disabled={!canWrite}>
            <Select.Trigger />
            <Select.Content>
              {["FS", "SS", "FF", "SF"].map((value) => (
                <Select.Item key={value} value={value}>
                  {value}
                </Select.Item>
              ))}
            </Select.Content>
          </Select.Root>
          <TextField.Root
            size="2"
            type="number"
            value={lagMinutes}
            onChange={(event) => setLagMinutes(event.target.value)}
            disabled={!canWrite}
          />
          <Button
            size="2"
            variant="soft"
            disabled={!canWrite || !dependsOnId}
            onClick={() => {
              const lag = Number(lagMinutes);
              onAdd(item.id, dependsOnId, depType, Number.isNaN(lag) ? 0 : lag);
              setDependsOnId("");
            }}
          >
            Add
          </Button>
        </Flex>
      </Dialog.Content>
    </Dialog.Root>
  );
}

type BlockerEntry = {
  blocker_id: string;
  text: string;
  kind?: string;
  cleared_at?: number | null;
};

function BlockersEditor({
  item,
  canWrite,
  onAdd,
  onClear,
}: {
  item: Item;
  canWrite: boolean;
  onAdd: (itemId: string, text: string) => void;
  onClear: (blockerId: string) => void;
}) {
  const [text, setText] = useState("");
  const blockers = item.blockers as BlockerEntry[];

  return (
    <Dialog.Root>
      <Dialog.Trigger asChild>
        <Button size="1" variant="soft" disabled={!canWrite} onClick={(event) => event.stopPropagation()}>
          Blockers ({item.blockers_count})
        </Button>
      </Dialog.Trigger>
      <Dialog.Content>
        <Dialog.Title>Blockers</Dialog.Title>
        <Dialog.Description size="2" color="gray" mb="3">
          Add or clear blockers for this item.
        </Dialog.Description>
        <Box mb="3">
          {blockers.length === 0 ? (
            <Text color="gray">No blockers.</Text>
          ) : (
            blockers.map((blocker) => (
              <Flex key={blocker.blocker_id} gap="2" align="center" mb="2">
                <Text size="2">{blocker.text}</Text>
                {blocker.cleared_at ? (
                  <Badge color="green">cleared</Badge>
                ) : (
                  <Badge color="red">active</Badge>
                )}
                <Button
                  size="1"
                  variant="ghost"
                  disabled={!canWrite || Boolean(blocker.cleared_at)}
                  onClick={() => onClear(blocker.blocker_id)}
                >
                  Clear
                </Button>
              </Flex>
            ))
          )}
        </Box>
        <Flex gap="2" align="center">
          <TextField.Root
            size="2"
            placeholder="Blocker text"
            value={text}
            onChange={(event) => setText(event.target.value)}
            disabled={!canWrite}
          />
          <Button
            size="2"
            variant="soft"
            disabled={!canWrite || !text}
            onClick={() => {
              onAdd(item.id, text);
              setText("");
            }}
          >
            Add
          </Button>
        </Flex>
      </Dialog.Content>
    </Dialog.Root>
  );
}

export function ListView() {
  const { scopeType, scopeId } = useScope();
  const { openDrawer } = useDrawer();
  const queryClient = useQueryClient();
  const enabled = Boolean(scopeId);

  const listQuery = useQuery({
    queryKey: ["list_view", scopeType, scopeId],
    queryFn: () =>
      runQuery({
        name: "list_view",
        params: scopeType === "project" ? { scope: "project", project_id: scopeId } : { scope: "user", user_id: scopeId },
      }),
    enabled,
  });

  const usersQuery = useQuery({
    queryKey: ["users_list"],
    queryFn: () => runQuery({ name: "users_list", params: {} }),
  });

  const tagsQuery = useQuery({
    queryKey: ["tags.list"],
    queryFn: () => runQuery({ name: "tags.list", params: {} }),
  });

  const data = (listQuery.data as { data?: { items?: Item[] } })?.data;
  const items = data?.items ?? [];

  const [collapsedMilestones, setCollapsedMilestones] = useState<Record<string, boolean>>({});
  const [collapsedUngrouped, setCollapsedUngrouped] = useState(false);
  const [expandedTasks, setExpandedTasks] = useState<Record<string, boolean>>({});
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [lastSelectedId, setLastSelectedId] = useState<string | null>(null);
  const [tagFilter, setTagFilter] = useState<string>("");
  const [newTaskParentId, setNewTaskParentId] = useState<string | null>(null);
  const [newTaskTitle, setNewTaskTitle] = useState("");
  const [newTaskError, setNewTaskError] = useState<string | null>(null);
  const creatingTaskRef = useRef(false);
  const ignoreBlurRef = useRef(false);

  const filteredItems = useMemo(() => {
    if (!tagFilter) return items;
    return items.filter((item) => item.tags?.includes(tagFilter));
  }, [items, tagFilter]);

  const milestones = filteredItems.filter((item) => item.type === "milestone" && !item.archived_at);
  const tasks = filteredItems.filter((item) => item.type === "task" && !item.archived_at);
  const archivedItems = filteredItems.filter((item) => item.archived_at);

  const childrenMap = useMemo(() => {
    const map = new Map<string, Item[]>();
    for (const item of tasks) {
      if (!item.parent_id) continue;
      const list = map.get(item.parent_id) ?? [];
      list.push(item);
      map.set(item.parent_id, list);
    }
    for (const list of map.values()) {
      list.sort(sortItems);
    }
    return map;
  }, [tasks]);

  const milestoneGroups = useMemo(() => {
    const groups = milestones
      .slice()
      .sort(sortItems)
      .map((milestone) => ({
        milestone,
        items: (childrenMap.get(milestone.id) ?? []).filter((item) => item.parent_id === milestone.id),
      }));
    return groups;
  }, [milestones, childrenMap]);

  const ungroupedTasks = useMemo(() => {
    if (scopeType === "project") {
      return tasks.filter((task) => task.parent_id === scopeId).sort(sortItems);
    }
    // user scope: any task whose parent is not present in the dataset
    return tasks
      .filter((task) => !task.parent_id || !items.find((item) => item.id === task.parent_id))
      .sort(sortItems);
  }, [items, scopeId, scopeType, tasks]);

  const itemsById = useMemo(() => new Map(items.map((item) => [item.id, item])), [items]);
  const parentMap = useMemo(() => {
    const map = new Map<string, string | null>();
    for (const item of items) {
      map.set(item.id, item.parent_id);
    }
    return map;
  }, [items]);

  const maxSortByParent = useMemo(() => {
    const map = new Map<string | null, number>();
    for (const item of items) {
      const current = map.get(item.parent_id ?? null) ?? 0;
      map.set(item.parent_id ?? null, Math.max(current, item.sort_order));
    }
    return map;
  }, [items]);

  const isDescendant = (candidateId: string, ancestorId: string) => {
    let current = parentMap.get(candidateId) ?? null;
    while (current) {
      if (current === ancestorId) return true;
      current = parentMap.get(current) ?? null;
    }
    return false;
  };

  const [dragState, setDragState] = useState<{
    ids: string[];
    targetId: string | null;
    position: "before" | "after" | "inside" | null;
  }>({ ids: [], targetId: null, position: null });

  const orderedRowIds = useMemo(() => {
    const ids: string[] = [];
    if (!collapsedUngrouped) {
      for (const task of ungroupedTasks) {
        ids.push(task.id);
        if (expandedTasks[task.id]) {
          for (const child of childrenMap.get(task.id) ?? []) {
            ids.push(child.id);
          }
        }
      }
    }
    for (const group of milestoneGroups) {
      if (collapsedMilestones[group.milestone.id]) continue;
      for (const task of group.items) {
        ids.push(task.id);
        if (expandedTasks[task.id]) {
          for (const child of childrenMap.get(task.id) ?? []) {
            ids.push(child.id);
          }
        }
      }
    }
    return ids;
  }, [childrenMap, collapsedMilestones, collapsedUngrouped, expandedTasks, milestoneGroups, ungroupedTasks]);

  const toggleSelect = (id: string, event: MouseEvent) => {
    const isSelected = selectedIds.includes(id);
    const isMulti = event.metaKey || event.ctrlKey;
    const isRange = event.shiftKey && lastSelectedId;

    if (isRange && lastSelectedId) {
      const startIndex = orderedRowIds.indexOf(lastSelectedId);
      const endIndex = orderedRowIds.indexOf(id);
      if (startIndex !== -1 && endIndex !== -1) {
        const [start, end] = startIndex < endIndex ? [startIndex, endIndex] : [endIndex, startIndex];
        const rangeIds = orderedRowIds.slice(start, end + 1);
        const nextSet = Array.from(new Set([...selectedIds, ...rangeIds]));
        setSelectedIds(nextSet);
        return;
      }
    }

    if (isMulti) {
      setSelectedIds(
        isSelected ? selectedIds.filter((itemId) => itemId !== id) : [...selectedIds, id],
      );
    } else {
      setSelectedIds(isSelected && selectedIds.length === 1 ? [] : [id]);
    }
    setLastSelectedId(id);
  };

  const updateItem = useMutation({
    mutationFn: (payload: { item_id: string; updates: Record<string, unknown> }) =>
      runOp({
        name: "item.update",
        payload: {
          project_id: scopeId,
          item_id: payload.item_id,
          ...payload.updates,
        },
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["list_view", scopeType, scopeId] }),
  });

  const statusMutation = useMutation({
    mutationFn: (payload: { item_id: string; status: string }) =>
      runOp({
        name: "item.status.set",
        payload: {
          project_id: scopeId,
          item_id: payload.item_id,
          status: payload.status,
        },
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["list_view", scopeType, scopeId] }),
  });

  const archiveMutation = useMutation({
    mutationFn: (itemId: string) =>
      runOp({ name: "item.archive", payload: { project_id: scopeId, item_id: itemId } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["list_view", scopeType, scopeId] }),
  });

  const restoreMutation = useMutation({
    mutationFn: (itemId: string) =>
      runOp({ name: "item.restore", payload: { project_id: scopeId, item_id: itemId } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["list_view", scopeType, scopeId] }),
  });

  const deleteMutation = useMutation({
    mutationFn: (itemId: string) =>
      runOp({ name: "item.delete", payload: { project_id: scopeId, item_id: itemId } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["list_view", scopeType, scopeId] }),
  });

  const scheduleMutation = useMutation({
    mutationFn: (payload: { item_id: string; start_at: number | null; duration_minutes: number }) => {
      if (!payload.start_at) {
        return runOp({
          name: "scheduled_block.delete",
          payload: { project_id: scopeId, item_id: payload.item_id },
        });
      }
      return runOp({
        name: "scheduled_block.upsert",
        payload: {
          project_id: scopeId,
          item_id: payload.item_id,
          start_at: payload.start_at,
          duration_minutes: payload.duration_minutes,
        },
      });
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["list_view", scopeType, scopeId] }),
  });

  const dependencyMutation = useMutation({
    mutationFn: (payload: { item_id: string; depends_on_id: string; type?: string; lag_minutes?: number }) =>
      runOp({
        name: "dependency.add",
        payload: {
          project_id: scopeId,
          item_id: payload.item_id,
          depends_on_id: payload.depends_on_id,
          type: payload.type,
          lag_minutes: payload.lag_minutes,
        },
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["list_view", scopeType, scopeId] }),
  });

  const dependencyRemove = useMutation({
    mutationFn: (payload: { item_id: string; depends_on_id: string }) =>
      runOp({
        name: "dependency.remove",
        payload: {
          project_id: scopeId,
          item_id: payload.item_id,
          depends_on_id: payload.depends_on_id,
        },
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["list_view", scopeType, scopeId] }),
  });

  const blockerAdd = useMutation({
    mutationFn: (payload: { item_id: string; text: string }) =>
      runOp({
        name: "blocker.add",
        payload: {
          project_id: scopeId,
          item_id: payload.item_id,
          text: payload.text,
        },
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["list_view", scopeType, scopeId] }),
  });

  const blockerClear = useMutation({
    mutationFn: (payload: { blocker_id: string }) =>
      runOp({
        name: "blocker.clear",
        payload: {
          project_id: scopeId,
          blocker_id: payload.blocker_id,
        },
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["list_view", scopeType, scopeId] }),
  });

  const createItem = useMutation({
    mutationFn: (payload: { parent_id: string; title: string }) =>
      runOp({
        name: "item.create",
        payload: {
          project_id: scopeId,
          type: "task",
          title: payload.title,
          parent_id: payload.parent_id,
          estimate_minutes: 15,
          estimate_mode: "manual",
          status: "backlog",
        },
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["list_view", scopeType, scopeId] }),
  });

  const createMilestone = useMutation({
    mutationFn: (payload: { parent_id: string; title: string }) =>
      runOp({
        name: "item.create",
        payload: {
          project_id: scopeId,
          type: "milestone",
          title: payload.title,
          parent_id: payload.parent_id,
          estimate_minutes: 0,
          estimate_mode: "rollup",
          status: "backlog",
          priority: 0,
        },
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["list_view", scopeType, scopeId] }),
  });

  const canWrite = scopeType === "project" && Boolean(scopeId);

  const duplicateItem = useMutation({
    mutationFn: (payload: { item: Item }) =>
      runOp({
        name: "item.create",
        payload: {
          project_id: scopeId,
          type: payload.item.type === "milestone" ? "milestone" : "task",
          title: `${payload.item.title} (copy)`,
          parent_id: payload.item.parent_id,
          estimate_minutes: payload.item.estimate_minutes,
          estimate_mode: payload.item.estimate_mode,
          status: payload.item.status,
          priority: payload.item.priority,
          due_at: payload.item.due_at,
          health: payload.item.health,
          health_mode: payload.item.health_mode,
          notes: payload.item.notes,
          assignee_user_id: payload.item.assignee_user_id,
        },
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["list_view", scopeType, scopeId] }),
  });

  const handleUpdate = (itemId: string, updates: Record<string, unknown>) => {
    if (!canWrite) return;
    updateItem.mutate({ item_id: itemId, updates });
  };

  const handleStatus = (itemId: string, status: string) => {
    if (!canWrite) return;
    statusMutation.mutate({ item_id: itemId, status });
  };

  const handleSchedule = (itemId: string, startAt: number | null, duration: number) => {
    if (!canWrite) return;
    scheduleMutation.mutate({ item_id: itemId, start_at: startAt, duration_minutes: duration });
  };

  const handleDependencyAdd = (
    itemId: string,
    dependsOnId: string,
    type: string,
    lagMinutes: number,
  ) => {
    if (!canWrite) return;
    dependencyMutation.mutate({
      item_id: itemId,
      depends_on_id: dependsOnId,
      type: type as "FS" | "SS" | "FF" | "SF",
      lag_minutes: lagMinutes,
    });
  };

  const handleDependencyRemove = (itemId: string, dependsOnId: string) => {
    if (!canWrite) return;
    dependencyRemove.mutate({ item_id: itemId, depends_on_id: dependsOnId });
  };

  const handleBlockerAdd = (itemId: string, text: string) => {
    if (!canWrite) return;
    blockerAdd.mutate({ item_id: itemId, text });
  };

  const handleBlockerClear = (blockerId: string) => {
    if (!canWrite) return;
    blockerClear.mutate({ blocker_id: blockerId });
  };

  const handleCreateTask = (parentId: string) => {
    if (!canWrite) return;
    createItem.mutate({ parent_id: parentId, title: "New task" });
  };

  const handleCreateMilestone = (parentId: string) => {
    if (!canWrite) return;
    createMilestone.mutate({ parent_id: parentId, title: "New milestone" });
  };

  const bulkArchive = () => {
    if (!canWrite) return;
    for (const id of selectedIds) {
      archiveMutation.mutate(id);
    }
    setSelectedIds([]);
  };

  const bulkDelete = () => {
    if (!canWrite) return;
    for (const id of selectedIds) {
      deleteMutation.mutate(id);
    }
    setSelectedIds([]);
  };

  const clearSelection = () => setSelectedIds([]);

  const commitNewTask = async (parentId: string, presetTitle?: string) => {
    if (!canWrite || !scopeId) {
      setNewTaskError("Select a project to add tasks.");
      return;
    }
    if (creatingTaskRef.current) return;
    const title = (presetTitle ?? newTaskTitle).trim();
    if (title.length === 0) {
      setNewTaskParentId(null);
      setNewTaskTitle("");
      setNewTaskError(null);
      return;
    }
    creatingTaskRef.current = true;
    try {
      const result = await runOp({
        name: "item.create",
        payload: {
          project_id: scopeId,
          type: "task",
          title,
          parent_id: parentId,
          estimate_minutes: 15,
          estimate_mode: "manual",
          status: "backlog",
        },
      });
      if (result.ok) {
        const itemId = (result.result as { item_id: string }).item_id;
        queryClient.invalidateQueries({ queryKey: ["list_view", scopeType, scopeId] });
        openDrawer({ mode: "edit-item", itemId });
        setNewTaskError(null);
      }
      setNewTaskParentId(null);
      setNewTaskTitle("");
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (message.includes("Controller is already closed")) {
        return;
      }
      setNewTaskError(message || "Failed to create task");
    } finally {
      creatingTaskRef.current = false;
    }
  };

  const applySortAndParent = (ids: string[], parentId: string | null, orderedIds: string[]) => {
    orderedIds.forEach((id, index) => {
      const item = itemsById.get(id);
      if (item?.archived_at) {
        restoreMutation.mutate(id);
      }
      handleUpdate(id, { parent_id: parentId, sort_order: index + 1 });
    });
  };

  const getSiblingIds = (parentId: string | null) => {
    return tasks
      .filter((task) => (task.parent_id ?? null) === parentId)
      .sort(sortItems)
      .map((task) => task.id);
  };

  const getDragIds = (fallbackId: string) => {
    const ids = selectedIds.includes(fallbackId) ? selectedIds : [fallbackId];
    return ids.slice().sort((a, b) => {
      const aItem = itemsById.get(a);
      const bItem = itemsById.get(b);
      return (aItem?.sort_order ?? 0) - (bItem?.sort_order ?? 0);
    });
  };

  const reorderWithinParent = (parentId: string | null, dragIds: string[], targetId: string, position: "before" | "after") => {
    const siblings = getSiblingIds(parentId).filter((id) => !dragIds.includes(id));
    const targetIndex = siblings.indexOf(targetId);
    const insertIndex = targetIndex === -1 ? siblings.length : position === "before" ? targetIndex : targetIndex + 1;
    const next = [...siblings.slice(0, insertIndex), ...dragIds, ...siblings.slice(insertIndex)];
    applySortAndParent(dragIds, parentId, next);
  };

  const moveIntoParent = (parentId: string | null, dragIds: string[]) => {
    const siblings = getSiblingIds(parentId).filter((id) => !dragIds.includes(id));
    const next = [...siblings, ...dragIds];
    applySortAndParent(dragIds, parentId, next);
  };

  const handleDropOnRow = (target: Item, position: "before" | "after" | "inside", dragIds: string[]) => {
    if (dragIds.length === 0) return;
    if (position === "inside") {
      if (dragIds.includes(target.id)) return;
      if (dragIds.some((id) => isDescendant(target.id, id))) return;
      moveIntoParent(target.id, dragIds);
      return;
    }
    const parentId = target.parent_id ?? null;
    reorderWithinParent(parentId, dragIds, target.id, position);
  };

  const handleDropOnGroup = (parentId: string | null, dragIds: string[]) => {
    if (dragIds.length === 0) return;
    moveIntoParent(parentId, dragIds);
  };

  const renderHeader = () => (
    <Table.Header>
      <Table.Row>
        <Table.ColumnHeaderCell>Title</Table.ColumnHeaderCell>
        <Table.ColumnHeaderCell>Status</Table.ColumnHeaderCell>
        <Table.ColumnHeaderCell>Priority</Table.ColumnHeaderCell>
        <Table.ColumnHeaderCell>Due</Table.ColumnHeaderCell>
        <Table.ColumnHeaderCell>Completed On</Table.ColumnHeaderCell>
        <Table.ColumnHeaderCell>Slack</Table.ColumnHeaderCell>
        <Table.ColumnHeaderCell>Estimate</Table.ColumnHeaderCell>
        <Table.ColumnHeaderCell>Estimate Mode</Table.ColumnHeaderCell>
        <Table.ColumnHeaderCell>Actual</Table.ColumnHeaderCell>
        <Table.ColumnHeaderCell>Assignee</Table.ColumnHeaderCell>
        <Table.ColumnHeaderCell>Health</Table.ColumnHeaderCell>
        <Table.ColumnHeaderCell>Start Time</Table.ColumnHeaderCell>
        <Table.ColumnHeaderCell>Dependencies</Table.ColumnHeaderCell>
        <Table.ColumnHeaderCell>Blocked By</Table.ColumnHeaderCell>
        <Table.ColumnHeaderCell>Blocking</Table.ColumnHeaderCell>
        <Table.ColumnHeaderCell>Blockers</Table.ColumnHeaderCell>
        <Table.ColumnHeaderCell>Tags</Table.ColumnHeaderCell>
        <Table.ColumnHeaderCell>Notes</Table.ColumnHeaderCell>
        <Table.ColumnHeaderCell>ID</Table.ColumnHeaderCell>
      </Table.Row>
    </Table.Header>
  );

  const renderRows = (rows: Item[], depth = 0) =>
    rows.flatMap((item) => {
      const children = childrenMap.get(item.id) ?? [];
      const isExpanded = expandedTasks[item.id];
      const hasChildren = children.length > 0;
      const isSelected = selectedIds.includes(item.id);
      const dragIds = getDragIds(item.id);
      const showBefore = dragState.targetId === item.id && dragState.position === "before";
      const showAfter = dragState.targetId === item.id && dragState.position === "after";
      const showInside = dragState.targetId === item.id && dragState.position === "inside";
      const beforeRow = showBefore ? (
        <Table.Row key={`${item.id}-before-indicator`}>
          <Table.Cell colSpan={20} style={{ padding: 0 }}>
            <div style={{ height: 2, background: "#6366f1" }} />
          </Table.Cell>
        </Table.Row>
      ) : null;
      const row = (
        <ContextMenu.Root key={item.id}>
          <ContextMenu.Trigger asChild>
            <Table.Row
              onClick={(event) => toggleSelect(item.id, event)}
              onDoubleClick={() => openDrawer({ mode: "edit-item", itemId: item.id })}
              draggable
              onDragStart={(event) => {
                setDragState({ ids: dragIds, targetId: null, position: null });
                event.dataTransfer.effectAllowed = "move";
                event.dataTransfer.setData("text/plain", item.id);
              }}
              onDragOver={(event) => {
                event.preventDefault();
                const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
                const offset = (event.clientY - rect.top) / rect.height;
                const position =
                  offset < 0.25 ? "before" : offset > 0.75 ? "after" : "inside";
                setDragState((prev) => ({ ...prev, targetId: item.id, position }));
              }}
              onDrop={(event) => {
                event.preventDefault();
                if (dragState.targetId !== item.id || !dragState.position) return;
                handleDropOnRow(item, dragState.position, dragIds);
                setDragState({ ids: [], targetId: null, position: null });
              }}
              onDragEnd={() => setDragState({ ids: [], targetId: null, position: null })}
              style={{
                background: isSelected ? "#eef2ff" : "transparent",
                boxShadow: showInside ? "inset 0 0 0 2px #6366f1" : undefined,
              }}
            >
            <Table.Cell>
              <Flex align="center" gap="2">
                {hasChildren ? (
                  <IconButton
                    size="1"
                    variant="ghost"
                    onClick={(event) => {
                      event.stopPropagation();
                      setExpandedTasks((prev) => ({ ...prev, [item.id]: !isExpanded }));
                    }}
                  >
                    {isExpanded ? <ChevronDownIcon /> : <ChevronRightIcon />}
                  </IconButton>
                ) : (
                  <Box style={{ width: 24 }} />
                )}
                <Checkbox
                  checked={item.status === "done"}
                  onCheckedChange={(checked) =>
                    handleStatus(item.id, checked ? "done" : "backlog")
                  }
                  disabled={!canWrite}
                />
                <TextField.Root
                  size="1"
                  style={{ marginLeft: depth * 12 }}
                  onClick={(event) => event.stopPropagation()}
                  onBlur={(event) => handleUpdate(item.id, { title: event.target.value })}
                  defaultValue={item.title}
                  disabled={!canWrite}
                />
              </Flex>
            </Table.Cell>
            <Table.Cell>
              <Select.Root
                value={item.status}
                onValueChange={(value) => handleStatus(item.id, value)}
                disabled={!canWrite}
              >
                <Select.Trigger />
                <Select.Content>
                  {STATUS_OPTIONS.map((status) => (
                    <Select.Item key={status} value={status}>
                      {status}
                    </Select.Item>
                  ))}
                </Select.Content>
              </Select.Root>
            </Table.Cell>
            <Table.Cell>
              <TextField.Root
                size="1"
                type="number"
                defaultValue={item.priority}
                onClick={(event) => event.stopPropagation()}
                onBlur={(event) => {
                  const next = parseOptionalInt(event.target.value);
                  if (next === null) return;
                  handleUpdate(item.id, { priority: next });
                }}
                disabled={!canWrite}
              />
            </Table.Cell>
            <Table.Cell>
              <TextField.Root
                size="1"
                type="datetime-local"
                defaultValue={formatDateInput(item.due_at)}
                onClick={(event) => event.stopPropagation()}
                onBlur={(event) =>
                  handleUpdate(item.id, { due_at: parseDateInput(event.target.value) })
                }
                disabled={!canWrite}
              />
            </Table.Cell>
            <Table.Cell>
              <Text size="1" color="gray">
                {formatDateDisplay(item.completed_at)}
              </Text>
            </Table.Cell>
            <Table.Cell>
              <Text size="1" color="gray">
                {item.slack_minutes == null ? "-" : `${item.slack_minutes}m`}
              </Text>
            </Table.Cell>
            <Table.Cell>
              <TextField.Root
                size="1"
                type="number"
                defaultValue={item.estimate_minutes}
                onClick={(event) => event.stopPropagation()}
                onBlur={(event) => {
                  const next = parseOptionalInt(event.target.value);
                  if (next === null) return;
                  handleUpdate(item.id, { estimate_minutes: next });
                }}
                disabled={!canWrite}
              />
            </Table.Cell>
            <Table.Cell>
              <Select.Root
                value={item.estimate_mode}
                onValueChange={(value) => handleUpdate(item.id, { estimate_mode: value })}
                disabled={!canWrite}
              >
                <Select.Trigger />
                <Select.Content>
                  {ESTIMATE_MODE_OPTIONS.map((mode) => (
                    <Select.Item key={mode} value={mode}>
                      {mode}
                    </Select.Item>
                  ))}
                </Select.Content>
              </Select.Root>
            </Table.Cell>
            <Table.Cell>
              <Text size="1" color="gray">
                {item.actual_minutes}m
              </Text>
            </Table.Cell>
            <Table.Cell>
              <Select.Root
                value={item.assignee_user_id ?? "unassigned"}
                onValueChange={(value) =>
                  handleUpdate(item.id, {
                    assignee_user_id: value === "unassigned" ? null : value,
                  })
                }
                disabled={!canWrite}
              >
                <Select.Trigger placeholder="Unassigned" />
                <Select.Content>
                  <Select.Item value="unassigned">Unassigned</Select.Item>
                  {(usersQuery.data as { data?: UserRow[] })?.data?.map((user) => (
                    <Select.Item key={user.user_id} value={user.user_id}>
                      {user.display_name}
                    </Select.Item>
                  ))}
                </Select.Content>
              </Select.Root>
            </Table.Cell>
            <Table.Cell>
              <Select.Root
                value={item.health}
                onValueChange={(value) => handleUpdate(item.id, { health: value })}
                disabled={!canWrite}
              >
                <Select.Trigger />
                <Select.Content>
                  {HEALTH_OPTIONS.map((health) => (
                    <Select.Item key={health} value={health}>
                      {health}
                    </Select.Item>
                  ))}
                </Select.Content>
              </Select.Root>
            </Table.Cell>
            <Table.Cell>
              <TextField.Root
                size="1"
                type="datetime-local"
                defaultValue={formatDateInput(item.schedule_start_at)}
                onClick={(event) => event.stopPropagation()}
                onBlur={(event) =>
                  handleSchedule(item.id, parseDateInput(event.target.value), item.estimate_minutes)
                }
                disabled={!canWrite}
              />
            </Table.Cell>
            <Table.Cell>
              <DependenciesEditor
                item={item}
                canWrite={canWrite}
                onAdd={handleDependencyAdd}
                onRemove={handleDependencyRemove}
              />
            </Table.Cell>
            <Table.Cell>
              <Text size="1" color="gray">
                {item.blocked_by.map((dep) => dep.title ?? dep.item_id).join(", ") || "-"}
              </Text>
            </Table.Cell>
            <Table.Cell>
              <Text size="1" color="gray">
                {item.blocking.map((dep) => dep.title ?? dep.item_id).join(", ") || "-"}
              </Text>
            </Table.Cell>
            <Table.Cell>
              <BlockersEditor
                item={item}
                canWrite={canWrite}
                onAdd={handleBlockerAdd}
                onClear={handleBlockerClear}
              />
            </Table.Cell>
            <Table.Cell>
              <Text size="1" color="gray">
                {item.tags?.length ? item.tags.join(", ") : "-"}
              </Text>
            </Table.Cell>
            <Table.Cell>
              <TextArea
                size="1"
                defaultValue={item.notes ?? ""}
                onClick={(event) => event.stopPropagation()}
                onBlur={(event) => handleUpdate(item.id, { notes: event.target.value })}
                disabled={!canWrite}
              />
            </Table.Cell>
            <Table.Cell>
              <Text size="1" color="gray">
                {item.id.slice(0, 8)}
              </Text>
            </Table.Cell>
            </Table.Row>
          </ContextMenu.Trigger>
          <ContextMenu.Portal>
            <ContextMenu.Content>
              <ContextMenu.Item onSelect={() => openDrawer({ mode: "edit-item", itemId: item.id })}>
                Edit
              </ContextMenu.Item>
              <ContextMenu.Item onSelect={() => duplicateItem.mutate({ item })} disabled={!canWrite}>
                Duplicate
              </ContextMenu.Item>
              <ContextMenu.Item onSelect={() => archiveMutation.mutate(item.id)} disabled={!canWrite}>
                Archive
              </ContextMenu.Item>
              <ContextMenu.Item onSelect={() => deleteMutation.mutate(item.id)} disabled={!canWrite}>
                Delete
              </ContextMenu.Item>
            </ContextMenu.Content>
          </ContextMenu.Portal>
        </ContextMenu.Root>
      );
      const afterRow = showAfter ? (
        <Table.Row key={`${item.id}-after-indicator`}>
          <Table.Cell colSpan={20} style={{ padding: 0 }}>
            <div style={{ height: 2, background: "#6366f1" }} />
          </Table.Cell>
        </Table.Row>
      ) : null;
      if (hasChildren && isExpanded) {
        return [beforeRow, row, afterRow, ...renderRows(children, depth + 1)].filter(Boolean);
      }
      return [beforeRow, row, afterRow].filter(Boolean);
    });

  if (!enabled) {
    return (
      <ViewShell title="List View">
        <Text color="gray">Select a scope to load data.</Text>
      </ViewShell>
    );
  }

  return (
    <ViewShell title="List View">
      {selectedIds.length > 0 && (
        <Flex gap="2" mb="4" align="center">
          <Text weight="bold">{selectedIds.length} selected</Text>
          <Button size="1" onClick={bulkArchive} disabled={!canWrite}>
            Archive selected
          </Button>
          <Button size="1" color="red" onClick={bulkDelete} disabled={!canWrite}>
            Delete permanently
          </Button>
          <Button size="1" variant="ghost" onClick={clearSelection}>
            Clear selection
          </Button>
        </Flex>
      )}

      <Flex gap="2" mb="4" align="center">
        <Text size="2" color="gray">
          Tag filter
        </Text>
        <Select.Root value={tagFilter || "all"} onValueChange={(value) => setTagFilter(value === "all" ? "" : value)}>
          <Select.Trigger />
          <Select.Content>
            <Select.Item value="all">All</Select.Item>
            {(tagsQuery.data as { data?: string[] })?.data?.map((tag) => (
              <Select.Item key={tag} value={tag}>
                {tag}
              </Select.Item>
            ))}
          </Select.Content>
        </Select.Root>
      </Flex>

      <Flex align="center" gap="2" mb="3">
        <Flex gap="1" align="center">
          <Button
            size="1"
            variant="soft"
            disabled={!canWrite || !scopeId}
            onClick={() => {
              if (!scopeId) return;
              commitNewTask(String(scopeId), "New task");
            }}
          >
            <PlusIcon /> Add Task
          </Button>
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild>
              <IconButton size="1" variant="soft" aria-label="More add options" disabled={!canWrite}>
                <ChevronDownIcon />
              </IconButton>
            </DropdownMenu.Trigger>
            <DropdownMenu.Content>
              <DropdownMenu.Item onClick={() => scopeId && handleCreateMilestone(String(scopeId))}>
                New Milestone
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Root>
        </Flex>
        <Text weight="bold">Add Items</Text>
        {newTaskError && (
          <Text size="2" color="red">
            {newTaskError}
          </Text>
        )}
      </Flex>

      <Box
        className="mw-section"
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          const parentId = scopeType === "project" ? (scopeId as string | null) : null;
          handleDropOnGroup(parentId, dragState.ids);
          setDragState({ ids: [], targetId: null, position: null });
        }}
      >
        <Flex align="center" justify="between" mb="2">
          <Flex align="center" gap="2">
            <IconButton size="1" variant="ghost" onClick={() => setCollapsedUngrouped((v) => !v)}>
              {collapsedUngrouped ? <ChevronRightIcon /> : <ChevronDownIcon />}
            </IconButton>
            <Text weight="bold">Ungrouped</Text>
          </Flex>
        </Flex>
        {!collapsedUngrouped && (
          <Table.Root className="mw-list-table">
            {renderHeader()}
            <Table.Body>
              {renderRows(ungroupedTasks)}
              <Table.Row>
                <Table.Cell colSpan={20}>
                  <Box
                    onClick={() => {
                      if (!canWrite || !scopeId) return;
                      setNewTaskParentId(String(scopeId));
                    }}
                    style={{ padding: 8, cursor: canWrite ? "text" : "not-allowed" }}
                  >
                    {newTaskParentId === String(scopeId) ? (
                      <TextField.Root
                        autoFocus
                        placeholder="New task title..."
                        value={newTaskTitle}
                        onChange={(event) => setNewTaskTitle(event.target.value)}
                        onBlur={() => {
                          if (ignoreBlurRef.current) {
                            ignoreBlurRef.current = false;
                            return;
                          }
                          commitNewTask(String(scopeId));
                        }}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            event.preventDefault();
                            ignoreBlurRef.current = true;
                            commitNewTask(String(scopeId));
                          }
                          if (event.key === "Escape") {
                            setNewTaskParentId(null);
                            setNewTaskTitle("");
                          }
                        }}
                      />
                    ) : (
                      <Text size="2" color="gray">
                        + Add a task
                      </Text>
                    )}
                  </Box>
                </Table.Cell>
              </Table.Row>
            </Table.Body>
          </Table.Root>
        )}
      </Box>

      {milestoneGroups.map((group) => (
        <Box
          key={group.milestone.id}
          className="mw-section"
          onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => {
            event.preventDefault();
            handleDropOnGroup(group.milestone.id, dragState.ids);
            setDragState({ ids: [], targetId: null, position: null });
          }}
        >
          <Flex align="center" justify="between" mb="2">
            <Flex align="center" gap="2">
              <IconButton
                size="1"
                variant="ghost"
                onClick={() =>
                  setCollapsedMilestones((prev) => ({
                    ...prev,
                    [group.milestone.id]: !prev[group.milestone.id],
                  }))
                }
              >
                {collapsedMilestones[group.milestone.id] ? <ChevronRightIcon /> : <ChevronDownIcon />}
              </IconButton>
              <Text weight="bold">{group.milestone.title}</Text>
            </Flex>
          </Flex>
          {!collapsedMilestones[group.milestone.id] && (
            <Table.Root className="mw-list-table">
              {renderHeader()}
              <Table.Body>
                {renderRows(group.items)}
                <Table.Row>
                  <Table.Cell colSpan={20}>
                    <Box
                      onClick={() => {
                        if (!canWrite) return;
                        setNewTaskParentId(group.milestone.id);
                      }}
                      style={{ padding: 8, cursor: canWrite ? "text" : "not-allowed" }}
                    >
                      {newTaskParentId === group.milestone.id ? (
                      <TextField.Root
                        autoFocus
                        placeholder="New task title..."
                        value={newTaskTitle}
                        onChange={(event) => setNewTaskTitle(event.target.value)}
                        onBlur={() => {
                          if (ignoreBlurRef.current) {
                            ignoreBlurRef.current = false;
                            return;
                          }
                          commitNewTask(group.milestone.id);
                        }}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            event.preventDefault();
                            ignoreBlurRef.current = true;
                            commitNewTask(group.milestone.id);
                          }
                          if (event.key === "Escape") {
                            setNewTaskParentId(null);
                            setNewTaskTitle("");
                            }
                          }}
                        />
                      ) : (
                        <Text size="2" color="gray">
                          + Add a task
                        </Text>
                      )}
                    </Box>
                  </Table.Cell>
                </Table.Row>
              </Table.Body>
            </Table.Root>
          )}
        </Box>
      ))}

      {archivedItems.length > 0 && (
        <Box className="mw-section">
          <Text weight="bold">Archive ({archivedItems.length})</Text>
          <Table.Root mt="2" className="mw-list-table">
            <Table.Body>
              {archivedItems.map((item) => (
                <Table.Row
                  key={item.id}
                  draggable
                  onDragStart={(event) => {
                    setDragState({ ids: [item.id], targetId: null, position: null });
                    event.dataTransfer.effectAllowed = "move";
                    event.dataTransfer.setData("text/plain", item.id);
                  }}
                  onDragEnd={() => setDragState({ ids: [], targetId: null, position: null })}
                >
                  <Table.Cell>{item.title}</Table.Cell>
                  <Table.Cell>
                    <Flex gap="2">
                      <Button
                        size="1"
                        variant="soft"
                        onClick={() => restoreMutation.mutate(item.id)}
                        disabled={!canWrite}
                      >
                        Restore
                      </Button>
                      <Button
                        size="1"
                        color="red"
                        onClick={() => deleteMutation.mutate(item.id)}
                        disabled={!canWrite}
                      >
                        Delete
                      </Button>
                    </Flex>
                  </Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table.Root>
        </Box>
      )}
    </ViewShell>
  );
}
