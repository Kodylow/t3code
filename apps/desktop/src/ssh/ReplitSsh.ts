// oxlint-disable effecttsgo/node-builtin-import -- runs ssh and ssh-keygen and edits ~/.ssh as the user would
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

import type { DesktopReplitSshCheck } from "@t3tools/contracts/ipc";

const execFile = NodeUtil.promisify(NodeChildProcess.execFile);

const readText = (path: string) =>
  NodeFSP.readFile(path, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });

/** The address in the ssh command Replit shows. These values are written to the SSH config. */
export function parseReplitSshCommand(command: string) {
  const address = /(?:^|\s)([\w.-]+)@((?:[a-z\d-]+\.)+replit\.dev)(?=\s|$)/iu.exec(command);
  if (!address) throw new Error("Paste the SSH command from Replit. It ends in replit.dev.");
  const port = /(?:^|\s)-p\s*(\d{1,5})(?=\s|$)/u.exec(command)?.[1] ?? "22";
  return { username: address[1]!, hostname: address[2]!, port };
}

/** The public key to add to Replit: Replit's documented `~/.ssh/replit`, made here if missing. */
async function ensureKey(sshDir: string) {
  const path = NodePath.join(sshDir, "replit");
  if ((await readText(path)) === null) {
    await execFile("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "T3 Code", "-f", path]);
  }
  return (await execFile("ssh-keygen", ["-y", "-f", path])).stdout.trim();
}

/** Saves the machine as its own SSH host, so every later connection finds it. */
export async function saveReplitHost(command: string, home = NodeOS.homedir()) {
  const { username, hostname, port } = parseReplitSshCommand(command);
  // Every machine has its own user; the end of it tells them apart.
  const alias = `t3-replit-${username.slice(-6).toLowerCase()}`;
  const sshDir = NodePath.join(home, ".ssh");
  await NodeFSP.mkdir(sshDir, { recursive: true, mode: 0o700 });
  await ensureKey(sshDir);
  const path = NodePath.join(sshDir, "config");
  const block = `# Added by T3 Code
Host ${alias}
  HostName ${hostname}
  User ${username}
  Port ${port}
  IdentityFile ~/.ssh/replit
  IdentitiesOnly yes
  StrictHostKeyChecking accept-new
`;
  const config = (await readText(path)) ?? "";
  const ours = new RegExp(
    `# Added by T3 Code\\nHost ${RegExp.escape(alias)}\\n(?: {2}.*\\n)*`,
    "u",
  );
  const next = ours.test(config)
    ? config.replace(ours, () => block)
    : config + (config === "" || config.endsWith("\n") ? "" : "\n") + block;
  await NodeFSP.writeFile(path, next, { mode: 0o600 });
  return { alias };
}

// Every Replit machine has the same host name, so T3 Code's server there needs a name to show.
const nameMachine = (alias: string) => {
  const name = /^t3-replit-([a-z0-9_-]+)$/u.exec(alias)?.[1];
  const info = `PRETTY_HOSTNAME="Replit${name ? ` ${name}` : ""}"`;
  return `[ -e /etc/machine-info ] || echo '${info}' >/etc/machine-info || true`;
};

/** Whether Replit lets this computer in. When it does not, returns the key to add there. */
export async function checkReplitSsh(
  alias: string,
  home = NodeOS.homedir(),
): Promise<DesktopReplitSshCheck> {
  const options = ["BatchMode=yes", "ConnectTimeout=10", "LogLevel=ERROR"];
  // -n: Replit keeps the session open until stdin ends.
  const args = [
    "-n",
    ...options.flatMap((option) => ["-o", option]),
    "--",
    alias,
    nameMachine(alias),
  ];
  try {
    await execFile("ssh", args, { timeout: 30_000 });
    return { status: "ready" };
  } catch (error) {
    const { stderr = "" } = error as { stderr?: string };
    if (!/Permission denied \([^)]*publickey/u.test(stderr)) {
      throw new Error(stderr.trim().split("\n").at(-1) || "Replit did not answer. Try again.", {
        cause: error,
      });
    }
  }
  const { stdout } = await execFile("ssh", ["-G", "--", alias]);
  for (const [, file] of stdout.matchAll(/^identityfile (.+)$/gmu)) {
    const publicKey = await readText(`${file!.replace(/^~(?=\/)/u, home)}.pub`);
    if (publicKey) return { status: "needs-key", publicKey: publicKey.trim() };
  }
  return { status: "needs-key", publicKey: await ensureKey(NodePath.join(home, ".ssh")) };
}
