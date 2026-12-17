/** Reasons a sign-in can fail, passed to /signin as ?error=… and shown as signin.error.<code>. */
export const SIGN_IN_ERRORS = ["cancelled", "not_invited", "unverified", "expired", "failed", "rate_limited", "not_configured"] as const;
export type SignInError = (typeof SIGN_IN_ERRORS)[number];
export const isSignInError = (v: unknown): v is SignInError => SIGN_IN_ERRORS.includes(v as SignInError);
