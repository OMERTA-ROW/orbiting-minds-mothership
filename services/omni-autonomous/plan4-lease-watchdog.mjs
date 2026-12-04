const group = Number(process.argv[2]);
let deadline;
let expiry = Number(process.argv[4]);
try {
  deadline = BigInt(process.argv[3]);
} catch {
  process.exit(1);
}
if (!Number.isSafeInteger(group) || group <= 1 || deadline <= 0n || !Number.isSafeInteger(expiry))
  process.exit(1);

let timer;
function terminate() {
  clearTimeout(timer);
  try {
    process.kill(-group, "SIGKILL");
    process.exit(0);
  } catch (error) {
    process.exit(error.code === "ESRCH" ? 0 : 1);
  }
}
function schedule() {
  const remaining = deadline - process.hrtime.bigint();
  if (remaining <= 0n) return terminate();
  timer = setTimeout(schedule, Math.min(Number((remaining + 999_999n) / 1_000_000n), 1000));
}
let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  input += chunk;
  if (input.length > 128) return terminate();
  while (input.includes("\n")) {
    const index = input.indexOf("\n");
    const value = input.slice(0, index);
    input = input.slice(index + 1);
    if (!/^[0-9]{1,30} [0-9]{1,16}$/.test(value)) return terminate();
    const [nextText, expiryText] = value.split(" ");
    const next = BigInt(nextText);
    const nextExpiry = Number(expiryText);
    if (
      !Number.isSafeInteger(nextExpiry) ||
      process.hrtime.bigint() >= deadline ||
      next <= deadline ||
      nextExpiry <= expiry
    )
      return terminate();
    deadline = next;
    expiry = nextExpiry;
    clearTimeout(timer);
    schedule();
  }
});
process.stdin.on("end", terminate);
process.stdin.on("error", terminate);
schedule();
