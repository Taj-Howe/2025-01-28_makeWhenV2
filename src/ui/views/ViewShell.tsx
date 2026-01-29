"use client";

import { Badge, Box, Button, Flex, Text } from "@radix-ui/themes";
import { useScope } from "@/ui/ScopeContext";
import { useDrawer } from "@/ui/DrawerContext";

export function ViewShell({ title, children }: { title: string; children: React.ReactNode }) {
  const { scopeType, scopeId } = useScope();
  const { openDrawer } = useDrawer();
  return (
    <Box>
      <Flex align="center" justify="between" mb="4">
        <Text weight="bold">{title}</Text>
        <Flex gap="2" align="center">
          <Badge color="gray">{scopeType}</Badge>
          <Badge color="blue">{scopeId ?? "none"}</Badge>
          <Button variant="soft" size="1" onClick={openDrawer}>
            Open Edit Panel
          </Button>
        </Flex>
      </Flex>
      {children}
    </Box>
  );
}
