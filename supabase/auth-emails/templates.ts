// The Supabase Auth e-mails in the person's language (#135). Supabase renders each template and subject as a Go
// html/template with `.Data` = the account's user_metadata, where the app keeps `language` equal to the profile's.
// English when it is "en"; Portuguese (Brazil) otherwise, including accounts that never stored a language.

export type Language = "pt" | "en";

/** The six auth e-mails, named as in the Supabase Management API (`mailer_subjects_<kind>`). */
export const AUTH_EMAIL_KINDS = ["confirmation", "recovery", "magic_link", "email_change", "invite", "reauthentication"] as const;
export type AuthEmailKind = (typeof AUTH_EMAIL_KINDS)[number];

interface Copy {
  subject: string;
  title: string;
  /** Paragraphs; may use the Go template variables `{{ .Email }}` and `{{ .NewEmail }}`. */
  body: string[];
  /** Button to `{{ .ConfirmationURL }}`; without one, the e-mail shows the code `{{ .Token }}`. */
  action?: string;
  footer: string;
}

const COPY: Record<AuthEmailKind, Record<Language, Copy>> = {
  confirmation: {
    pt: {
      subject: "Confirme seu e-mail no Ascend",
      title: "Confirme seu e-mail",
      body: ["Falta só um passo: confirme seu e-mail para começar a guardar seus treinos na sua conta do Ascend."],
      action: "Confirmar e-mail",
      footer: "Se você não criou uma conta no Ascend, ignore este e-mail.",
    },
    en: {
      subject: "Confirm your e-mail for Ascend",
      title: "Confirm your e-mail",
      body: ["One last step: confirm your e-mail to start saving your workouts to your Ascend account."],
      action: "Confirm e-mail",
      footer: "If you did not create an Ascend account, ignore this e-mail.",
    },
  },
  recovery: {
    pt: {
      subject: "Redefina sua senha do Ascend",
      title: "Redefina sua senha",
      body: ["Recebemos um pedido para trocar a senha da sua conta do Ascend. O link vale por pouco tempo e só pode ser usado uma vez."],
      action: "Escolher senha nova",
      footer: "Se não foi você, ignore este e-mail: sua senha continua a mesma.",
    },
    en: {
      subject: "Reset your Ascend password",
      title: "Reset your password",
      body: ["We received a request to change the password of your Ascend account. The link expires soon and works only once."],
      action: "Choose a new password",
      footer: "If this was not you, ignore this e-mail: your password stays the same.",
    },
  },
  magic_link: {
    pt: {
      subject: "Seu link para entrar no Ascend",
      title: "Entre no Ascend",
      body: ["Use o botão abaixo para entrar na sua conta. O link vale por pouco tempo e só pode ser usado uma vez."],
      action: "Entrar no Ascend",
      footer: "Se não foi você, ignore este e-mail.",
    },
    en: {
      subject: "Your link to sign in to Ascend",
      title: "Sign in to Ascend",
      body: ["Use the button below to sign in to your account. The link expires soon and works only once."],
      action: "Sign in to Ascend",
      footer: "If this was not you, ignore this e-mail.",
    },
  },
  email_change: {
    pt: {
      subject: "Confirme a troca de e-mail no Ascend",
      title: "Confirme a troca de e-mail",
      body: ["Confirme a troca do e-mail da sua conta do Ascend de {{ .Email }} para {{ .NewEmail }}."],
      action: "Confirmar troca",
      footer: "Se não foi você, ignore este e-mail: o e-mail da conta continua o mesmo.",
    },
    en: {
      subject: "Confirm your new e-mail for Ascend",
      title: "Confirm the e-mail change",
      body: ["Confirm the change of your Ascend account's e-mail from {{ .Email }} to {{ .NewEmail }}."],
      action: "Confirm change",
      footer: "If this was not you, ignore this e-mail: the account's e-mail stays the same.",
    },
  },
  invite: {
    pt: {
      subject: "Seu convite para o Ascend",
      title: "Você foi convidado para o Ascend",
      body: ["Aceite o convite para criar sua conta e começar a registrar seus treinos."],
      action: "Aceitar convite",
      footer: "Se você não esperava este convite, ignore este e-mail.",
    },
    en: {
      subject: "Your invitation to Ascend",
      title: "You have been invited to Ascend",
      body: ["Accept the invitation to create your account and start logging your workouts."],
      action: "Accept invitation",
      footer: "If you did not expect this invitation, ignore this e-mail.",
    },
  },
  reauthentication: {
    pt: {
      subject: "Seu código de confirmação do Ascend",
      title: "Seu código de confirmação",
      body: ["Digite este código no Ascend para confirmar a operação:"],
      footer: "Se não foi você, ignore este e-mail e troque sua senha.",
    },
    en: {
      subject: "Your Ascend confirmation code",
      title: "Your confirmation code",
      body: ["Type this code in Ascend to confirm the operation:"],
      footer: "If this was not you, ignore this e-mail and change your password.",
    },
  },
};

