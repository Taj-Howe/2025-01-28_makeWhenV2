import type { Metadata } from "next";
import { Theme } from "@radix-ui/themes";
import "./globals.css";

export const metadata: Metadata = {
  title: "MakeWhen",
  description: "Schedule-driven project management",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Theme appearance="light" accentColor="indigo" grayColor="sand" radius="medium">
          {children}
        </Theme>
      </body>
    </html>
  );
}
