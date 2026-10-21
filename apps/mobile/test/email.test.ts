import { isEmail, suggestEmail } from "../src/lib/email";

describe("e-mail checks", () => {
  it("accepts ordinary addresses", () => {
    for (const ok of ["ana@gmail.com", " Ana.Lima+gym@empresa.com.br ", "x@sub.domain.io"]) expect(isEmail(ok)).toBe(true);
  });

  it("rejects malformed addresses", () => {
    for (const bad of ["", "ana", "ana@gmail", "ana@.com", "ana@gmail.c", "ana@gmail.c0m", "a b@gmail.com", "ana@@gmail.com", "ana@-x.com", `${"a".repeat(250)}@x.com`]) {
      expect(isEmail(bad)).toBe(false);
    }
  });

  it("suggests the common provider for a near miss, and nothing otherwise", () => {
    expect(suggestEmail("heitor@gmail.ckm")).toBe("heitor@gmail.com");
    expect(suggestEmail("ana@hotmial.com")).toBe("ana@hotmail.com");
    expect(suggestEmail("ana@gmail.com")).toBeUndefined();
    expect(suggestEmail("ana@bol.com.br")).toBeUndefined();
    expect(suggestEmail("ana@construtora.com.br")).toBeUndefined();
  });
});
