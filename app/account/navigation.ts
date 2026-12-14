import { pactIdea } from "../landing/ideas";

export function isInviteToken(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{32}$/.test(value);
}

export function accountContext(data: Pick<FormData, "get">) {
  const params = new URLSearchParams();
  const flow = data.get("flow");
  const invite = data.get("invite");
  const mode = data.get("mode");
  if (flow === "create" || flow === "join") params.set("flow", flow);
  const idea = flow === "create" && !invite && pactIdea(data.get("idea"));
  if (idea) params.set("idea", idea.slug);
  if (isInviteToken(invite)) params.set("invite", invite);
  if (mode === "signin" || mode === "signup") params.set("mode", mode);
  return params;
}

export function destination(data: Pick<FormData, "get">, error?: string) {
  const params = accountContext(data);
  if (error) params.set("error", error);
  else params.delete("mode");
  return params.size ? `/?${params}` : "/";
}
