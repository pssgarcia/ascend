import { parseRecoveryLink, passwordResetRedirect, reloadWithoutRecoveryLink } from "../src/lib/recoveryLink";

describe("passwordResetRedirect", () => {
  it("lands on the open PWA, or on the production PWA from the phone app", () => {
    expect(passwordResetRedirect("http://localhost:8081", "https://ascend.example")).toBe("http://localhost:8081/reset-password");
    expect(passwordResetRedirect(undefined, "https://ascend.example")).toBe("https://ascend.example/reset-password");
  });
});

describe("parseRecoveryLink", () => {
  it("reads the recovery session from the fragment", () => {
    expect(parseRecoveryLink("", "#access_token=aaa&expires_in=3600&refresh_token=rrr&token_type=bearer&type=recovery")).toEqual({
      kind: "session",
      accessToken: "aaa",
      refreshToken: "rrr",
    });
  });

  it("treats an error in the fragment or the query as an expired link", () => {
    expect(parseRecoveryLink("", "#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired")).toEqual({ kind: "expired" });
    expect(parseRecoveryLink("?error=access_denied&error_code=otp_expired", "")).toEqual({ kind: "expired" });
    // What the page reloads with after an expired link.
    expect(parseRecoveryLink("?expired=1", "")).toEqual({ kind: "expired" });
  });

  it("ignores sessions that are not a password recovery, and empty URLs", () => {
    expect(parseRecoveryLink("", "#access_token=aaa&refresh_token=rrr&type=signup")).toEqual({ kind: "none" });
    expect(parseRecoveryLink("", "#access_token=aaa&type=recovery")).toEqual({ kind: "none" });
    expect(parseRecoveryLink("", "")).toEqual({ kind: "none" });
  });
});

describe("reloadWithoutRecoveryLink", () => {
  const original = (globalThis as { location?: unknown }).location;
  afterEach(() => {
    (globalThis as { location?: unknown }).location = original;
  });
  const fakeLocation = (search: string, hash: string) => {
    const location = { pathname: "/reset-password", search, hash, replace: jest.fn() };
    (globalThis as { location?: unknown }).location = location;
    return location;
  };

  it("reloads without the token, replacing the history entry", () => {
    const location = fakeLocation("", "#access_token=aaa&refresh_token=rrr&type=recovery");
    expect(reloadWithoutRecoveryLink("choose")).toBe(true);
    expect(location.replace).toHaveBeenCalledWith("/reset-password");
  });

  it("keeps saying the link expired after the reload", () => {
    const location = fakeLocation("?error=access_denied&error_code=otp_expired", "");
    expect(reloadWithoutRecoveryLink("expired")).toBe(true);
    expect(location.replace).toHaveBeenCalledWith("/reset-password?expired=1");
  });

  it("does not reload an address without the link, so the reloaded page does not loop", () => {
    const location = fakeLocation("?expired=1", "");
    expect(reloadWithoutRecoveryLink("expired")).toBe(false);
    expect(location.replace).not.toHaveBeenCalled();
  });
});
