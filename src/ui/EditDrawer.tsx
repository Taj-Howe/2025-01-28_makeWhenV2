"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Badge,
  Box,
  Button,
  Flex,
  Select,
  Text,
  TextArea,
  TextField,
} from "@radix-ui/themes";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useScope } from "@/ui/ScopeContext";
import { useDrawer } from "@/ui/DrawerContext";
import { runOp, runQuery } from "@/ui/serverApi";

type ItemRow = Record<string, unknown> & {
  id: string;
  title: string;
  type: "project" | "milestone" | "task";
  parent_id: string | null;
  status: string;
  priority: number;
  due_at: number | null;
  estimate_minutes: number;
  estimate_mode: string;
  health: string;
  health_mode: string;
  notes: string | null;
  assignee_user_id: string | null;
  schedule_start_at: number | null;
  blocked_by?: Array<Record<string, unknown>>;
  blockers?: Array<Record<string, unknown>>;
  tags?: string[];
};

type UserRow = { user_id: string; display_name: string };
type SettingsRow = {
  auto_archive_on_complete: boolean;
  capacity_minutes_per_day: number | null;
  theme_json: unknown;
  css_snippets: string | null;
};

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
const HEALTH_MODE_OPTIONS = ["auto", "manual"];
const ESTIMATE_MODE_OPTIONS = ["manual", "rollup"];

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

