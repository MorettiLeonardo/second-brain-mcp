// Stands in for Workers AI and Vectorize, which have no local version. Runs in the Workers runtime.
import { WorkerEntrypoint } from "cloudflare:workers";

// A "meaning" is one of these groups of words. Real vectors have 1024 numbers, these have one per group.
const MEANINGS = [/cachorro|puppy/i, /dinheiro|money/i, /viagem|trip/i];

const stored = new Map<string, number[]>();
let failing = false;
let largestRequest = 0;

export default class extends WorkerEntrypoint {
  // ---------- Workers AI ----------
  async run(_model: string, { text }: { text: string[] }) {
    if (failing) throw new Error("out of neurons");
    largestRequest = Math.max(largestRequest, text.length);
    return { data: text.map((one) => MEANINGS.map((meaning) => (meaning.test(one) ? 1 : 0))) };
  }

  // ---------- Vectorize ----------
  async upsert(vectors: { id: string; values: number[] }[]) {
    for (const { id, values } of vectors) stored.set(id, values);
  }
  async deleteByIds(ids: string[]) {
    for (const id of ids) stored.delete(id);
  }
  async query(vector: number[], { topK }: { topK: number }) {
    const dot = (a: number[], b: number[]) => a.reduce((sum, value, i) => sum + value * b[i], 0);
    const cosine = (values: number[]) => dot(vector, values) / Math.sqrt(dot(vector, vector) * dot(values, values)) || 0;
    const matches = [...stored].map(([id, values]) => ({ id, score: cosine(values) }));
    return { matches: matches.sort((a, b) => b.score - a.score).slice(0, topK) };
  }

  // ---------- For the tests ----------
  async fetch(request: Request) {
    const { pathname } = new URL(request.url);
    if (pathname === "/fail") failing = true;
    if (pathname === "/recover") failing = false;
    if (pathname === "/put-back") for (const id of await request.json<string[]>()) stored.set(id, [1, 0, 0]);
    return Response.json({ ids: [...stored.keys()], largestRequest });
  }
}
