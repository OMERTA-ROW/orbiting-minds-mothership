import net from "node:net";
import fs from "node:fs";
import { createSessionHelper } from "./session-helper.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const COMMAND = /^(truncate|mkfs\.ext4|losetup|mount|umount|chown|rm|mkdir|rmdir|systemctl|install-dropin|remove-dropin|audit-step|verify)$/;
const ALLOCATION_STEPS = new Set(["allocation_started", "allocation_failed"]);
const LEASE_STEPS = new Set([
  "uid_allocated",
  "rollback_requested",
  "rollback_delegated",
  "rollback_failed",
  "provision_complete",
  "provision_failed",
]);

function permitted(role, request) {
  const command = request?.command;
  if (role === "coord")
    return (
      ["truncate", "mkfs.ext4", "mount", "chown", "mkdir", "install-dropin", "audit-step"].includes(command) ||
      (command === "systemctl" && request?.args?.[0] === "daemon-reload") ||
      (command === "losetup" && request?.args?.[0] === "--find")
    );
  if (role === "watchdog")
    return (
      ["umount", "rm", "rmdir", "remove-dropin", "verify"].includes(command) ||
      (command === "systemctl" && ["stop", "daemon-reload"].includes(request?.args?.[0])) ||
      (command === "losetup" && request?.args?.[0] === "-d")
    );
  return false;
}

/**
 * The role and socket owner are supplied by the systemd socket binding, never
 * by the request. They do not prove the actual UID of a root caller.
 */
export function createSessionRoleHandler({ role, socketOwnerUid, audit, helperFactory }) {
  if (
    !["coord", "watchdog"].includes(role) ||
    !Number.isSafeInteger(socketOwnerUid) ||
    socketOwnerUid < 1 ||
    !audit ||
    typeof audit.append !== "function" ||
    typeof helperFactory !== "function"
  )
    throw new Error("Invalid session helper socket configuration.");
  return async (request) => {
    const metadata = {
      socketRole: role,
      socketOwnerUid,
      callerUid: null,
      sessionId:
        typeof request?.sessionId === "string" && UUID.test(request.sessionId)
          ? request.sessionId
          : null,
      command:
        typeof request?.command === "string" && COMMAND.test(request.command)
          ? request.command
          : null,
    };
    const write = (result, extra = {}) =>
      audit.append({ ...metadata, at: Date.now(), result, ...extra });
    write("received");
    if (
      !request ||
      typeof request !== "object" ||
      Array.isArray(request) ||
      Object.keys(request).sort().join(",") !== "args,command,sessionId" ||
      !permitted(role, request)
    ) {
      write("refused", { reason: "socket command not permitted" });
      throw new Error("Command is not permitted on this socket.");
    }
    if (request.command === "verify") {
      write("refused", { reason: "independent wipe verification unavailable" });
      throw new Error("Independent wipe verification is not available.");
    }
    if (request.command === "audit-step") {
      const args = request.args;
      if (
        !metadata.sessionId ||
        !Array.isArray(args) ||
        !(
          (args.length === 1 && ALLOCATION_STEPS.has(args[0])) ||
          (args.length === 2 && LEASE_STEPS.has(args[0]) && typeof args[1] === "string" && UUID.test(args[1]))
        )
      ) {
        write("refused", { reason: "invalid coordinator audit step" });
        throw new Error("Invalid coordinator audit step.");
      }
      write("audit_step", { step: args[0], ...(args.length === 2 ? { leaseId: args[1] } : {}) });
      write("completed");
      return { stdout: "", stderr: "" };
    }
    try {
      const helper = helperFactory({
        audit: async (event) => {
          write(event.event, event.reason ? { reason: event.reason } : {});
        },
      });
      const result = await helper(request);
      write("completed");
      return result;
    } catch (error) {
      try {
        write("failed");
      } catch (auditError) {
        throw new AggregateError([error, auditError], "Session helper failure could not be audited.");
      }
      throw error;
    }
  };
}

function activatedSocket(fd, socketPath, uid) {
  const socket = fs.lstatSync(socketPath);
  if (
    !socket.isSocket() ||
    socket.isSymbolicLink() ||
    socket.uid !== uid ||
    (socket.mode & 0o777) !== 0o600 ||
    !fs.fstatSync(fd).isSocket()
  )
    throw new Error("Session helper socket activation is invalid.");
}

