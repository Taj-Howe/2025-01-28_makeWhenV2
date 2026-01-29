"use client";

import React, { createContext, useContext, useMemo, useState } from "react";

export type DrawerMode = "edit-item" | "create-project" | "settings";

type DrawerState = {
  mode: DrawerMode;
  itemId: string | null;
};

type DrawerContextValue = {
  open: boolean;
  setOpen: (open: boolean) => void;
  state: DrawerState;
  setState: (state: DrawerState) => void;
  openDrawer: (next?: Partial<DrawerState>) => void;
};

const DrawerContext = createContext<DrawerContextValue | undefined>(undefined);

export function DrawerProvider({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<DrawerState>({
    mode: "edit-item",
    itemId: null,
  });
  const value = useMemo(
    () => ({
      open,
      setOpen,
      state,
      setState,
      openDrawer: (next?: Partial<DrawerState>) => {
        if (next) {
          setState((prev) => ({ ...prev, ...next }));
        }
        setOpen(true);
      },
    }),
    [open, state],
  );
  return <DrawerContext.Provider value={value}>{children}</DrawerContext.Provider>;
}

export function useDrawer() {
  const ctx = useContext(DrawerContext);
  if (!ctx) {
    throw new Error("useDrawer must be used within DrawerProvider");
  }
  return ctx;
}
