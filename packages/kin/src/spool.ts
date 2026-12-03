// Every harness in her rack is driven through these five calls.
import type { Item } from "./core.ts";
export interface Brief { mission: string; thread: string; goal: string; context: string }
export interface SpoolResult { output: string; writes: Omit<Item, "status">[] }
export interface Spool {
  id: string; version: string;
  start(): Promise<void>;            // pre-heat: launch headless
  brief(b: Brief): Promise<void>;    // hand over the delta, not the whole history
  run(): AsyncIterable<string>;      // stream its work
  harvest(): Promise<SpoolResult>;   // everything it wrote, tagged, for the intake scan
  sleep(): Promise<void>;            // park warm or shut down
}
