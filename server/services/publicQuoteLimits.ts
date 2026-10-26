/** Temporary testing switch for public allowances only. Missing or unexpected
 * values keep protection enabled; global/provider/input/auth guards are separate. */
export function publicQuoteLimitsEnabled(): boolean {
  return process.env.PUBLIC_QUOTE_LIMITS_ENABLED !== "false";
}
