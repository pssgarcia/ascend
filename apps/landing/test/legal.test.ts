import { describe, expect, it } from "vitest";
import { privacy, support, terms } from "../src/content/legal";
import { CONTACT_EMAIL, deleteAccountHref } from "../src/lib/links";

const pages = { privacy, terms, support };

describe("privacy, terms and support (landing.md L14, L15)", () => {
  it("covers every privacy topic the spec asks for", () => {
    expect(privacy.sections.map((s) => s.id)).toEqual(
      expect.arrayContaining(["dados", "saude", "nuvem", "coach", "uso", "fornecedores", "prazo", "direitos", "excluir"]),
    );
  });

  it("says where the data is and that the reports cannot be turned off (D70)", () => {
    const text = JSON.stringify(privacy);
    expect(text).toContain("Estados Unidos");
    expect(text).toContain("hoje não podem ser desligados");
  });

  it("says this site counts visits too (L21)", () => {
    expect(JSON.stringify(privacy)).toContain("o app e este site usam o Vercel Web Analytics");
  });

  it("says Ascend is not a medical or nutrition service", () => {
    expect(terms.sections.map((s) => s.title)).toContain("Não é serviço médico nem de nutrição");
  });

  it("gives the public contact on every page, and account deletion on privacy and support", () => {
    for (const page of Object.values(pages)) expect(JSON.stringify(page)).toContain(`mailto:${CONTACT_EMAIL}`);
    for (const page of [privacy, support]) expect(JSON.stringify(page)).toContain(deleteAccountHref());
  });

  it("never names a paid offer, a store or an app host in the visible text (L5, L8)", () => {
    const visible = JSON.stringify(pages, (key, value) => (key === "href" ? undefined : value));
    expect(visible).not.toMatch(/\bPro\b|assinatura|preço|R\$|plano gratuito|por enquanto|App Store|Google Play|Play Store|APK|vercel\.app|supabase\.co/i);
  });

  it("has unique section ids per page", () => {
    for (const { sections } of Object.values(pages)) expect(new Set(sections.map((s) => s.id)).size).toBe(sections.length);
  });
});
