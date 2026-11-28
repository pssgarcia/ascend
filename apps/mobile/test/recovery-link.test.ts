import { parseRecoveryLink, passwordResetRedirect } from "../src/lib/recoveryLink";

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
  });

  it("ignores sessions that are not a password recovery, and empty URLs", () => {
    expect(parseRecoveryLink("", "#access_token=aaa&refresh_token=rrr&type=signup")).toEqual({ kind: "none" });
    expect(parseRecoveryLink("", "#access_token=aaa&type=recovery")).toEqual({ kind: "none" });
    expect(parseRecoveryLink("", "")).toEqual({ kind: "none" });
  });
});
