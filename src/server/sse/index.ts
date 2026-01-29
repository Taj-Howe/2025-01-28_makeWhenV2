export type InvalidationEvent = {
  scope: "project" | "user";
  scopeId: string;
  kind: string;
};

type Listener = (event: InvalidationEvent) => void;

const listeners = new Set<Listener>();

export function publishInvalidation(event: InvalidationEvent): void {
  for (const listener of listeners) {
    listener(event);
  }
}

export function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
