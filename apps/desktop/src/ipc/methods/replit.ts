import { DesktopReplitSshCheck } from "@t3tools/contracts/ipc";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as ReplitSsh from "../../ssh/ReplitSsh.ts";
import * as IpcChannels from "../channels.ts";
import * as DesktopIpc from "../DesktopIpc.ts";

class ReplitConnectError extends Schema.TaggedError<ReplitConnectError>()("ReplitConnectError", {
  detail: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return this.detail;
  }
}

const failed = (cause: unknown) =>
  new ReplitConnectError({
    detail: cause instanceof Error ? cause.message : "Could not connect Replit. Try again.",
    cause,
  });

export const saveReplitHost = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.SAVE_REPLIT_HOST_CHANNEL,
  payload: Schema.String.check(Schema.isMaxLength(2_048)),
  result: Schema.Struct({ alias: Schema.String }),
  handler: (command) =>
    Effect.tryPromise({ try: () => ReplitSsh.saveReplitHost(command), catch: failed }),
});

export const checkReplitSsh = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.CHECK_REPLIT_SSH_CHANNEL,
  payload: Schema.String.check(Schema.isMaxLength(255)),
  result: DesktopReplitSshCheck,
  handler: (alias) =>
    Effect.tryPromise({ try: () => ReplitSsh.checkReplitSsh(alias), catch: failed }),
});