/**
 * Call only from the trusted, root-owned helper service after both named
 * systemd socket units have been activated. No standalone entrypoint exists.
 */
export async function serveSessionHelperSockets({
  coordinatorUid,
  watchdogUid,
  audit,
  uids,
  diskMb,
}) {
  if (
    process.getuid?.() !== 0 ||
    !Number.isSafeInteger(coordinatorUid) ||
    !Number.isSafeInteger(watchdogUid) ||
    coordinatorUid < 1 ||
    watchdogUid < 1 ||
    coordinatorUid === watchdogUid ||
    [coordinatorUid, watchdogUid].some((uid) => uid >= 61000 && uid <= 61063) ||
    !audit ||
    typeof audit.append !== "function" ||
    typeof audit.verify !== "function" ||
    process.env.LISTEN_PID !== String(process.pid) ||
    process.env.LISTEN_FDS !== "2"
  )
    throw new Error("Session helper requires its dedicated systemd socket activation.");
  const names = (process.env.LISTEN_FDNAMES ?? "").split(":");
  if (
    names.length !== 2 ||
    new Set(names).size !== 2 ||
    !names.includes("coord") ||
    !names.includes("watchdog")
  )
    throw new Error("Session helper socket names are invalid.");
  const directory = fs.lstatSync("/run/omni-session-helper");
  if (
    !directory.isDirectory() ||
    directory.isSymbolicLink() ||
    directory.uid !== 0 ||
    (directory.mode & 0o022)
  )
    throw new Error("Session helper socket directory is not root-controlled.");
  const fds = Object.fromEntries(names.map((name, index) => [name, index + 3]));
  activatedSocket(fds.coord, "/run/omni-session-helper/coord.sock", coordinatorUid);
  activatedSocket(fds.watchdog, "/run/omni-session-helper/watchdog.sock", watchdogUid);
  audit.verify();
  let queue = Promise.resolve();
  let auditFailed = false;
  const guardedAudit = {
    append(entry) {
      try {
        return audit.append(entry);
      } catch (error) {
        auditFailed = true;
        console.error("Session helper audit failed; refusing further requests.");
        throw error;
      }
    },
  };
  const factory = ({ audit: emit }) => createSessionHelper({ audit: emit, uids, diskMb });
  const handlers = {
    coord: createSessionRoleHandler({
      role: "coord",
      socketOwnerUid: coordinatorUid,
      audit: guardedAudit,
      helperFactory: factory,
    }),
    watchdog: createSessionRoleHandler({
      role: "watchdog",
      socketOwnerUid: watchdogUid,
      audit: guardedAudit,
      helperFactory: factory,
    }),
  };
  const dispatch = (role, request) => {
    const task = queue.then(() => {
      if (auditFailed) throw new Error("Session helper audit is unavailable.");
      return handlers[role](request);
    });
    queue = task.then(() => {}, () => {});
    return task;
  };
  const servers = [];
  try {
    for (const role of ["coord", "watchdog"]) {
      const server = net.createServer((socket) => {
        let data = "";
        let dispatched = false;
        socket.setEncoding("utf8");
        socket.setTimeout(2000, () => socket.destroy());
        socket.on("error", (error) => console.error("Session helper socket error:", error.message));
        socket.on("close", () => {
          if (dispatched || !data.length) return;
          dispatched = true;
          void dispatch(role, null).catch((error) =>
            console.error("Session helper refused incomplete request:", error.message),
          );
        });
        socket.on("data", (chunk) => {
          if (dispatched) return;
          data += chunk;
          if (Buffer.byteLength(data) > 65536) {
            dispatched = true;
            void dispatch(role, null).catch((error) =>
              console.error("Session helper refused oversized request:", error.message),
            );
            socket.destroy();
            return;
          }
          if (!data.includes("\n")) return;
          dispatched = true;
          socket.setTimeout(0);
          let request;
          try {
            const newline = data.indexOf("\n");
            request = data.slice(newline + 1).length ? null : JSON.parse(data.slice(0, newline));
          } catch {
            request = null;
          }
          const task = dispatch(role, request);
          task.then(
            (result) => socket.end(`${JSON.stringify({ ok: true, result })}\n`),
            () => socket.end('{"ok":false}\n'),
          );
        });
      });
      servers.push(server);
      await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen({ fd: fds[role] }, resolve);
      });
    }
    return servers;
  } catch (error) {
    for (const server of servers) if (server.listening) server.close();
    throw error;
  }
}
