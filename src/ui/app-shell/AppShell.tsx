import { Box, Container } from "@radix-ui/themes";

export function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <Container size="4" px="4" py="5">
      <Box>{children}</Box>
    </Container>
  );
}
