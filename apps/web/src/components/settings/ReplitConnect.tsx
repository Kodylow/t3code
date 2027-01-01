import type { DesktopBridge, DesktopDiscoveredSshHost } from "@t3tools/contracts/ipc";
import { T, useGT, useMessages } from "gt-react";
import { ArrowUpRightIcon } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { ensureLocalApi } from "../../localApi";
import { ReplitIcon } from "../Icons";
import { Alert, AlertDescription } from "../ui/alert";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Spinner } from "../ui/spinner";
import { formatDesktopSshConnectionError } from "./ConnectionsSettings.logic";

const SSH_KEYS_URL = "https://replit.com/settings/advanced";
const CHECK_INTERVAL_MS = 2_000;

type Phase =
  | { readonly at: "machine" }
  | { readonly at: "connecting" }
  | { readonly at: "key"; readonly alias: string; readonly publicKey: string };

const isReplitHost = (host: DesktopDiscoveredSshHost) =>
  host.source === "ssh-config" && /(^|\.)replit\.dev$/iu.test(host.hostname);

// Saved hosts are named by ReplitSsh; show the name the machine itself reports.
const machineName = (alias: string) => alias.replace(/^t3-replit-/u, "Replit ");

/**
 * Connects a Replit machine over SSH. Adding this computer's key is asked for only when Replit
 * does not know it yet, so every later machine is one paste.
 */
export function ReplitConnect({
  bridge,
  hosts,
  error: connectError,
  onConnect,
}: {
  readonly bridge: DesktopBridge;
  /** SSH hosts that are not environments yet. */
  readonly hosts: ReadonlyArray<DesktopDiscoveredSshHost>;
  readonly error: string | null;
  /** Connects the saved SSH host; resolves once it connected or failed. */
  readonly onConnect: (alias: string) => Promise<void>;
}) {
  const gt = useGT();
  const m = useMessages();
  const [phase, setPhase] = useState<Phase>({ at: "machine" });
  const [command, setCommand] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [opened, setOpened] = useState(false);
  const closedRef = useRef(false);
  const { copyToClipboard } = useCopyToClipboard();
  const savedHosts = hosts.filter(isReplitHost);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stops work that finishes after the dialog closed
  useEffect(() => {
    closedRef.current = false;
    return () => {
      closedRef.current = true;
    };
  }, []);

  const connect = async (alias: string) => {
    setPhase({ at: "connecting" });
    await onConnect(alias);
    if (!closedRef.current) setPhase({ at: "machine" });
  };

  const start = async (findAlias: () => Promise<string>) => {
    setError(null);
    setPhase({ at: "connecting" });
    try {
      const alias = await findAlias();
      const result = await bridge.checkReplitSsh(alias);
      if (closedRef.current) return;
      if (result.status === "ready") await connect(alias);
      else setPhase({ at: "key", alias, publicKey: result.publicKey });
    } catch (cause) {
      if (closedRef.current) return;
      setError(formatDesktopSshConnectionError(cause, m));
      setPhase({ at: "machine" });
    }
  };

  const letIn = useEffectEvent((alias: string) => void connect(alias));
  const waitingAlias = phase.at === "key" ? phase.alias : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Replit has no event for a saved key, so this asks until it lets the computer in
  useEffect(() => {
    if (waitingAlias === null) return;
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    const poll = async () => {
      // A dropped network only delays the answer.
      const result = await bridge.checkReplitSsh(waitingAlias).catch(() => null);
      if (stopped) return;
      if (result?.status === "ready") letIn(waitingAlias);
      else timer = setTimeout(() => void poll(), CHECK_INTERVAL_MS);
    };
    timer = setTimeout(() => void poll(), CHECK_INTERVAL_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [bridge, waitingAlias]);

  if (phase.at === "key") {
    return (
      <div className="space-y-3">
        <p className="text-sm text-muted-foreground">
          {opened
            ? gt`Choose Add SSH key, paste, and save. T3 Code connects as soon as you do.`
            : gt`T3 Code made a key for this computer. Add it to Replit once.`}
        </p>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Button
            variant={opened ? "outline" : "default"}
            onClick={() => {
              copyToClipboard(phase.publicKey, undefined);
              setOpened(true);
              void ensureLocalApi().shell.openExternal(SSH_KEYS_URL);
            }}
          >
            {opened ? gt`Copy and open again` : gt`Copy key and open Replit`}
            <ArrowUpRightIcon />
          </Button>
          <Button variant="ghost" onClick={() => setPhase({ at: "machine" })}>
            <T>Use another machine</T>
          </Button>
          {opened ? (
            <span
              role="status"
              className="inline-flex items-center gap-2 text-xs text-muted-foreground"
            >
              <Spinner className="size-3.5" />
              <T>Waiting for Replit…</T>
            </span>
          ) : null}
        </div>
      </div>
    );
  }

  const connecting = phase.at === "connecting";
  const shownError = error ?? connectError;
  return (
    <div className="space-y-3">
      {savedHosts.map((host) => (
        <Button
          key={host.alias}
          variant="outline"
          className="w-full justify-start"
          disabled={connecting}
          onClick={() => void start(async () => host.alias)}
        >
          <ReplitIcon aria-hidden />
          <span className="min-w-0 truncate">{machineName(host.alias)}</span>
        </Button>
      ))}
      <form
        className="space-y-2"
        onSubmit={(event) => {
          event.preventDefault();
          void start(async () => (await bridge.saveReplitHost(command)).alias);
        }}
      >
        <p className="text-sm text-muted-foreground">
          <T>
            Paste your machine's SSH command. In a Replit chat, ask for it. In a project, open the
            SSH tool.
          </T>
        </p>
        <div className="flex items-center gap-2">
          <Input
            autoFocus
            dir="ltr"
            aria-label={gt`SSH command from Replit`}
            className="min-w-0 flex-1"
            value={command}
            disabled={connecting}
            onChange={(event) => setCommand(event.target.value)}
            placeholder={gt`Paste the SSH command`}
            spellCheck={false}
          />
          <Button type="submit" disabled={connecting || command.trim() === ""}>
            {connecting ? <Spinner /> : null}
            {connecting ? gt`Connecting…` : gt`Connect`}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          <T>
            Keep T3 Code open while agents work. Replit puts the machine to sleep about 10 minutes
            after you disconnect, which stops them.
          </T>
        </p>
      </form>
      {shownError ? (
        <Alert variant="error">
          <AlertDescription>{shownError}</AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}
