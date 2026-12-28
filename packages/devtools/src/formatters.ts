export interface DevtoolsMessageLike {
  readonly type: string;
  readonly key?: string;
  readonly resourceKey?: string | number;
}

export interface DevtoolsDeadLetterDisplayInput {
  readonly status?: string;
  readonly error: string | null;
  readonly httpStatus?: number | null;
  readonly httpMessage?: string | null;
}

export interface DevtoolsDeadLetterDisplay {
  readonly label: string;
  readonly summary: string;
  readonly isHttpError: boolean;
}

const MESSAGE_TYPE_LABELS: Readonly<Record<string, string>> = {
  update: "Updated",
  clear: "Cleared",
  clearAll: "Reset all",
  startLoading: "Loading",
  stopLoading: "Loaded",
  startRefreshing: "Refreshing",
  updateKeyedOne: "Set item",
  clearKeyedOne: "Removed item",
  startKeyedLoading: "Loading item",
  startKeyedRefreshing: "Refreshing item",
  ensureKeyedSlot: "Init item",
};

/** Returns a human-readable label for a store message type. */
export function formatMessageTypeLabel(type: string): string {
  return MESSAGE_TYPE_LABELS[type] ?? type;
}

/** Formats a message's target slot and optional keyed resource ID. */
export function formatMessageTarget(message: DevtoolsMessageLike | null): string {
  if (!message) {
    return "Initial snapshot";
  }
  if (!message.key) {
    return "All slots";
  }
  return message.resourceKey !== undefined
    ? `${message.key}[${String(message.resourceKey)}]`
    : message.key;
}

/** Formats a store message as a Redux DevTools-style action name. */
export function formatActionName(
  storeName: string,
  message: DevtoolsMessageLike | null
): string {
  if (!message) {
    return `[${storeName}] @@INIT`;
  }
  const target = formatMessageTarget(message);
  return `[${storeName}] ${message.type}: ${target}`;
}

/** Formats dead-letter error metadata into a concise UI display model. */
export function formatDeadLetterDisplay(
  input: DevtoolsDeadLetterDisplayInput
): DevtoolsDeadLetterDisplay {
  if (typeof input.httpStatus === "number") {
    const label = `HTTP ${input.httpStatus}`;
    const detail = input.httpMessage ?? input.error ?? "Request failed";
    return {
      label,
      summary: `${label}: ${detail}`,
      isHttpError: true,
    };
  }

  return {
    label: input.status === "dead-letter" ? "Dead letter" : "Error",
    summary: input.error ?? "Operation failed",
    isHttpError: false,
  };
}
