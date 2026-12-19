import { GetParameterCommand } from "@aws-sdk/client-ssm";
import { ssm } from "./systemHealth";

export type KillSwitchName = "ENABLE_BEDROCK" | "ENABLE_POLLY" | "ENABLE_HAZARD_WRITES";

const cache = new Map<string, { value: boolean; expiresAt: number }>();

/**
 * Reads an SSM kill-switch when SSM_PARAM_PREFIX is configured (production SAM template).
 * Local/test environments without a prefix fall back to the ENABLE_* environment variable.
 * Failures fail closed for optional AI/Polly/hazard features rather than risking spend.
 */
export async function killSwitchEnabled(key: KillSwitchName): Promise<boolean> {
  if (process.env[key] === "false") return false;
  const prefix = process.env.SSM_PARAM_PREFIX;
  if (!prefix) return true;
  const cached = cache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  try {
    const result = await ssm.send(new GetParameterCommand({ Name: prefix + key, WithDecryption: false }));
    const value = result.Parameter?.Value !== "false";
    cache.set(key, { value, expiresAt: Date.now() + 60_000 });
    return value;
  } catch {
    cache.set(key, { value: false, expiresAt: Date.now() + 15_000 });
    return false;
  }
}
