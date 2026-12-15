# 0005. Block Hermes when Ollama reports no context size?

Status: **Open**. Recommendation: block.

## Context

Hermes Agent needs a model with at least 64K tokens of context. Ollama's OpenAI-style endpoint ignores the context size a client asks for, so Hermes could believe it has 64K while Ollama runs the model at 16K or less. [PR #22](https://github.com/MusubiResearch/elakyn/pull/22) asks Ollama what it really loaded (or what the Modelfile sets) and refuses to give Hermes a model under the floor.

If Ollama doesn't report a size at all, the helper still starts today, and the size is left for Hermes to infer.

## Options

1. **Block.** No reported size, no Hermes. `/status` says how to set one (a Modelfile with `PARAMETER num_ctx 65536`, or `OLLAMA_CONTEXT_LENGTH=65536`).
2. **Infer.** Start Hermes and let it guess, as today.

## Recommendation

Block. A wrong guess fails late and quietly: Ollama trims the prompt and Hermes works from a cut-off view, which is hard to diagnose. A clear refusal with the fix is cheaper for the user. The cost is that some working setups that don't report a size will need one extra line of config.

## To close this

Pick an option, change `hermesHelper` in `packages/kin/src/spools/hermes.ts` to match, add a test, and mark this record Accepted.
