import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export async function requireSynchronizedClock(run = execFileAsync) {
  if (process.platform !== "linux") throw new Error("Clock synchronization requires Linux.");
  let stdout;
  try {
    ({ stdout } = await run(
      "/usr/bin/timedatectl",
      ["show", "--property=NTPSynchronized", "--value"],
      {
        timeout: 2000,
        maxBuffer: 1024,
        encoding: "utf8",
      },
    ));
  } catch (error) {
    throw new Error("Clock synchronization could not be verified.", { cause: error });
  }
  if (typeof stdout !== "string" || stdout.trim() !== "yes")
    throw new Error("Clock is not synchronized.");
}
