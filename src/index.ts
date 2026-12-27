/**
 * dsh-edit-approval — host half.
 *
 * Two approval gates on the `tools/pre-execute` waterfall:
 *
 * 1. **edit approval** (`editEnabled`) — intercepts `write` / `edit` (and
 *    `str_replace_editor` when a deployment opts that tool in), reads the
 *    target file, computes a line-level diff and returns
 *    `{ kind: 'ask', reason }` (see `./guard.ts`).
 * 2. **bash approval** (`bashEnabled`) — intercepts command tools, asking for
 *    every command that is neither allow-listed nor a sandbox escalation (see
 *    `./bash-guard.ts`). fs-free by design.
 *
 * The harness routes every `ask` through `ctx.approval`; `allowed-once`
 * proceeds while `rejected` denies the call. Every non-blocking case delegates
 * via `next()` so later policy listeners still run.
 *
 * The two master switches are the `.volatile()` fields of the entry's `Config`,
 * so the browser-side settings card writes them live; everything else is
 * ordinary profile config.
 *
 * @module dsh-edit-approval
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-tools'
import type { PreToolDecision, ToolExecution } from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-fs'
import type {} from '@deepseek-ai/dsh-settings'
import { decideApproval, targetPathOf } from './guard.ts'
import { decideCommandApproval } from './bash-guard.ts'
import {
  DEFAULT_BASH_ALLOW,
  DEFAULT_BASH_APPROVAL,
  DEFAULT_BASH_TOOLS,
  DEFAULT_EDIT_APPROVAL,
  DEFAULT_TOOLS,
  approvalSettings,
  type ApprovalConfig,
} from './config.ts'

export {
  DEFAULT_BASH_ALLOW,
  DEFAULT_BASH_TOOLS,
  DEFAULT_TOOLS,
  DEFAULT_EDIT_APPROVAL,
  DEFAULT_BASH_APPROVAL,
} from './config.ts'

/** Stable Cordis plugin name. */
export const name = 'dsh-edit-approval'

/** Deployment configuration: the plugin entry's document. */
export interface Config extends ApprovalConfig {}

/**
 * The `Config` schema the host resolves and projects as this entry's form.
 *
 * Not annotated `z<Config>`: a `.volatile()` field makes the schema's input
 * side non-total, which that variance rejects. The volatile field set is
 * pinned by `tests/config.spec.ts` against the settings card's field list.
 */
export const Config = z.object({
  editEnabled: z.boolean().default(DEFAULT_EDIT_APPROVAL.enabled).volatile(),
  bashEnabled: z.boolean().default(DEFAULT_BASH_APPROVAL.enabled).volatile(),
  editTools: z.array(String).default([...DEFAULT_TOOLS]),
  editMinDiffLines: z.number().step(1).min(0).default(DEFAULT_EDIT_APPROVAL.minDiffLines),
  editIncludeCreate: z.boolean().default(DEFAULT_EDIT_APPROVAL.includeCreate),
  editIncludeDelete: z.boolean().default(DEFAULT_EDIT_APPROVAL.includeDelete),
  bashTools: z.array(String).default([...DEFAULT_BASH_TOOLS]),
  bashAllow: z.array(String).default([...DEFAULT_BASH_ALLOW]),
})

/** Narrow the tool's lossless JSON arguments to a plain record. */
function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

/**
 * The session workspace cwd for this call, verbatim. The fs tools resolve a
 * relative path against `header.cwd` exactly as spelled, so no canonicalization
 * happens here either.
 */
function sessionCwd(exec: ToolExecution): string | undefined {
  return exec.agent?.session.header.cwd
}

/**
 * The session's effective approval policy for one call: its own override, else
 * the service config default. Under `never` the plugin delegates instead of
 * emitting an ask the approval service would auto-reject.
 */
function resolvePolicy(exec: ToolExecution, approval: unknown): 'ask' | 'never' {
  if (exec.agent === undefined) return 'ask'
  const service = approval as
    | { overrideOf?(session: unknown): string | undefined; config?: { policy?: string } }
    | undefined
  const policy = service?.overrideOf?.(exec.agent.session) ?? service?.config?.policy ?? 'ask'
  return policy === 'never' ? 'never' : 'ask'
}

/** The approval service face the policy check reads (resolved lazily). */
function approvalService(scope: Context): unknown {
  return scope.get('approval')
}

/**
 * Mount the host plugin: the settings-card policy and the `tools/pre-execute`
 * interception dispatching to the edit or the bash guard by tool name.
 *
 * @param ctx - plugin context.
 * @param config - the resolved entry configuration (live volatile references).
 */
export function apply(ctx: Context, config?: Config): void {
  const settings = config === undefined ? undefined : approvalSettings(config)

  // This bundle ships its own settings card, so opt the entry out of a
  // schema-generated page. The owner MUST be this plugin's fiber: the policy is
  // looked up by `entry.fiber`.
  ctx.inject(['settings'], (child) => {
    child.effect(
      () => child.settings.configure({ auto: false }, ctx.fiber),
      'dsh-edit-approval page policy',
    )
  })

  // Awaiting `tools` and `fs` here (rather than in `inject`) keeps the plugin
  // loadable in a deployment without the file tools.
  ctx.inject(['tools', 'fs'], (scope) => {
    scope.on('tools/pre-execute', async (exec, next): Promise<PreToolDecision> => {
      if (settings === undefined) return next()
      const edit = settings.loadEdit()
      const bash = settings.loadBash()
      const editActive = edit.enabled && edit.tools.includes(exec.name)
      const bashActive = bash.enabled && bash.tools.includes(exec.name)
      if (!editActive && !bashActive) return next()
      if (resolvePolicy(exec, approvalService(scope)) === 'never') return next()
      const args = asRecord(exec.arguments)
      if (args === undefined) return next()
      // Bash branch: fs-free judgment. Edit wins on a tool-name overlap.
      if (bashActive && !editActive) {
        const decision = decideCommandApproval({ settings: bash, toolName: exec.name, args })
        if (decision.kind === 'ask') return { kind: 'ask', reason: decision.reason }
        return next()
      }
      if (exec.name === 'str_replace_editor' && args.command === 'view') return next()
      const filePath = targetPathOf(exec.name, args)
      if (filePath === undefined) return next()
      try {
        const cwd = sessionCwd(exec)
        const target = await scope.fs.resolve(filePath, {
          ...cwd !== undefined ? { cwd } : {},
          signal: exec.signal,
        })
        const info = await scope.fs.stat(target, exec.signal)
        // A directory or special file: the tool fails on its own; do not block.
        if (info !== undefined && info.type !== 'file') return next()
        const exists = info !== undefined
        const current = exists ? await scope.fs.readText(target, exec.signal) : ''
        const decision = decideApproval({ settings: edit, toolName: exec.name, args, current, exists })
        if (decision.kind === 'ask') return { kind: 'ask', reason: decision.reason }
        return next()
      } catch (error) {
        // Preview failure must never break the underlying tool call.
        scope.logger.warn(`dsh-edit-approval: preview failed for ${exec.name}: ${String(error)}`)
        return next()
      }
    })
  })
}
