"use client";

import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useScope } from "@/ui/ScopeContext";

export function useSseInvalidation() {
  const queryClient = useQueryClient();
  const { scopeType, scopeId } = useScope();

  useEffect(() => {
    let source: EventSource | null = null;
    let retryMs = 1000;
    let closed = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const onMessage = (event: MessageEvent) => {
      try {
        const data = JSON.parse(event.data);
        if (!data || !data.scope) {
          return;
        }
        if (data.scope === scopeType && data.scopeId === scopeId) {
          queryClient.invalidateQueries();
        }
        if (data.scope === "user" && scopeType === "user" && data.scopeId === scopeId) {
          queryClient.invalidateQueries();
        }
      } catch (error) {
        console.warn("SSE parse error", error);
      }
    };

    const connect = () => {
      if (closed) return;
      source = new EventSource("/api/sse");
      source.addEventListener("message", onMessage);
      source.onerror = () => {
        source?.close();
        source = null;
        if (closed) return;
        if (retryTimer) clearTimeout(retryTimer);
        retryTimer = setTimeout(connect, retryMs);
        retryMs = Math.min(retryMs * 2, 30000);
      };
      source.onopen = () => {
        retryMs = 1000;
      };
    };

    connect();

    return () => {
      closed = true;
      if (retryTimer) clearTimeout(retryTimer);
      if (source) {
        source.removeEventListener("message", onMessage);
        source.close();
      }
    };
  }, [queryClient, scopeId, scopeType]);
}
