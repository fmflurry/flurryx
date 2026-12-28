import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";

vi.mock("@angular/core", async () => {
  return import("../../../packages/store/src/__mocks__/@angular/core");
});

vi.mock("@angular/common/http", () => ({
  HttpErrorResponse: class HttpErrorResponse extends Error {},
}));

const evalDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(evalDir, "../../..");
const skillPath = resolve(evalDir, "../SKILL.md");
const evalsJsonPath = resolve(evalDir, "evals.json");

const skillContent = readFileSync(skillPath, "utf8");
const evalsData = JSON.parse(readFileSync(evalsJsonPath, "utf8")) as {
  skill: string;
  version: string;
  evals: Array<{
    id: string;
    prompt: string;
    expectedApis: string[];
    forbiddenPatterns: string[];
    assertions: string[];
  }>;
};

describe("flurryx SKILL.md evals — structure & grounding", () => {
  it("contains valid frontmatter, required sections, and stays token-efficient", () => {
    expect(skillContent.startsWith("---\nname: flurryx\n")).toBe(true);
    expect(skillContent).toContain("## When to Activate");
    expect(skillContent).toContain("## Library Anchors");
    expect(skillContent).toContain("## Hard Rules");
    expect(skillContent).toContain("## Anti-Patterns");
    expect(skillContent).toContain("## Quick Reference");

    const lineCount = skillContent.split("\n").length;
    expect(lineCount).toBeLessThan(400);
  });

  it("grounds every documented runtime API in actual built package exports", async () => {
    const flurryx = await import("../../../packages/flurryx/src/index");
    const flurryxHttp = await import("../../../packages/flurryx/src/http");
    const devtools = await import("../../../packages/devtools/src/index");

    const expectedMainExports = [
      "Store",
      "provideStore",
      "StoreRegistry",
      "STORE_REGISTRY",
      "provideStoreRegistry",
      "clearAllStores",
      "selectResource",
      "selectKeyed",
      "createLoader",
      "createKeyedLoader",
      "optimisticUpdate",
      "optimisticKeyedUpdate",
      "syncToStore",
      "syncToKeyedStore",
      "SkipIfCached",
      "Loading",
      "defaultErrorNormalizer",
      "createLocalStorageStoreMessageChannel",
      "createSessionStorageStoreMessageChannel",
      "createInMemoryStoreMessageChannel",
      "createCompositeStoreMessageChannel",
      "deriveFrom",
      "deriveKey",
      "mirrorKey",
      "collectKeyed",
      "isAnyKeyRefreshing",
      "immutable",
    ];

    for (const symbol of expectedMainExports) {
      expect(symbol in flurryx, `missing '${symbol}' in flurryx`).toBe(true);
    }

    expect("httpErrorNormalizer" in flurryxHttp).toBe(true);

    const expectedDevtoolsExports = [
      "connectReduxDevTools",
      "createStoreDevtools",
      "diffSnapshots",
      "parseDevtoolsSession",
      "formatDeadLetterDisplay",
    ];
    for (const symbol of expectedDevtoolsExports) {
      expect(
        symbol in devtools,
        `missing '${symbol}' in @flurryx/devtools`
      ).toBe(true);
    }
  });

  it("validates evals.json dataset integrity and SKILL.md coverage for every prompt", () => {
    expect(evalsData.skill).toBe("flurryx");
    expect(evalsData.evals.length).toBeGreaterThanOrEqual(8);

    const ids = new Set<string>();
    for (const entry of evalsData.evals) {
      expect(ids.has(entry.id)).toBe(false);
      ids.add(entry.id);
      expect(entry.prompt.length).toBeGreaterThan(20);
      expect(entry.assertions.length).toBeGreaterThan(0);

      for (const api of entry.expectedApis) {
        expect(
          skillContent.includes(api),
          `SKILL.md should document '${api}' for eval '${entry.id}'`
        ).toBe(true);
      }
    }
  });
});

