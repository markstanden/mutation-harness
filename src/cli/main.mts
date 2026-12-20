// cli/main.mts — executable entry point wiring node adapters into runCli.

import { nodeEnv } from "../adapters/env.mts";
import { nodeFs } from "../adapters/fs.mts";
import { nodeProcess } from "../adapters/process.mts";
import { nodeSubprocess } from "../adapters/subprocess.mts";
import { runCli } from "./run.mts";

nodeProcess.setExitCode(
  runCli(nodeProcess.argv().slice(2), {
    fs: nodeFs,
    env: nodeEnv,
    process: nodeProcess,
    subprocess: nodeSubprocess,
  }),
);
