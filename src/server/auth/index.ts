import "dotenv/config";

export type UserRole = "owner" | "editor" | "viewer";

export type AuthContext = {
  userId: string;
};

const DEFAULT_DEV_USER_ID = "11111111-1111-1111-1111-111111111111";

export function requireAuth(): AuthContext {
  const userId = process.env.DEV_USER_ID ?? DEFAULT_DEV_USER_ID;
  if (!process.env.DEV_USER_ID) {
    console.warn("DEV_USER_ID is not set; falling back to default dev user");
  }
  return { userId };
}
