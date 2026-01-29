"use client";

import React, { createContext, useContext, useMemo, useState } from "react";

export type ScopeType = "project" | "user";
export type ViewName = "dashboard" | "list" | "calendar" | "gantt" | "kanban";

export type ScopeState = {
  scopeType: ScopeType;
  scopeId: string | null;
  view: ViewName;
};

type ScopeContextValue = ScopeState & {
  setScopeType: (scopeType: ScopeType) => void;
  setScopeId: (scopeId: string | null) => void;
  setView: (view: ViewName) => void;
};

const ScopeContext = createContext<ScopeContextValue | undefined>(undefined);

export function ScopeProvider({ children }: { children: React.ReactNode }) {
  const [scopeType, setScopeType] = useState<ScopeType>("project");
  const [scopeId, setScopeId] = useState<string | null>(null);
  const [view, setView] = useState<ViewName>("list");

  const value = useMemo(
    () => ({ scopeType, scopeId, view, setScopeType, setScopeId, setView }),
    [scopeType, scopeId, view],
  );

  return <ScopeContext.Provider value={value}>{children}</ScopeContext.Provider>;
}

export function useScope() {
  const ctx = useContext(ScopeContext);
  if (!ctx) {
    throw new Error("useScope must be used within ScopeProvider");
  }
  return ctx;
}
