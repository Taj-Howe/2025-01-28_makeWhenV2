import { AppShell } from "@/ui/AppShell";
import { QueryProvider } from "@/ui/queryClient";
import { ScopeProvider } from "@/ui/ScopeContext";

export default function HomePage() {
  return (
    <QueryProvider>
      <ScopeProvider>
        <AppShell />
      </ScopeProvider>
    </QueryProvider>
  );
}
