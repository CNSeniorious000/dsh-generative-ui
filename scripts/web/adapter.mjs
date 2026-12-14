import { LlmAdapter } from "@deepseek-ai/dsh-llm";
import { existsSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

export const name = "card-fixture";
export const inject = ["workspaceRegistry", "llm"];

// The browser releases each frame after interacting with the previous one. A single
// completed fence would never exercise partial-react's renderToString preflight.
async function waitFor(file, requestSignal) {
  const timeout = AbortSignal.timeout(60000);
  const signal = requestSignal ? AbortSignal.any([requestSignal, timeout]) : timeout;
  while (!existsSync(file)) await delay(25, undefined, { signal });
}

class CardAdapter extends LlmAdapter {
  providerInfo(provider) {
    return { id: provider, name: "Card fixture" };
  }
  async listModels(provider) {
    return [{ provider, id: "counter", name: "Counter" }];
  }
  async *stream(request) {
    if (!JSON.stringify(request.messages).includes("# Generative UI")) throw new Error("Missing Generative UI prompt");
    const delta = (text) => ({ type: "text-delta", index: 0, text });
    yield delta('A counter\n\n```ui4a/tsx\nimport {useState} from "react"\nexport default function Card(){const [n,setN]=useState(0);return <section><button onClick={()=>setN(n+1)}>Clicks {n}</button>\n');
    await waitFor("update", request.signal);
    yield delta("<span>Second frame</span>\n");
    await waitFor("finish", request.signal);
    yield delta("<span>Last frame</span></section>}\n```\n");
    yield { type: "finish", reason: { kind: "stop" } };
  }
}

export async function apply(ctx) {
  await ctx.workspaceRegistry.initializeDefault(async () => process.cwd());
  ctx.effect(() => ctx.llm.registerAdapter(["card-fixture"], new CardAdapter()));
}
