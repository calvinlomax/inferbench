// Each row is [name, Ollama tag, quantization, decimal GB, total B, active B, KV layout].
// KV layout is [layers, heads, head dim, full layers?, sliding window?, fixed GiB?, full KV width?].
// Sizes are rounded as published on Ollama. Dense models use total B for active B.
const catalog = [
  // Original builds
  ['Qwen3 0.6B','qwen3:0.6b-q4_K_M','Q4_K_M',0.523,0.6,0.6,[28,8,128]],
  ['Llama 3.2 1B','llama3.2:1b-instruct-q4_K_M','Q4_K_M',0.808,1.24,1.24,[16,8,64]],
  ['DeepSeek-R1 Distill 1.5B','deepseek-r1:1.5b-qwen-distill-q4_K_M','Q4_K_M',1.1,1.78,1.78,[28,2,128]],
  ['Qwen3 1.7B','qwen3:1.7b-q4_K_M','Q4_K_M',1.4,1.7,1.7,[28,8,128]],
  ['Llama 3.2 3B','llama3.2:3b-instruct-q4_K_M','Q4_K_M',2.0,3.21,3.21,[28,8,128]],
  ['Qwen3 4B','qwen3:4b-instruct-2507-q4_K_M','Q4_K_M',2.5,4,4,[36,8,128]],
  ['Llama 3.1 8B','llama3.1:8b-instruct-q4_K_M','Q4_K_M',4.9,8.03,8.03,[32,8,128]],
  ['Qwen3 8B','qwen3:8b-q4_K_M','Q4_K_M',5.2,8.2,8.2,[36,8,128]],
  ['Llama 3.1 8B','llama3.1:8b-instruct-q8_0','Q8_0',8.5,8.03,8.03,[32,8,128]],
  ['Qwen3 14B','qwen3:14b-q4_K_M','Q4_K_M',9.3,14.8,14.8,[40,8,128]],
  ['gpt-oss 20B','gpt-oss:20b','MXFP4 experts',14,21,3.6,[24,8,64,12,128]],
  ['Qwen3 30B-A3B','qwen3:30b-a3b-q4_K_M','Q4_K_M',19,30.5,3.3,[48,4,128]],
  ['Qwen3 32B','qwen3:32b-q4_K_M','Q4_K_M',20,32.8,32.8,[64,8,128]],
  ['Gemma 4 31B','gemma4:31b-it-q4_K_M','Q4_K_M',20,31,31,[60,16,256,10,1024,0,4*512]],
  ['Qwen3.5 35B-A3B','qwen3.5:35b-a3b-q4_K_M','Q4_K_M',22,35,3,[10,2,256,10,0,0.08]],
  ['Llama 3.1 70B','llama3.1:70b-instruct-q4_K_M','Q4_K_M',43,70.6,70.6,[80,8,128]],
  ['gpt-oss 120B','gpt-oss:120b','MXFP4 experts',65,117,5.1,[36,8,64,18,128]],
  ['Qwen3 235B-A22B','qwen3:235b-a22b-q4_K_M','Q4_K_M',142,235,22,[94,4,128]],
  ['Llama 3.1 405B','llama3.1:405b-instruct-q4_K_M','Q4_K_M',243,405,405,[126,8,128]],
  ['DeepSeek-R1 671B','deepseek-r1:671b-q4_K_M','Q4_K_M',404,671,37,[61,1,288]],

  // Qwen2.5 Instruct
  // https://ollama.com/library/qwen2.5/tags
  // https://qwenlm.github.io/blog/qwen2.5/
  ['Qwen2.5 0.5B Instruct','qwen2.5:0.5b-instruct-q4_K_M','Q4_K_M',0.398,0.494,0.494,[24,2,64]],
  ['Qwen2.5 3B Instruct','qwen2.5:3b-instruct-q4_K_M','Q4_K_M',1.9,3.09,3.09,[36,2,128]],
  ['Qwen2.5 7B Instruct','qwen2.5:7b-instruct-q4_K_M','Q4_K_M',4.7,7.61,7.61,[28,4,128]],
  ['Qwen2.5 14B Instruct','qwen2.5:14b-instruct-q4_K_M','Q4_K_M',9,14.7,14.7,[48,8,128]],
  ['Qwen2.5 32B Instruct','qwen2.5:32b-instruct-q4_K_M','Q4_K_M',20,32.5,32.5,[64,8,128]],
  ['Qwen2.5 72B Instruct','qwen2.5:72b-instruct-q4_K_M','Q4_K_M',47,72.7,72.7,[80,8,128]],

  // Qwen2.5 Coder Instruct
  // https://ollama.com/library/qwen2.5-coder/tags
  // https://huggingface.co/collections/Qwen/qwen25-coder
  ['Qwen2.5 Coder 1.5B','qwen2.5-coder:1.5b-instruct-q4_K_M','Q4_K_M',0.986,1.54,1.54,[28,2,128]],
  ['Qwen2.5 Coder 7B','qwen2.5-coder:7b-instruct-q4_K_M','Q4_K_M',4.7,7.61,7.61,[28,4,128]],
  ['Qwen2.5 Coder 14B','qwen2.5-coder:14b-instruct-q4_K_M','Q4_K_M',9,14.7,14.7,[48,8,128]],
  ['Qwen2.5 Coder 32B','qwen2.5-coder:32b-instruct-q4_K_M','Q4_K_M',20,32.5,32.5,[64,8,128]],

  // Additional general-purpose models
  // https://ollama.com/library/phi4-mini/tags
  // https://huggingface.co/microsoft/Phi-4-mini-instruct/blob/main/config.json
  ['Phi-4 Mini Instruct','phi4-mini:3.8b-q4_K_M','Q4_K_M',2.5,3.8,3.8,[32,8,128]],
  // https://ollama.com/library/mistral/tags
  // https://huggingface.co/mistralai/Mistral-7B-Instruct-v0.3/blob/main/config.json
  ['Mistral 7B Instruct v0.3','mistral:7b-instruct-v0.3-q4_K_M','Q4_K_M',4.4,7.25,7.25,[32,8,128]],
  // https://ollama.com/library/llama3.3/tags
  // https://huggingface.co/meta-llama/Llama-3.3-70B-Instruct/blob/main/config.json
  ['Llama 3.3 70B Instruct','llama3.3:70b-instruct-q4_K_M','Q4_K_M',43,70.6,70.6,[80,8,128]],

  // Gemma 3 uses one global layer per six layers. KV estimates are text-only.
  // https://ollama.com/library/gemma3/tags
  // https://arxiv.org/html/2503.19786v1
  ['Gemma 3 1B IT','gemma3:1b-it-q4_K_M','Q4_K_M',0.806,1,1,[26,1,256,4,512]],
  ['Gemma 3 4B IT','gemma3:4b-it-q4_K_M','Q4_K_M',3.4,4,4,[34,4,256,5,1024]],
  ['Gemma 3 12B IT','gemma3:12b-it-q4_K_M','Q4_K_M',8.2,12,12,[48,8,256,8,1024]],
  ['Gemma 3 27B IT','gemma3:27b-it-q4_K_M','Q4_K_M',17,27,27,[62,16,128,10,1024]],

  // DeepSeek-R1 distilled reasoning models
  // https://ollama.com/library/deepseek-r1/tags
  // https://huggingface.co/deepseek-ai/DeepSeek-R1
  ['DeepSeek-R1 Distill Qwen 7B','deepseek-r1:7b-qwen-distill-q4_K_M','Q4_K_M',4.7,7.61,7.61,[28,4,128]],
  ['DeepSeek-R1 Distill Qwen 14B','deepseek-r1:14b-qwen-distill-q4_K_M','Q4_K_M',9,14.7,14.7,[48,8,128]],
  ['DeepSeek-R1 Distill Qwen 32B','deepseek-r1:32b-qwen-distill-q4_K_M','Q4_K_M',20,32.5,32.5,[64,8,128]],
  ['DeepSeek-R1 Distill Llama 70B','deepseek-r1:70b-llama-distill-q4_K_M','Q4_K_M',43,70.6,70.6,[80,8,128]],

  // Q8 builds for comparing memory requirements against the existing Q4 builds
  // https://ollama.com/library/qwen3/tags
  // https://ollama.com/library/llama3.2/tags
  ['Qwen3 0.6B','qwen3:0.6b-q8_0','Q8_0',0.832,0.6,0.6,[28,8,128]],
  ['Qwen3 1.7B','qwen3:1.7b-q8_0','Q8_0',2.2,1.7,1.7,[28,8,128]],
  ['Qwen3 8B','qwen3:8b-q8_0','Q8_0',8.9,8.2,8.2,[36,8,128]],
  ['Qwen3 14B','qwen3:14b-q8_0','Q8_0',16,14.8,14.8,[40,8,128]],
  ['Llama 3.2 1B','llama3.2:1b-instruct-q8_0','Q8_0',1.3,1.24,1.24,[16,8,64]],
  ['Llama 3.2 3B','llama3.2:3b-instruct-q8_0','Q8_0',3.4,3.21,3.21,[28,8,128]],
];

