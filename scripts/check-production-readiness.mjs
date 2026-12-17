import { evaluateProductionReadiness } from "../src/lib/production-readiness.mjs";

const result = evaluateProductionReadiness(process.env);
if (result.ready) {
  console.log("Production readiness: READY");
  process.exit(0);
}

console.error("Production readiness: BLOCKED");
for (const issue of result.issues) {
  const suffix = issue.missing.length ? ` — missing/invalid: ${issue.missing.join(", ")}` : "";
  console.error(`- ${issue.code}${suffix}`);
}
console.error("No secret values were read back or printed.");
process.exit(1);
