// oxlint-disable effecttsgo/node-builtin-import -- checks the files a user's own ssh reads
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { expect, it } from "vite-plus/test";

import { parseReplitSshCommand, saveReplitHost } from "./ReplitSsh.ts";

it("reads the ssh command Replit shows and nothing else", () => {
  expect(parseReplitSshCommand("ssh -i ~/.ssh/replit -p 22 box@box.example.replit.dev")).toEqual({
    username: "box",
    hostname: "box.example.replit.dev",
    port: "22",
  });
  for (const command of ["", "ssh me@example.com", "ssh me@replit.dev.example.com"])
    expect(() => parseReplitSshCommand(command)).toThrow("Paste the SSH command");
});

it("shares one key between machines, and keeps them and the rest of the SSH config", async () => {
  const home = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-replit-ssh-"));
  const read = (name: string) => NodeFSP.readFile(NodePath.join(home, ".ssh", name), "utf8");
  try {
    await NodeFSP.mkdir(NodePath.join(home, ".ssh"));
    await NodeFSP.writeFile(NodePath.join(home, ".ssh/config"), "Host work\n  User me");
    expect(await saveReplitHost("ssh box_aaaaaa@a.replit.dev", home)).toEqual({
      alias: "t3-replit-aaaaaa",
    });
    const key = await read("replit");
    await saveReplitHost("ssh box_bbbbbb@b.replit.dev", home);
    await saveReplitHost("ssh box_aaaaaa@moved.replit.dev", home);
    const config = await read("config");
    expect(config.startsWith("Host work\n  User me\n# Added by T3 Code\n")).toBe(true);
    expect(config.match(/^Host .*/gmu)).toEqual([
      "Host work",
      "Host t3-replit-aaaaaa",
      "Host t3-replit-bbbbbb",
    ]);
    expect(config).toContain("HostName moved.replit.dev\n  User box_aaaaaa\n");
    expect(config).toContain("HostName b.replit.dev\n  User box_bbbbbb\n");
    expect(await read("replit")).toBe(key);
  } finally {
    await NodeFSP.rm(home, { recursive: true, force: true });
  }
});
