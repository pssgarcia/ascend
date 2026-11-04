import { createClientSettings, resolveCoachUrl } from "../src/core/clientSettings";
import { ASCEND_PUBLIC_BASE_URL } from "../src/core/publicBaseUrl";

const mockStore = new Map<string, string>();
jest.mock("../src/core/kvStore", () => ({
  createKvStore: () => ({ get: (k: string) => mockStore.get(k) ?? null, set: (k: string, v: string) => void mockStore.set(k, v) }),
}));

const PROD = `${ASCEND_PUBLIC_BASE_URL}/api/tutor`;

describe("resolveCoachUrl", () => {
  const rows: Array<[string | undefined, string, string]> = [
    ["https://example.test/api/tutor", "web", "https://example.test/api/tutor"],
    ["https://example.test/api/tutor", "android", "https://example.test/api/tutor"],
    ["  https://example.test/api/tutor  ", "ios", "https://example.test/api/tutor"],
    ["  https://example.test/api/tutor  ", "android", "https://example.test/api/tutor"],
    [undefined, "web", "/api/tutor"],
    ["", "web", "/api/tutor"],
    ["   ", "web", "/api/tutor"],
    [undefined, "android", PROD],
    [undefined, "ios", PROD],
    ["", "android", PROD],
    ["   ", "ios", PROD],
  ];

  it.each(rows)("resolveCoachUrl(%j, %j) → %j", (fromEnv, platform, result) => {
    expect(resolveCoachUrl(fromEnv, platform)).toBe(result);
  });

  it("never defaults to a local address", () => {
    for (const platform of ["android", "ios"]) expect(resolveCoachUrl(undefined, platform)).not.toMatch(/localhost|127\.0\.0\.1|10\.0\.2\.2/);
  });
});

describe("createClientSettings: stale coachUrl migration", () => {
  const KEY = "aft.client-settings";
  const seed = (coachUrl: string) => mockStore.set(KEY, JSON.stringify({ coachUrl, theme: "dark" }));
  const persisted = () => JSON.parse(mockStore.get(KEY)!) as { coachUrl: string; theme: string };

  beforeEach(() => mockStore.clear());

  it.each([
    ["http://localhost:8787/api/tutor"],
    ["http://127.0.0.1:8787/api/tutor"],
    ["http://10.0.2.2:8787/api/tutor"],
    [""],
  ])("replaces a saved %j with the default and persists it", (saved) => {
    seed(saved);
    const settings = createClientSettings();
    const def = settings.get().coachUrl;
    expect(def).not.toMatch(/localhost|127\.0\.0\.1|10\.0\.2\.2/);
    expect(def).toBeTruthy();
    expect(persisted().coachUrl).toBe(def);
    expect(settings.get().theme).toBe("dark");
  });

  it("keeps a deliberate non-local saved address", () => {
    seed("https://my-own-host.example/api/tutor");
    expect(createClientSettings().get().coachUrl).toBe("https://my-own-host.example/api/tutor");
  });

  it("uses the default when nothing is saved", () => {
    expect(createClientSettings().get().coachUrl).toBeTruthy();
  });
});
