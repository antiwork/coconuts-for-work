// Runs a command with the scratch service of scripts/scratch.py up, and stops the service after it:
//   node scripts/with-scratch.mjs jest tests/scratch.test.ts
// The command gets COCONUTS_SCRATCH_RELAY and COCONUTS_SCRATCH_CONTROL.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const relayPort = process.env.COCONUTS_SCRATCH_RELAY_PORT ?? "8797";
const controlPort = process.env.COCONUTS_SCRATCH_CONTROL_PORT ?? "8798";
const service = spawn(
  "python3",
  [resolve(here, "scratch.py"), "--relay-port", relayPort, "--control-port", controlPort],
  { stdio: ["ignore", "pipe", "inherit"] },
);
const ready = new Promise((done, failed) => {
  createInterface({ input: service.stdout }).once("line", (line) => done(JSON.parse(line)));
  service.once("exit", (code) => failed(new Error(`The scratch service stopped (${code}).`)));
});

let status = 1;
try {
  const { relay, control } = await ready;
  const [command, ...args] = process.argv.slice(2);
  const child = spawn("npx", [command, ...args], {
    stdio: "inherit",
    cwd: resolve(here, ".."),
    env: { ...process.env, COCONUTS_SCRATCH_RELAY: relay, COCONUTS_SCRATCH_CONTROL: control },
  });
  status = await new Promise((done) => child.once("exit", (code) => done(code ?? 1)));
} finally {
  service.kill("SIGTERM");
}
process.exit(status);
