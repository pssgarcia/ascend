import { describe, expect, it } from "vitest";
import { migrationProblems, specProblems } from "./pr-guards.mjs";

const files = (n) => Array.from({ length: n }, (_, i) => `${String(i + 1).padStart(4, "0")}_m${i + 1}.sql`);

describe("migration guard", () => {
  it("accepts a PR that only adds the next migration", () => {
    expect(migrationProblems([{ status: "A", path: "supabase/migrations/0004_m4.sql" }], files(4))).toEqual([]);
  });

  it("rejects editing, deleting or renaming a migration that is on main", () => {
    const problems = migrationProblems(
      [
        { status: "M", path: "supabase/migrations/0001_m1.sql" },
        { status: "D", path: "supabase/migrations/0002_m2.sql" },
        { status: "R100", path: "supabase/migrations/0003_m3.sql", newPath: "supabase/migrations/0003_x.sql" },
      ],
      ["0001_m1.sql", "0003_x.sql"],
    );
    expect(problems.join("\n")).toMatch(/0001_m1\.sql.*edited/);
    expect(problems.join("\n")).toMatch(/0002_m2\.sql.*deleted/);
    expect(problems.join("\n")).toMatch(/0003_m3\.sql.*renamed/);
  });

  it("rejects a gap, a repeated number or a bad name", () => {
    expect(migrationProblems([], ["0001_a.sql", "0003_b.sql"]).join()).toMatch(/0002/);
    expect(migrationProblems([], ["0001_a.sql", "0002_b.sql", "0002_c.sql"]).join()).toMatch(/0002.*twice|twice.*0002/);
    expect(migrationProblems([], ["0001_a.sql", "2_Bad Name.sql"]).join()).toMatch(/2_Bad Name\.sql/);
  });

  it("ignores files outside the migrations folder", () => {
    expect(migrationProblems([{ status: "M", path: "supabase/test/rls.test.ts" }], files(2))).toEqual([]);
  });
});

describe("spec guard", () => {
  it("passes when behaviour code changes together with a living spec", () => {
    expect(specProblems(["packages/domain/src/session.ts", "docs/specs/tracker.md"], [])).toEqual([]);
  });

  it("fails when behaviour code changes without a spec", () => {
    for (const path of ["packages/tutor/src/rules.ts", "apps/api/src/server.ts", "apps/mobile/src/screens/Home.tsx", "supabase/migrations/0019_x.sql"]) {
      expect(specProblems([path], ["fix: something"])).not.toEqual([]);
    }
  });

  it("accepts an explicit Spec-Change: none trailer with a reason in any commit", () => {
    const msg = "refactor: split the reader\n\nSpec-Change: none (pure refactor, no behaviour change)";
    expect(specProblems(["packages/pdf/src/reader.ts"], ["feat: x", msg])).toEqual([]);
  });

  it("does not accept the trailer without a reason", () => {
    expect(specProblems(["packages/pdf/src/reader.ts"], ["x\n\nSpec-Change: none"])).not.toEqual([]);
  });

  it("ignores tests, docs and tooling", () => {
    const paths = ["packages/domain/test/session.test.ts", "apps/mobile/test/home.test.tsx", "docs/ARCHITECTURE.md", ".github/workflows/ci.yml", "package-lock.json"];
    expect(specProblems(paths, [])).toEqual([]);
  });
});
