import { Rpc } from "@opencode/plugin/rpc"

const windowSchema = {
  type: "object",
  properties: {
    id: { type: "string" },
    label: { type: "string" },
    percent: { type: "number" },
    status: { type: "string" },
    resetsAt: { type: "string" },
    limitUsd: { type: "number" },
    usedUsd: { type: "number" },
    remainingUsd: { type: "number" },
  },
  required: ["id", "label", "percent", "status"],
} as const

const usageSchema = {
  type: "object",
  properties: {
    ok: { type: "boolean" },
    error: { type: "string" },
    windows: { type: "array", items: windowSchema },
  },
  required: ["ok"],
} as const

const balanceSchema = {
  type: "object",
  properties: {
    ok: { type: "boolean" },
    error: { type: "string" },
    availableUsd: { type: "number" },
    balanceUsd: { type: "number" },
    creditLimitUsd: { type: "number" },
    billingMode: { type: "string" },
    mode: { type: "string" },
  },
  required: ["ok"],
} as const

const planSchema = {
  type: "object",
  properties: {
    ok: { type: "boolean" },
    error: { type: "string" },
    termEndsAt: { type: "string" },
    useBalance: { type: "boolean" },
    cancelAtPeriodEnd: { type: "boolean" },
    resumability: { type: "string" },
    product: { type: "string" },
    renewalProduct: { type: "string" },
    currency: { type: "string" },
  },
  required: ["ok"],
} as const

const input = {
  type: "object",
  properties: {
    force: { type: "boolean" },
  },
} as const

const output = {
  type: "object",
  properties: {
    ok: { type: "boolean" },
    fetchedAt: { type: "number" },
    error: { type: "string" },
    usage: usageSchema,
    balance: balanceSchema,
    plan: planSchema,
  },
  required: ["ok", "fetchedAt", "usage", "balance", "plan"],
} as const

export const UsageRpc = Rpc.define({
  id: "opencode-usage",
  methods: {
    usage: { input, output },
    refresh: { input, output },
  },
  events: {},
})