export function EditDrawer() {
  const { scopeType, scopeId, setScopeId, setScopeType } = useScope();
  const { state, setOpen } = useDrawer();
  const queryClient = useQueryClient();

  const listQuery = useQuery({
    queryKey: ["list_view", scopeType, scopeId],
    queryFn: () =>
      runQuery({
        name: "list_view",
        params: scopeType === "project" ? { scope: "project", project_id: scopeId } : { scope: "user", user_id: scopeId },
      }),
    enabled: state.mode === "edit-item" && Boolean(scopeId),
  });

  const usersQuery = useQuery({
    queryKey: ["users_list"],
    queryFn: () => runQuery({ name: "users_list", params: {} }),
  });

  const settingsQuery = useQuery({
    queryKey: ["settings.get"],
    queryFn: () => runQuery({ name: "settings.get", params: {} }),
    enabled: state.mode === "settings",
  });

  const tagsQuery = useQuery({
    queryKey: ["tags.list"],
    queryFn: () => runQuery({ name: "tags.list", params: {} }),
    enabled: state.mode === "edit-item",
  });

  const items = (listQuery.data as { data?: { items?: ItemRow[] } })?.data?.items ?? [];
  const selectedItem = items.find((item) => item.id === state.itemId) ?? null;
  const users = (usersQuery.data as { data?: UserRow[] })?.data ?? [];

  const [projectTitle, setProjectTitle] = useState("");
  const [autoArchive, setAutoArchive] = useState(false);
  const [capacityPerDay, setCapacityPerDay] = useState("");
  const [themeJson, setThemeJson] = useState("");
  const [cssSnippets, setCssSnippets] = useState("");
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [status, setStatus] = useState("backlog");
  const [priority, setPriority] = useState("0");
  const [dueAt, setDueAt] = useState("");
  const [estimateMinutes, setEstimateMinutes] = useState("0");
  const [estimateMode, setEstimateMode] = useState("manual");
  const [health, setHealth] = useState("unknown");
  const [healthMode, setHealthMode] = useState("auto");
  const [notes, setNotes] = useState("");
  const [assigneeUserId, setAssigneeUserId] = useState<string>("unassigned");
  const [parentId, setParentId] = useState<string>("none");
  const [startAt, setStartAt] = useState("");
  const [dependsOnId, setDependsOnId] = useState("");
  const [depType, setDepType] = useState("FS");
  const [lagMinutes, setLagMinutes] = useState("0");
  const [blockerText, setBlockerText] = useState("");
  const [tagInput, setTagInput] = useState("");

  useEffect(() => {
    if (state.mode === "create-project") {
      setProjectTitle("");
      return;
    }
    if (state.mode === "settings") {
      const settings = (settingsQuery.data as { data?: SettingsRow })?.data;
      setAutoArchive(settings?.auto_archive_on_complete ?? false);
      setCapacityPerDay(
        settings?.capacity_minutes_per_day != null ? String(settings.capacity_minutes_per_day) : "",
      );
      setThemeJson(settings?.theme_json ? JSON.stringify(settings.theme_json, null, 2) : "");
      setCssSnippets(settings?.css_snippets ?? "");
      setSettingsError(null);
      return;
    }
    if (!selectedItem) {
      return;
    }
    setTitle(selectedItem.title ?? "");
    setStatus(selectedItem.status ?? "backlog");
    setPriority(String(selectedItem.priority ?? 0));
    setDueAt(formatDateInput(selectedItem.due_at ?? null));
    setEstimateMinutes(String(selectedItem.estimate_minutes ?? 0));
    setEstimateMode(selectedItem.estimate_mode ?? "manual");
    setHealth(selectedItem.health ?? "unknown");
    setHealthMode(selectedItem.health_mode ?? "auto");
    setNotes(selectedItem.notes ?? "");
    setAssigneeUserId(selectedItem.assignee_user_id ?? "unassigned");
    setParentId(selectedItem.parent_id ?? "none");
    setStartAt(formatDateInput(selectedItem.schedule_start_at ?? null));
  }, [selectedItem, state.mode]);

  const parentOptions = useMemo(() => {
    if (scopeType !== "project") return [];
    return items.filter((item) => item.id !== selectedItem?.id);
  }, [items, scopeType, selectedItem]);

  if (state.mode === "create-project") {
    return (
      <Box>
        <Text size="2" color="gray" mb="3">
          Create a new project and set it as the active scope.
        </Text>
        <TextField.Root
          placeholder="Project title"
          value={projectTitle}
          onChange={(event) => setProjectTitle(event.target.value)}
        />
        <Flex gap="2" mt="3">
          <Button
            onClick={async () => {
              if (!projectTitle.trim()) return;
              const result = await runOp({ name: "project.create", payload: { title: projectTitle.trim() } });
              if (!result.ok) return;
              const projectId = (result.result as { project_id: string }).project_id;
              queryClient.invalidateQueries({ queryKey: ["projects_list"] });
              setScopeType("project");
              setScopeId(projectId);
              setOpen(false);
            }}
          >
            Create project
          </Button>
          <Button variant="soft" onClick={() => setOpen(false)}>
            Cancel
          </Button>
        </Flex>
      </Box>
    );
  }

  if (state.mode === "settings") {
    return (
      <Box>
        <Flex direction="column" gap="3">
          <Flex align="center" gap="2">
            <Button
              variant={autoArchive ? "solid" : "soft"}
              onClick={() => setAutoArchive((value) => !value)}
            >
              Auto-archive on complete: {autoArchive ? "On" : "Off"}
            </Button>
          </Flex>

          <Box>
            <Text size="2" color="gray">
              Capacity (minutes per day)
            </Text>
            <TextField.Root
              type="number"
              value={capacityPerDay}
              onChange={(event) => setCapacityPerDay(event.target.value)}
            />
          </Box>

          <Box>
            <Text size="2" color="gray">
              Theme JSON
            </Text>
            <TextArea
              value={themeJson}
              onChange={(event) => setThemeJson(event.target.value)}
              rows={6}
            />
          </Box>

          <Box>
            <Text size="2" color="gray">
              Custom CSS Snippets
            </Text>
            <TextArea
              value={cssSnippets}
              onChange={(event) => setCssSnippets(event.target.value)}
              rows={4}
            />
          </Box>

          {settingsError && (
            <Text size="2" color="red">
              {settingsError}
            </Text>
          )}

          <Flex gap="2">
            <Button
              onClick={async () => {
                const capacity = capacityPerDay.trim() ? Number(capacityPerDay) : null;
                let themePayload: unknown = null;
                if (themeJson.trim()) {
                  try {
                    themePayload = JSON.parse(themeJson);
                  } catch (error) {
                    setSettingsError("Theme JSON is invalid.");
                    return;
                  }
                }
                setSettingsError(null);
                await runOp({
                  name: "settings.update",
                  payload: {
                    auto_archive_on_complete: autoArchive,
                    capacity_minutes_per_day: Number.isNaN(capacity as number) ? null : capacity,
                    theme_json: themePayload,
                    css_snippets: cssSnippets.trim() ? cssSnippets : null,
                  },
                });
                queryClient.invalidateQueries({ queryKey: ["settings.get"] });
                setOpen(false);
              }}
            >
              Save settings
            </Button>
            <Button variant="soft" onClick={() => setOpen(false)}>
              Cancel
            </Button>
          </Flex>
        </Flex>
      </Box>
    );
  }

  if (!selectedItem) {
    return (
      <Box>
        <Text size="2" color="gray">
          Select an item to edit.
        </Text>
      </Box>
    );
  }

  const canWrite = scopeType === "project" && Boolean(scopeId);

  const handleSave = async () => {
    if (!canWrite) return;
    const parsedPriority = Number(priority);
    const parsedEstimate = Number(estimateMinutes);
    const parsedDue = parseDateInput(dueAt);
    const parsedStart = parseDateInput(startAt);

    await runOp({
      name: "item.update",
      payload: {
        project_id: scopeId,
        item_id: selectedItem.id,
        title: title.trim(),
        priority: Number.isNaN(parsedPriority) ? 0 : parsedPriority,
        due_at: parsedDue,
        estimate_minutes: Number.isNaN(parsedEstimate) ? 0 : parsedEstimate,
        estimate_mode: estimateMode,
        health,
        health_mode: healthMode,
        notes: notes.trim() ? notes : null,
        assignee_user_id: assigneeUserId === "unassigned" ? null : assigneeUserId,
        parent_id: parentId === "none" ? null : parentId,
      },
    });

    if (status !== selectedItem.status) {
      await runOp({
        name: "item.status.set",
        payload: {
          project_id: scopeId,
          item_id: selectedItem.id,
          status,
        },
      });
    }

    if (parsedStart) {
      await runOp({
        name: "scheduled_block.upsert",
        payload: {
          project_id: scopeId,
          item_id: selectedItem.id,
          start_at: parsedStart,
          duration_minutes: Number.isNaN(parsedEstimate) ? selectedItem.estimate_minutes : parsedEstimate,
        },
      });
    } else if (selectedItem.schedule_start_at != null) {
      await runOp({
        name: "scheduled_block.delete",
        payload: { project_id: scopeId, item_id: selectedItem.id },
      });
    }

    queryClient.invalidateQueries({ queryKey: ["list_view", scopeType, scopeId] });
    queryClient.invalidateQueries({ queryKey: ["calendar_view", scopeType, scopeId] });
    setOpen(false);
  };

  return (
    <Box>
      <Flex align="center" justify="between" mb="2">
        <Text weight="bold">{selectedItem.title}</Text>
        <Badge color="gray">{selectedItem.type}</Badge>
      </Flex>

      <Flex direction="column" gap="3">
        <Box>
          <Text size="2" color="gray">
            Title
          </Text>
          <TextField.Root value={title} onChange={(event) => setTitle(event.target.value)} />
        </Box>

        <Flex gap="3">
          <Box style={{ flex: 1 }}>
            <Text size="2" color="gray">
              Status
            </Text>
            <Select.Root value={status} onValueChange={setStatus}>
              <Select.Trigger />
              <Select.Content>
                {STATUS_OPTIONS.map((value) => (
                  <Select.Item key={value} value={value}>
                    {value}
                  </Select.Item>
                ))}
              </Select.Content>
            </Select.Root>
          </Box>
          <Box style={{ flex: 1 }}>
            <Text size="2" color="gray">
              Priority
            </Text>
            <TextField.Root
              type="number"
              value={priority}
              onChange={(event) => setPriority(event.target.value)}
            />
          </Box>
        </Flex>

        <Flex gap="3">
          <Box style={{ flex: 1 }}>
            <Text size="2" color="gray">
              Due
            </Text>
            <TextField.Root
              type="datetime-local"
              value={dueAt}
              onChange={(event) => setDueAt(event.target.value)}
            />
          </Box>
          <Box style={{ flex: 1 }}>
            <Text size="2" color="gray">
              Estimate (minutes)
            </Text>
            <TextField.Root
              type="number"
              value={estimateMinutes}
              onChange={(event) => setEstimateMinutes(event.target.value)}
            />
          </Box>
        </Flex>

        <Flex gap="3">
          <Box style={{ flex: 1 }}>
            <Text size="2" color="gray">
              Health
            </Text>
            <Select.Root value={health} onValueChange={setHealth}>
              <Select.Trigger />
              <Select.Content>
                {HEALTH_OPTIONS.map((value) => (
                  <Select.Item key={value} value={value}>
                    {value}
                  </Select.Item>
                ))}
              </Select.Content>
            </Select.Root>
          </Box>
          <Box style={{ flex: 1 }}>
            <Text size="2" color="gray">
              Estimate Mode
            </Text>
            <Select.Root value={estimateMode} onValueChange={setEstimateMode}>
              <Select.Trigger />
              <Select.Content>
                {ESTIMATE_MODE_OPTIONS.map((value) => (
                  <Select.Item key={value} value={value}>
                    {value}
                  </Select.Item>
                ))}
              </Select.Content>
            </Select.Root>
          </Box>
        </Flex>

        <Flex gap="3">
          <Box style={{ flex: 1 }}>
            <Text size="2" color="gray">
              Health Mode
            </Text>
            <Select.Root value={healthMode} onValueChange={setHealthMode}>
              <Select.Trigger />
              <Select.Content>
                {HEALTH_MODE_OPTIONS.map((value) => (
                  <Select.Item key={value} value={value}>
                    {value}
                  </Select.Item>
                ))}
              </Select.Content>
            </Select.Root>
          </Box>
        </Flex>

        <Box>
          <Text size="2" color="gray">
            Assignee
          </Text>
          <Select.Root value={assigneeUserId ?? "unassigned"} onValueChange={setAssigneeUserId}>
            <Select.Trigger />
            <Select.Content>
              <Select.Item value="unassigned">Unassigned</Select.Item>
              {users.map((user) => (
                <Select.Item key={user.user_id} value={user.user_id}>
                  {user.display_name ?? user.user_id}
                </Select.Item>
              ))}
            </Select.Content>
          </Select.Root>
        </Box>

        <Box>
          <Text size="2" color="gray">
            Parent
          </Text>
          <Select.Root
            value={parentId}
            onValueChange={setParentId}
            disabled={scopeType !== "project"}
          >
            <Select.Trigger />
            <Select.Content>
              <Select.Item value="none">No parent</Select.Item>
              {parentOptions.map((item) => (
                <Select.Item key={item.id} value={item.id}>
                  {item.title} ({item.type})
                </Select.Item>
              ))}
            </Select.Content>
          </Select.Root>
        </Box>

        <Box>
          <Text size="2" color="gray">
            Dependencies
          </Text>
          <Flex direction="column" gap="2" mb="2">
            {(selectedItem.blocked_by ?? []).map((dep) => (
              <Flex key={String(dep.item_id)} gap="2" align="center">
                <Text size="2">{String(dep.title ?? dep.item_id)}</Text>
                <Badge color="gray">{String(dep.type)}</Badge>
                <Badge color="blue">lag {String(dep.lag_minutes)}</Badge>
                <Badge color={dep.status === "met" ? "green" : "red"}>{String(dep.status)}</Badge>
                <Button
                  size="1"
                  variant="ghost"
                  onClick={async () => {
                    if (!canWrite) return;
                    await runOp({
                      name: "dependency.remove",
                      payload: {
                        project_id: scopeId,
                        item_id: selectedItem.id,
                        depends_on_id: String(dep.item_id),
                      },
                    });
                    queryClient.invalidateQueries({ queryKey: ["list_view", scopeType, scopeId] });
                  }}
                >
                  Remove
                </Button>
              </Flex>
            ))}
          </Flex>
          <Flex gap="2" align="center">
            <TextField.Root
              size="2"
              placeholder="Depends on item id"
              value={dependsOnId}
              onChange={(event) => setDependsOnId(event.target.value)}
            />
            <Select.Root value={depType} onValueChange={setDepType}>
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
            />
            <Button
              size="2"
              variant="soft"
              onClick={async () => {
                if (!canWrite || !dependsOnId) return;
                const lag = Number(lagMinutes);
                await runOp({
                  name: "dependency.add",
                  payload: {
                    project_id: scopeId,
                    item_id: selectedItem.id,
                    depends_on_id: dependsOnId,
                    type: depType,
                    lag_minutes: Number.isNaN(lag) ? 0 : lag,
                  },
                });
                setDependsOnId("");
                queryClient.invalidateQueries({ queryKey: ["list_view", scopeType, scopeId] });
              }}
            >
              Add
            </Button>
          </Flex>
        </Box>

        <Box>
          <Text size="2" color="gray">
            Blockers
          </Text>
          <Flex direction="column" gap="2" mb="2">
            {(selectedItem.blockers ?? []).map((blocker) => (
              <Flex key={String(blocker.blocker_id)} gap="2" align="center">
                <Text size="2">{String(blocker.text)}</Text>
                <Badge color={blocker.cleared_at ? "green" : "red"}>
                  {blocker.cleared_at ? "cleared" : "active"}
                </Badge>
                {!blocker.cleared_at && (
                  <Button
                    size="1"
                    variant="ghost"
                    onClick={async () => {
                      if (!canWrite) return;
                      await runOp({
                        name: "blocker.clear",
                        payload: { project_id: scopeId, blocker_id: String(blocker.blocker_id) },
                      });
                      queryClient.invalidateQueries({ queryKey: ["list_view", scopeType, scopeId] });
                    }}
                  >
                    Clear
                  </Button>
                )}
              </Flex>
            ))}
          </Flex>
          <Flex gap="2" align="center">
            <TextField.Root
              placeholder="Add blocker"
              value={blockerText}
              onChange={(event) => setBlockerText(event.target.value)}
            />
            <Button
              size="2"
              variant="soft"
              onClick={async () => {
                if (!canWrite || !blockerText.trim()) return;
                await runOp({
                  name: "blocker.add",
                  payload: { project_id: scopeId, item_id: selectedItem.id, text: blockerText.trim() },
                });
                setBlockerText("");
                queryClient.invalidateQueries({ queryKey: ["list_view", scopeType, scopeId] });
              }}
            >
              Add
            </Button>
          </Flex>
        </Box>

        <Box>
          <Text size="2" color="gray">
            Tags
          </Text>
          <Flex gap="2" wrap="wrap" mb="2">
            {(selectedItem.tags ?? []).map((tag) => (
              <Badge key={tag} color="blue">
                {tag}
                <Button
                  size="1"
                  variant="ghost"
                  onClick={async () => {
                    if (!canWrite) return;
                    await runOp({
                      name: "tag.remove",
                      payload: { project_id: scopeId, item_id: selectedItem.id, tag },
                    });
                    queryClient.invalidateQueries({ queryKey: ["list_view", scopeType, scopeId] });
                    queryClient.invalidateQueries({ queryKey: ["tags.list"] });
                  }}
                >
                  ×
                </Button>
              </Badge>
            ))}
            {selectedItem.tags?.length === 0 && (
              <Text size="1" color="gray">
                No tags
              </Text>
            )}
          </Flex>
          <Flex gap="2" align="center">
            <TextField.Root
              placeholder="Add tag"
              value={tagInput}
              onChange={(event) => setTagInput(event.target.value)}
            />
            <Button
              size="2"
              variant="soft"
              onClick={async () => {
                if (!canWrite || !tagInput.trim()) return;
                await runOp({
                  name: "tag.add",
                  payload: { project_id: scopeId, item_id: selectedItem.id, tag: tagInput.trim() },
                });
                setTagInput("");
                queryClient.invalidateQueries({ queryKey: ["list_view", scopeType, scopeId] });
                queryClient.invalidateQueries({ queryKey: ["tags.list"] });
              }}
            >
              Add
            </Button>
          </Flex>
          <Flex gap="1" wrap="wrap" mt="2">
            {(tagsQuery.data as { data?: string[] })?.data?.slice(0, 10).map((tag) => (
              <Button
                key={`suggest-${tag}`}
                size="1"
                variant="soft"
                onClick={() => setTagInput(tag)}
              >
                {tag}
              </Button>
            ))}
          </Flex>
        </Box>

        <Box>
          <Text size="2" color="gray">
            Scheduled start
          </Text>
          <TextField.Root
            type="datetime-local"
            value={startAt}
            onChange={(event) => setStartAt(event.target.value)}
          />
        </Box>

        <Box>
          <Text size="2" color="gray">
            Notes
          </Text>
          <TextArea value={notes} onChange={(event) => setNotes(event.target.value)} />
        </Box>

        <Flex gap="2" mt="2">
          <Button onClick={handleSave} disabled={!canWrite}>
            Save
          </Button>
          <Button
            variant="soft"
            onClick={async () => {
              if (!canWrite) return;
              await runOp({
                name: "item.archive",
                payload: { project_id: scopeId, item_id: selectedItem.id },
              });
              queryClient.invalidateQueries({ queryKey: ["list_view", scopeType, scopeId] });
              setOpen(false);
            }}
          >
            Archive
          </Button>
          <Button
            variant="ghost"
            color="red"
            onClick={async () => {
              if (!canWrite) return;
              await runOp({
                name: "item.delete",
                payload: { project_id: scopeId, item_id: selectedItem.id },
              });
              queryClient.invalidateQueries({ queryKey: ["list_view", scopeType, scopeId] });
              setOpen(false);
            }}
          >
            Delete
          </Button>
        </Flex>
      </Flex>
    </Box>
  );
}
