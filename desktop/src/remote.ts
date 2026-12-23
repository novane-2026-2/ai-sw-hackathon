export type RemoteTarget = "openai" | "configured";
export type Approval = {
  mode: "review" | "ask";
  text: string;
  seq: number;
  level: number;
  target: RemoteTarget;
};

// Called before any BrowserWindow exists. Only the Python service inherits the
// opt-in provider variables, including after a service restart.
export function isolateProvider(env: NodeJS.ProcessEnv, pet: boolean): NodeJS.ProcessEnv {
  const enabled = pet && env.GHOST_ENABLE_REMOTE === "1";
  const target: NodeJS.ProcessEnv = {};
  const allowed = new Set(["GHOST_ENABLE_REMOTE", "GHOST_LLM_BASE_URL", "GHOST_LLM_MODEL",
    "GHOST_LLM_API_KEY", "OPENAI_API_KEY"]);
  for (const key of Object.keys(env)) {
    const name = key.toUpperCase();
    if (allowed.has(name) && enabled && name === key) target[name] = env[key];
    if (allowed.has(name) || name === "GHOST_API_TOKEN" || name === "GHOST_ONEWAY" ||
        name.startsWith("GHOST_LLM_") || name.startsWith("GHOST_EXPERIMENT_")) delete env[key];
  }
  return target;
}
