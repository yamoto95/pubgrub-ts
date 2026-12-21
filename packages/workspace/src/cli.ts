#!/usr/bin/env node
import os from "node:os";
import { runCli } from "./cli-main.js";

process.exitCode = await runCli(process.argv.slice(2), {
  stdout: (s) => process.stdout.write(s),
  stderr: (s) => process.stderr.write(s),
  cwd: process.cwd(),
  env: process.env,
  homeDir: os.homedir(),
  platform: process.platform,
});
