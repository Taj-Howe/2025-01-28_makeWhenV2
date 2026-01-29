"use client";

import { useEffect, useState } from "react";
import {
  Box,
  Button,
  Flex,
  Heading,
  IconButton,
  Select,
  Tabs,
  Text,
  TextField,
} from "@radix-ui/themes";
import { PlusIcon } from "@radix-ui/react-icons";
import { Dialog } from "@radix-ui/themes";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useScope } from "@/ui/ScopeContext";
import { DrawerProvider, useDrawer } from "@/ui/DrawerContext";
import { runOp, runQuery } from "@/ui/serverApi";
import { CalendarView } from "@/ui/views/CalendarView";
import { DashboardView } from "@/ui/views/DashboardView";
import { GanttView } from "@/ui/views/GanttView";
import { KanbanView } from "@/ui/views/KanbanView";
import { ListView } from "@/ui/views/ListView";
import { EditDrawer } from "@/ui/EditDrawer";
import { useSseInvalidation } from "@/ui/useSseInvalidation";

function AppShellInner() {
  const { scopeType, scopeId, setScopeId, setScopeType, view, setView } = useScope();
  useSseInvalidation();
  const { open, setOpen, openDrawer, state } = useDrawer();
  const queryClient = useQueryClient();
  const [newMemberId, setNewMemberId] = useState("");
  const [newMemberRole, setNewMemberRole] = useState("viewer");
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const missing = [
    ["DashboardView", DashboardView],
    ["ListView", ListView],
    ["CalendarView", CalendarView],
    ["GanttView", GanttView],
    ["KanbanView", KanbanView],
  ].filter(([, component]) => typeof component !== "function");

  if (!Tabs?.Root || !Dialog?.Root || missing.length > 0) {
    return (
      <div style={{ padding: 16 }}>
        <h2>UI bootstrap error</h2>
        <pre>{JSON.stringify({ missingViews: missing.map(([name]) => name), tabs: !!Tabs?.Root, dialog: !!Dialog?.Root }, null, 2)}</pre>
      </div>
    );
  }

  const projectsQuery = useQuery({
    queryKey: ["projects_list"],
    queryFn: () => runQuery({ name: "projects_list", params: {} }),
  });

  const usersQuery = useQuery({
    queryKey: ["users_list"],
    queryFn: () => runQuery({ name: "users_list", params: {} }),
  });

  const membersQuery = useQuery({
    queryKey: ["project.members", scopeId],
    queryFn: () =>
      runQuery({
        name: "project.members",
        params: { project_id: scopeId },
      }),
    enabled: scopeType === "project" && Boolean(scopeId),
  });

  const addMember = useMutation({
    mutationFn: (payload: { user_id: string; role: string }) =>
      runOp({
        name: "project.member.add",
        payload: { project_id: scopeId, user_id: payload.user_id, role: payload.role },
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["project.members", scopeId] });
    },
  });

  const removeMember = useMutation({
    mutationFn: (payload: { user_id: string }) =>
      runOp({
        name: "project.member.remove",
        payload: { project_id: scopeId, user_id: payload.user_id },
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["project.members", scopeId] });
    },
  });

  const updateMemberRole = useMutation({
    mutationFn: (payload: { user_id: string; role: string }) =>
      runOp({
        name: "project.member.updateRole",
        payload: { project_id: scopeId, user_id: payload.user_id, role: payload.role },
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["project.members", scopeId] });
    },
  });

  return (
    <div className="mw-app">
      <aside className="mw-sidebar">
        <Heading size="4" mb="4">
          MakeWhen
        </Heading>
        <Box className="mw-section">
          <Flex align="center" justify="between" mb="2">
            <Text weight="bold">Projects</Text>
            <IconButton
              size="1"
              variant="soft"
              aria-label="Create project"
              onClick={() => openDrawer({ mode: "create-project", itemId: null })}
            >
              <PlusIcon />
            </IconButton>
          </Flex>
          <div className="mw-list">
            {(projectsQuery.data?.data ?? []).map((project: { id: string; title: string }) => (
              <Button
                key={project.id}
                variant={scopeType === "project" && scopeId === project.id ? "solid" : "soft"}
                onClick={() => {
                  setScopeType("project");
                  setScopeId(project.id);
                }}
              >
                {project.title}
              </Button>
            ))}
          </div>
        </Box>
        <Box className="mw-separator" />
        <Box className="mw-section">
          <Text weight="bold">Users</Text>
          <div className="mw-list">
            {(usersQuery.data?.data ?? []).map((user: { user_id: string; display_name: string }) => (
              <Button
                key={user.user_id}
                variant={scopeType === "user" && scopeId === user.user_id ? "solid" : "soft"}
                onClick={() => {
                  setScopeType("user");
                  setScopeId(user.user_id);
                }}
              >
                {user.display_name}
              </Button>
            ))}
          </div>
        </Box>
        <Box className="mw-separator" />
        {scopeType === "project" && scopeId && (
          <Box className="mw-section">
            <Text weight="bold">Members</Text>
            <Flex direction="column" gap="2" mt="2">
              {(membersQuery.data?.data ?? []).map((member: { user_id: string; display_name: string; role: string }) => (
                <Flex key={member.user_id} align="center" gap="2">
                  <Text size="2">{member.display_name}</Text>
                  <Select.Root
                    value={member.role}
                    onValueChange={(value) => updateMemberRole.mutate({ user_id: member.user_id, role: value })}
                  >
                    <Select.Trigger />
                    <Select.Content>
                      {["owner", "editor", "viewer"].map((role) => (
                        <Select.Item key={role} value={role}>
                          {role}
                        </Select.Item>
                      ))}
                    </Select.Content>
                  </Select.Root>
                  <Button
                    size="1"
                    variant="ghost"
                    color="red"
                    onClick={() => removeMember.mutate({ user_id: member.user_id })}
                  >
                    Remove
                  </Button>
                </Flex>
              ))}
            </Flex>
            <Flex gap="2" mt="3" align="center">
              <TextField.Root
                size="1"
                placeholder="User ID"
                value={newMemberId}
                onChange={(event) => setNewMemberId(event.target.value)}
              />
              <Select.Root value={newMemberRole} onValueChange={setNewMemberRole}>
                <Select.Trigger />
                <Select.Content>
                  {["owner", "editor", "viewer"].map((role) => (
                    <Select.Item key={role} value={role}>
                      {role}
                    </Select.Item>
                  ))}
                </Select.Content>
              </Select.Root>
              <Button
                size="1"
                variant="soft"
                onClick={() => {
                  if (!newMemberId.trim()) return;
                  addMember.mutate({ user_id: newMemberId.trim(), role: newMemberRole });
                  setNewMemberId("");
                }}
              >
                Add
              </Button>
            </Flex>
          </Box>
        )}
        <Box className="mw-separator" />
        <Box>
          <Text weight="bold">Manual Scope</Text>
          <Flex gap="2" mt="2">
            <Button
              variant={scopeType === "project" ? "solid" : "soft"}
              onClick={() => setScopeType("project")}
            >
              Project
            </Button>
            <Button
              variant={scopeType === "user" ? "solid" : "soft"}
              onClick={() => setScopeType("user")}
            >
              User
            </Button>
          </Flex>
          <TextField.Root
            mt="2"
            placeholder="Paste ID"
            value={scopeId ?? ""}
            onChange={(event) => setScopeId(event.target.value || null)}
          />
        </Box>
        <Box className="mw-separator" />
        <Box className="mw-section">
          <Button variant="soft" onClick={() => openDrawer({ mode: "settings", itemId: null })}>
            Settings
          </Button>
        </Box>
      </aside>

      <main className="mw-main">
        <div className="mw-topbar">
          {mounted ? (
            <Tabs.Root value={view} onValueChange={(value) => setView(value as typeof view)}>
              <Tabs.List>
                <Tabs.Trigger value="dashboard">Dashboard</Tabs.Trigger>
                <Tabs.Trigger value="list">List</Tabs.Trigger>
                <Tabs.Trigger value="calendar">Calendar</Tabs.Trigger>
                <Tabs.Trigger value="gantt">Gantt</Tabs.Trigger>
                <Tabs.Trigger value="kanban">Kanban</Tabs.Trigger>
              </Tabs.List>
            </Tabs.Root>
          ) : (
            <Flex gap="2">
              {["dashboard", "list", "calendar", "gantt", "kanban"].map((value) => (
                <Button
                  key={value}
                  size="1"
                  variant={view === value ? "solid" : "soft"}
                  onClick={() => setView(value as typeof view)}
                >
                  {value}
                </Button>
              ))}
            </Flex>
          )}
        </div>

        <div className="mw-content">
          <div className="mw-view">
            {view === "dashboard" && <DashboardView />}
            {view === "list" && <ListView />}
            {view === "calendar" && <CalendarView />}
            {view === "gantt" && <GanttView />}
            {view === "kanban" && <KanbanView />}
          </div>

          <Dialog.Root open={open} onOpenChange={setOpen}>
            <Dialog.Content className="mw-drawer">
              <Dialog.Title>
                {state.mode === "create-project"
                  ? "Create Project"
                  : state.mode === "settings"
                    ? "Settings"
                    : "Edit Item"}
              </Dialog.Title>
              <Dialog.Description size="2" color="gray" mb="3">
                {state.mode === "create-project"
                  ? "Create a new project."
                  : state.mode === "settings"
                    ? "User preferences and theme."
                    : "Edit the selected item."}
              </Dialog.Description>
              <EditDrawer />
            </Dialog.Content>
          </Dialog.Root>
        </div>
      </main>
    </div>
  );
}

export function AppShell() {
  return (
    <DrawerProvider>
      <AppShellInner />
    </DrawerProvider>
  );
}