describe("flurryx SKILL.md evals — TypeScript compilation of skill patterns", () => {
  function typecheckVirtualFile(sourceCode: string): readonly ts.Diagnostic[] {
    const virtualFile = resolve(repoRoot, "skills/flurryx/evals/__virtual_eval__.ts");
    const compilerOptions: ts.CompilerOptions = {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      strict: true,
      noEmit: true,
      skipLibCheck: true,
      experimentalDecorators: true,
      baseUrl: repoRoot,
      paths: {
        flurryx: ["packages/flurryx/dist/index.d.ts"],
        "flurryx/http": ["packages/flurryx/dist/http.d.ts"],
        "@flurryx/core": ["packages/core/dist/index.d.ts"],
        "@flurryx/store": ["packages/store/dist/index.d.ts"],
        "@flurryx/rx": ["packages/rx/dist/index.d.ts"],
        "@flurryx/devtools": ["packages/devtools/dist/index.d.ts"],
      },
    };

    const host = ts.createCompilerHost(compilerOptions);
    const origGetSourceFile = host.getSourceFile.bind(host);
    host.getSourceFile = (fileName, languageVersion, ...rest) => {
      if (fileName === virtualFile) {
        return ts.createSourceFile(fileName, sourceCode, languageVersion);
      }
      return origGetSourceFile(fileName, languageVersion, ...rest);
    };
    const origFileExists = host.fileExists.bind(host);
    host.fileExists = (fileName) =>
      fileName === virtualFile || origFileExists(fileName);

    const program = ts.createProgram([virtualFile], compilerOptions, host);
    return ts
      .getPreEmitDiagnostics(program)
      .filter((d) => d.file?.fileName === virtualFile);
  }

  it("compiles all recommended SKILL.md patterns with zero TypeScript errors", () => {
    const code = `
      import { DestroyRef, inject, signal } from "@angular/core";
      import { Observable, of } from "rxjs";
      import {
        Store,
        provideStore,
        STORE_REGISTRY,
        provideStoreRegistry,
        createLoader,
        createKeyedLoader,
        optimisticUpdate,
        optimisticKeyedUpdate,
        mirrorKey,
        immutable,
        createLocalStorageStoreMessageChannel,
        type KeyedResourceData,
      } from "flurryx";
      import { httpErrorNormalizer } from "flurryx/http";
      import { connectReduxDevTools, createStoreDevtools, type InspectableStore } from "@flurryx/devtools";

      interface Product { id: string; name: string; price: number; projectId: string; }
      interface Project { id: string; title: string; }

      interface ProjectsConfig { SELECTED_PROJECT: Project; }
      interface ProductsConfig {
        LIST: Product[];
        DETAIL: KeyedResourceData<string, Product>;
      }
      interface DashboardConfig { FILTERED: Product[]; }

      const ProjectsStore = Store.for<ProjectsConfig>().build({ historyLimit: 0 });
      const ProductsStore = Store.for<ProductsConfig>().build({
        channel: createLocalStorageStoreMessageChannel({ storageKey: "products", maxMessages: 100 }),
        maxHistory: 50,
        hydrate: { version: 2, migrate: (snap) => snap },
      });
      const ScopedDashboardStore = Store.for<DashboardConfig>()
        .deriveFrom(
          [[ProjectsStore, "SELECTED_PROJECT"], [ProductsStore, "LIST"]] as const,
          "FILTERED",
          {
            mapData: ([project, list]) => (list ?? []).filter((p) => !project || p.projectId === project.id),
            syncInitial: true,
          }
        )
        .build({ providedIn: null });

      export const providers = [provideStoreRegistry(), provideStore(ScopedDashboardStore)];

      export async function runAllPatterns(fetchList: (q: string) => Observable<Product[]>) {
        const store = inject(ProductsStore);
        const registry = inject(STORE_REGISTRY);
        const destroyRef = inject(DestroyRef);

        const listLoader = createLoader(store, "LIST", fetchList, {
          cache: { staleTime: 30_000, ttl: 300_000 },
          strategy: "switch",
          errorNormalizer: httpErrorNormalizer,
        });
        listLoader.load("shoes");
        const isRefreshing: boolean = listLoader.view.isRefreshing();

        const idSig = signal<string>("p1");
        const detailState = store.get("DETAIL").for(idSig);
        const directName: string | undefined = detailState().data?.name;
        const directLoading: boolean | undefined = detailState().isLoading;
        store.invalidateCacheFor("LIST");
        store.invalidateCacheFor("DETAIL", "p1");
        store.update("LIST", { data: immutable([] as Product[]), status: "Success" });

        const detailLoader = createKeyedLoader(
          store,
          "DETAIL",
          (id: string) => of({ id, name: "Shoe", price: 99, projectId: "a" })
        );
        const itemView = detailLoader.select(idSig);
        const entityName: string | undefined = itemView.entity()?.name;

        const stopMirror = mirrorKey(store, "LIST", store, "LIST", {
          direction: "source-to-target",
          destroyRef,
        });
        stopMirror();

        await optimisticUpdate(store, "LIST", {
          optimistic: (list = []) => list,
          request: () => of([] as Product[]),
          errorNormalizer: httpErrorNormalizer,
        });

        await optimisticKeyedUpdate(store, "DETAIL", "p1", {
          optimistic: (prev) => ({ ...(prev ?? { id: "p1", name: "x", price: 1, projectId: "a" }), price: 120 }),
          request: () => of({ id: "p1", name: "x", price: 120, projectId: "a" }),
        });

        connectReduxDevTools(store, { name: "ProductsStore", destroyRef });
        const dt = createStoreDevtools([{ name: "ProductsStore", store: store as unknown as InspectableStore }]);
        dt.exportSession();
        registry.clearAll();
        void isRefreshing;
        void directName;
        void directLoading;
        void entityName;
      }
    `;

    const diagnostics = typecheckVirtualFile(code);
    const messages = diagnostics.map((d) =>
      ts.flattenDiagnosticMessageText(d.messageText, "\n")
    );
    expect(messages).toEqual([]);
  }, 20_000);

  it("rejects mistyped syncToStore and keyed mutations at compile time", () => {
    const invalidCode = `
      import { inject } from "@angular/core";
      import { of } from "rxjs";
      import { Store, syncToStore } from "flurryx";

      interface Cfg { COUNT: number; }
      const MyStore = Store.for<Cfg>().build();
      const store = inject(MyStore);

      of("not-a-number").pipe(syncToStore(store, "COUNT")).subscribe();
      store.updateKeyedOne("COUNT", "1", 123);
    `;

    const diagnostics = typecheckVirtualFile(invalidCode);
    expect(diagnostics.length).toBeGreaterThanOrEqual(2);
  }, 20_000);
});
