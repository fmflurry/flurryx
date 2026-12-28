# @flurryx/devtools

DevTools bridge and multi-store reactive inspector for [flurryx](../../README.md).

## Installation

```bash
npm install @flurryx/devtools
```

## Redux DevTools Extension Bridge

Connect any flurryx store to the Chrome Redux DevTools Extension in one line. Every mutation streams as a structured action (`[ProductStore] update: LIST`), and Redux DevTools time-travel (`JUMP_TO_ACTION`, `JUMP_TO_STATE`, `RESET`) drives `store.restoreStoreAt(...)` directly. Safe no-op in SSR or browsers without the extension installed.

```typescript
import { DestroyRef, inject } from "@angular/core";
import { connectReduxDevTools } from "@flurryx/devtools";

const handle = connectReduxDevTools(this.store, {
  name: "ProductStore",
  destroyRef: inject(DestroyRef),
});
```

## Multi-Store Inspector & Snapshot Diffing

Build a custom inspector UI across multiple heterogeneous stores with reactive signals, slot-level diffs, dead-letter recovery, and JSON session export/import:

```typescript
import {
  createStoreDevtools,
  diffSnapshots,
  parseDevtoolsSession,
  formatDeadLetterDisplay,
} from "@flurryx/devtools";

const devtools = createStoreDevtools([
  { name: "Products", store: productStore },
  { name: "Cart", store: cartStore },
]);

// Reactive signals
devtools.timeline();       // DevtoolsTimelineEntry[]
devtools.deadLetters();    // DevtoolsDeadLetterItem[]
devtools.canUndo();        // boolean
devtools.canRedo();        // boolean
devtools.operationCount(); // number

// Controls
devtools.selectStore(1);
devtools.undo();
devtools.redo();
devtools.restoreAt(0);
devtools.restoreResource("LIST", 0);
devtools.replay(4);
devtools.replayDeadLetter(7);
devtools.replayAllDeadLetters();

// Diff & session export
const diffs = devtools.diffAt(2);
const exported = devtools.exportSession();
const parsed = parseDevtoolsSession(exported);
```

## Exports

- `connectReduxDevTools(store, options?)`
- `createStoreDevtools(sources)`
- `diffSnapshots(before, after)`
- `parseDevtoolsSession(json)`
- `formatMessageTypeLabel`, `formatMessageTarget`, `formatActionName`, `formatDeadLetterDisplay`

## License

[MIT](../../LICENSE)