// Per-build editorial notes live with catalog data. They describe only traits
// supported by the catalog, avoiding unverified runner compatibility claims.
for (const entry of catalog) {
  const [name,,quant,,total,active,layout] = entry;
  const [layers,heads,dim,full=layers,window=0,fixed=0,fullWidth=heads*dim] = layout;
  entry[7] = {
    description: `${name} is a ${active < total ? 'mixture-of-experts' : 'dense'} text model in the ${quant} build.`,
    qualitative: active < total
      ? `All ${total}B parameters must fit in memory, while roughly ${active}B are active per token. This can lower compute work without shrinking stored weights.`
      : `This dense build uses roughly ${total}B parameters per token. Its quantized weight file remains fixed as context and concurrency change.`,
    cache: `${layers} layers; ${heads} KV heads; ${dim} dimensions per head.${full < layers ? ` ${full} full-attention layers${window ? ` and a ${window}-token local window for the rest` : ''}.` : ''}${fixed ? ` Fixed state: ${fixed} GiB per sequence.` : ''}${fullWidth !== heads*dim ? ` Full-attention KV width: ${fullWidth}.` : ''}`,
    caution: 'Memory and native speed depend on the runner, kernel, driver and placement. The fit shown here is an estimate based on this build and your current inputs.'
  };
}