// Brand (D75): teal for actions on light backgrounds, ink text. System fonts: e-mail clients do not load Manrope.
const C = { bg: "#F2F5F4", card: "#FFFFFF", ink: "#0E1A17", muted: "#5B6B67", accent: "#0A7D6B", line: "#E1E7E5" };
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

/** One language's e-mail, still holding the Go template variables. */
export function emailBody(kind: AuthEmailKind, language: Language): string {
  const copy = COPY[kind][language];
  const paragraphs = copy.body.map((p) => `<p style="margin:0 0 16px;font-size:16px;line-height:24px;color:${C.ink}">${p}</p>`).join("");
  const call = copy.action
    ? `<a href="{{ .ConfirmationURL }}" style="display:inline-block;background:${C.accent};color:#FFFFFF;text-decoration:none;font-weight:700;font-size:16px;padding:14px 24px;border-radius:12px">${copy.action}</a>`
    : `<p style="margin:0;font-size:32px;font-weight:800;letter-spacing:6px;color:${C.ink}">{{ .Token }}</p>`;
  return [
    `<!doctype html><html lang="${language === "pt" ? "pt-BR" : "en"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${copy.subject}</title></head>`,
    `<body style="margin:0;padding:0;background:${C.bg};font-family:${FONT}">`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.bg};padding:32px 16px"><tr><td align="center">`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:${C.card};border:1px solid ${C.line};border-radius:16px">`,
    `<tr><td style="padding:32px 28px">`,
    `<p style="margin:0 0 24px;font-size:20px;font-weight:800;color:${C.accent}">Ascend</p>`,
    `<h1 style="margin:0 0 16px;font-size:24px;line-height:32px;color:${C.ink}">${copy.title}</h1>`,
    paragraphs,
    `<div style="margin:8px 0 24px">${call}</div>`,
    `<p style="margin:0;font-size:14px;line-height:20px;color:${C.muted}">${copy.footer}</p>`,
    `</td></tr></table></td></tr></table></body></html>`,
  ].join("\n");
}

/** `.Data.language` may be missing (older accounts): `and` stops before `eq` compares it. */
const byLanguage = (en: string, pt: string) => `{{ if and .Data.language (eq .Data.language "en") }}${en}{{ else }}${pt}{{ end }}`;

/** The Go template Supabase stores for this e-mail's body. */
export function emailTemplate(kind: AuthEmailKind): string {
  return byLanguage(emailBody(kind, "en"), emailBody(kind, "pt"));
}

/** The Go template Supabase stores for this e-mail's subject. */
export function emailSubject(kind: AuthEmailKind): string {
  return byLanguage(COPY[kind].en.subject, COPY[kind].pt.subject);
}

export function subjectText(kind: AuthEmailKind, language: Language): string {
  return COPY[kind][language].subject;
}

/** The Management API fields (`PATCH /v1/projects/{ref}/config/auth`) for all six e-mails. */
export function authEmailConfig(): Record<string, string> {
  const config: Record<string, string> = {};
  for (const kind of AUTH_EMAIL_KINDS) {
    config[`mailer_subjects_${kind}`] = emailSubject(kind);
    config[`mailer_templates_${kind}_content`] = emailTemplate(kind);
  }
  return config;
}
