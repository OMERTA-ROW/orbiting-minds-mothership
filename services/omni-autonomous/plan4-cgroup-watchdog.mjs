import { openJobCgroupForRecovery } from "../omni-sandbox/cgroup.mjs";

const [parent, jobId, deadlineText, expiryText] = process.argv.slice(2);
let deadline;
try {
  deadline = BigInt(deadlineText);
  let expiry = Number(expiryText);
  if (deadline <= process.hrtime.bigint() || !Number.isSafeInteger(expiry) || expiry <= Date.now())
    throw new Error("Expired deadline.");
  const group = openJobCgroupForRecovery(parent, jobId);
  let stopping = false;
  let timer;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    clearTimeout(timer);
    try {
      await group.stop();
      process.exit(0);
    } catch {
      process.exit(1);
    }
  };
  const schedule = () => {
    const remaining = deadline - process.hrtime.bigint();
    if (remaining <= 0n) return void stop();
    timer = setTimeout(schedule, Math.min(Number((remaining + 999_999n) / 1_000_000n), 1000));
  };
  let input = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => {
    input += chunk;
    if (input.length > 128) return void stop();
    while (input.includes("\n")) {
      const index = input.indexOf("\n");
      const value = input.slice(0, index);
      input = input.slice(index + 1);
      if (!/^[0-9]{1,30} [0-9]{1,16}$/.test(value)) return void stop();
      const [nextText, nextExpiryText] = value.split(" ");
      const next = BigInt(nextText);
      const nextExpiry = Number(nextExpiryText);
      const now = process.hrtime.bigint();
      if (
        stopping ||
        now >= deadline ||
        next <= deadline ||
        next > now + 1_000_000_000n ||
        !Number.isSafeInteger(nextExpiry) ||
        nextExpiry <= expiry ||
        nextExpiry <= Date.now() ||
        nextExpiry > Date.now() + 1000
      )
        return void stop();
      deadline = next;
      expiry = nextExpiry;
      clearTimeout(timer);
      schedule();
    }
  });
  process.stdin.on("end", stop);
  process.stdin.on("error", stop);
  process.stdin.resume();
  const remaining = deadline - process.hrtime.bigint();
  if (remaining <= 0n) await stop();
  else {
    process.stdout.write("ready\n");
    schedule();
  }
} catch {
  process.exit(1);
}
