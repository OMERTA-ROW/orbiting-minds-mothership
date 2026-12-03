import { openJobCgroupForRecovery } from "../omni-sandbox/cgroup.mjs";

const [parent, jobId, deadlineText] = process.argv.slice(2);
let deadline;
try {
  deadline = BigInt(deadlineText);
  if (deadline <= process.hrtime.bigint()) throw new Error("Expired deadline.");
  const group = openJobCgroupForRecovery(parent, jobId);
  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    try {
      await group.stop();
      process.exit(0);
    } catch {
      process.exit(1);
    }
  };
  process.stdin.on("end", stop);
  process.stdin.on("error", stop);
  process.stdin.resume();
  const remaining = deadline - process.hrtime.bigint();
  if (remaining <= 0n) await stop();
  else {
    process.stdout.write("ready\n");
    setTimeout(stop, Number((remaining + 999_999n) / 1_000_000n));
  }
} catch {
  process.exit(1);
}
