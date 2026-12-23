import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { HistoryReader, HistoryStore } from "@ascend/domain";

const SRC = join(__dirname, "..", "src");
const files = readdirSync(SRC).filter((f) => f.endsWith(".ts"));

describe("SAFETY: architectural boundary of the tutor package", () => {
  it("does not import or mention any history/routine write capability", () => {
    const forbidden = [
      "HistoryWriter",
      "HistoryStore",
      "applyRevision",
      "reviseWorkout",
      "deleteWorkout",
      "buildRevision",
      "applyRecommendation",
      "saveVersion",
      "saveMetadata",
      "SessionService",
      "RoutineService",
      "@ascend/storage",
      "@ascend/app",
      ".append(",
    ];
    const offenders: string[] = [];
    for (const f of files) {
      const text = readFileSync(join(SRC, f), "utf8");
      for (const word of forbidden) if (text.includes(word)) offenders.push(`${f}: ${word}`);
    }
    expect(offenders).toEqual([]);
  });

  it("the package depends only on the domain, the model SDKs and zod", () => {
    const pkg = JSON.parse(readFileSync(join(__dirname, "..", "package.json"), "utf8")) as { dependencies: Record<string, string> };
    expect(Object.keys(pkg.dependencies).sort()).toEqual(["@anthropic-ai/sdk", "@ascend/domain", "openai", "zod"]);
  });

  it("the app entry never reaches the prompt, the model gateways, the coach loop or the SDK", () => {
    const reached = new Set<string>();
    const visit = (file: string) => {
      if (reached.has(file)) return;
      reached.add(file);
      const text = readFileSync(join(SRC, file), "utf8");
      expect(text, `${file} imports a model SDK`).not.toMatch(/from "(@anthropic-ai\/|openai)/);
      for (const m of text.matchAll(/from "\.\/([\w-]+)"/g)) visit(`${m[1]}.ts`);
    };
    visit("index.ts");
    for (const serverOnly of ["prompt.ts", "model.ts", "ask.ts", "server.ts", "generations.ts", "generationRepository.ts", "observability.ts", "productionSmoke.ts", "weeklyReading.ts", "weeklySummary.ts"]) expect(reached.has(serverOnly), serverOnly).toBe(false);
  });

  it("a HistoryReader exposes no write methods (compile-time check)", () => {
    const reader = {} as HistoryReader;
    // @ts-expect-error append does not exist on HistoryReader
    void reader.append;
    // @ts-expect-error applyRevision does not exist on HistoryReader
    void reader.applyRevision;
    const store = {} as HistoryStore;
    expect(typeof store).toBe("object");
  });
});
