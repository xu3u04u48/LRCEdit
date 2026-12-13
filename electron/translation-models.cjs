const defaultRelease = 'b7336';
const atomicRelease = 'atomic-v0.1.66-r5';
const noThinking = { temperature: 0.7, top_p: 0.8, top_k: 20, min_p: 0, seed: 1, repeat_penalty: 1 };
const qwenThinking = { temperature: 0.6, top_p: 0.95, top_k: 20, min_p: 0 };
const gemmaSampling = { temperature: 1, top_p: 0.95, top_k: 64 };
const qwen4Shards = [
  { file: 'Qwen4-35B-A3B-AD-IQ3_S-00001-of-00002.gguf', size: 19330031904, hash: 'bd69028f80a14bb19aa57e4ed9be981c1014ab378526c48af6135ad3c356ed62' },
  { file: 'Qwen4-35B-A3B-AD-IQ3_S-00002-of-00002.gguf', size: 11520258240, hash: '49b857ad091ade192fedea77effbb613853803ec78cf2a021d0502106ad089' }
];
const models = {
  'qwen-4b': {
    label: 'Qwen3 4B Instruct · Q4_K_M', file: 'Qwen_Qwen3-4B-Instruct-2507-Q4_K_M.gguf', size: 2497280736,
    hash: '2fde00ce69dd4899c70d020845e2638353015bba0fdf161b3eb965f2bca4464e', source: 'Qwen／bartowski',
    repo: 'bartowski/Qwen_Qwen3-4B-Instruct-2507-GGUF', revision: 'ae44f08e1392f39c0e474af10c3ff8355c8b6688',
    architecture: 'qwen3', parameters: '4B', quantization: 'Q4_K_M', contextSize: 16384, gpuLayers: 99,
    sampling: noThinking, thinking: false
  },
  'qwen-8b': {
    label: 'Qwen3 8B · Q4_K_M', file: 'Qwen3-8B-Q4_K_M.gguf', size: 5027783488,
    hash: 'd98cdcbd03e17ce47681435b5150e34c1417f50b5c0019dd560e4882c5745785', source: 'Qwen',
    repo: 'Qwen/Qwen3-8B-GGUF', revision: '7c41481f57cb95916b40956ab2f0b139b296d974',
    architecture: 'qwen3', parameters: '8B', quantization: 'Q4_K_M', contextSize: 16384, gpuLayers: 24,
    thinking: true, sampling: noThinking, thinkingSampling: qwenThinking,
    note: '8B 的 GPU 模式採 CPU／GPU 混合運算，以降低顯存需求。'
  },
  'qwen-14b': {
    label: 'Qwen3 14B · Q4_K_M', file: 'Qwen3-14B-Q4_K_M.gguf', size: 9001752960,
    hash: '500a8806e85ee9c83f3ae08420295592451379b4f8cf2d0f41c15dffeb6b81f0', source: 'Qwen',
    repo: 'Qwen/Qwen3-14B-GGUF', revision: 'c75e7b2d0234068f674a1bacf548ea32e27ccd29',
    architecture: 'qwen3', parameters: '14B', quantization: 'Q4_K_M', contextSize: 16384, gpuLayers: 20,
    batchThreads: 12, flashAttention: 'on',
    thinking: true, sampling: noThinking, thinkingSampling: qwenThinking,
    note: '14B 的 GPU 模式採 CPU／GPU 混合運算，建議使用 32 GB 系統記憶體；速度取決於硬體。'
  },
  'gemma-4-12b': {
    label: 'Gemma 4 12B IT · QAT Q4_0', file: 'gemma-4-12b-it-qat-q4_0.gguf', size: 6975879296,
    hash: '93567e57a8fe10b23569b9d9ec38cd005deedf71e29477c421a4b83f418a538b', source: 'Google',
    repo: 'google/gemma-4-12B-it-qat-q4_0-gguf', revision: '29d097773436b69ff9feafd636ab4cf873786537', release: 'b12977',
    architecture: 'gemma4', parameters: '12B', quantization: 'QAT Q4_0', gpuLayers: 32, contextSize: 16384,
    thinking: true, reasoningBudget: 768, sampling: gemmaSampling, note: 'Gemma 4 12B 的 GPU 模式使用 CPU／GPU 混合運算。'
  },
  'qwen4-35b': {
    label: 'Qwen4 35B A3B · AD-IQ3_S', file: qwen4Shards[0].file,
    size: qwen4Shards.reduce((sum, shard) => sum + shard.size, 0), shards: qwen4Shards, source: 'AtomicChat',
    repo: 'AtomicChat/Qwen4-35B-A3B-GGUF', revision: '60ab358dc553f33fccf14b8bc0e1f4df824731a5',
    release: atomicRelease, engineLabel: 'Atomic Engine 0.1.66 r5',
    contextSize: 8192, thinking: false, sampling: noThinking,
    note: 'Qwen4 使用 NVIDIA CUDA 13，建議將權重保存在 SSD。'
  }
};

const profiles = {
  standard: { label: '忠實翻譯', description: '依全曲原意翻譯，保留語氣、細節與敘事視角。' },
  lyrics: { label: '歌詞潤飾', description: '依全曲原意翻譯，兼顧譯文的語氣、情緒與閱讀節奏。' }
};

const legacyEngines = {
  gpu: { label: 'NVIDIA GPU · CUDA 12.4', assets: [
    { file: 'llama-b7336-bin-win-cuda-12.4-x64.zip', size: 200553613, hash: 'a22f635106a7a45276ae4ef7a1b0e5b4eefa2c4effc0a86210b05442db1eaa43' },
    { file: 'cudart-llama-bin-win-cuda-12.4-x64.zip', size: 391443627, hash: '8c79a9b226de4b3cacfd1f83d24f962d0773be79f1e7b75c6af4ded7e32ae1d6' }
  ] },
  cpu: { label: 'CPU · 通用模式', assets: [
    { file: 'llama-b7336-bin-win-cpu-x64.zip', size: 17030536, hash: '12790a4d81585a8a8d0d796d99e48d36a9eed2717a3c25492d2b471897aea382' }
  ] }
};

const releases = {
  [defaultRelease]: legacyEngines,
  [atomicRelease]: {
    gpu: { label: 'NVIDIA GPU · CUDA 13', entrypoint: 'strata-poly.exe', assets: [
      { file: 'atomic-engine-0.1.66-windows-x86_64-cuda13.zip', size: 508350165,
        hash: '1eda7d41a1acbeb90c6abcc9013f38ff7bf778f3a0034b64a36a5dac34fd91b9',
        url: 'https://github.com/AtomicBot-ai/atomic-engine/releases/download/atomic-v0.1.66-r5/atomic-engine-0.1.66-windows-x86_64-cuda13.zip' }
    ] }
  },
  b12977: {
    gpu: { label: legacyEngines.gpu.label, assets: [
      { file: 'llama-b12977-bin-win-cuda-12.4-x64.zip', size: 375547503, hash: '0a95aeee1a1289fb88b982f40885d9a404a5d924d127c8f8b75e6242a24a9591' },
      legacyEngines.gpu.assets[1]
    ] },
    cpu: { label: legacyEngines.cpu.label, assets: [
      { file: 'llama-b12977-bin-win-cpu-x64.zip', size: 25598865, hash: '1c61e1b217253870cd32b1f8b066c8d9873776b30a3f26720f33468361dd78f8' }
    ] }
  }
};

function chatOptions(id, thinking) {
  const model = models[id];
  return {
    template: model.thinking ? { chat_template_kwargs: { enable_thinking: thinking } } : undefined,
    sampling: thinking && model.thinkingSampling ? model.thinkingSampling : model.sampling
  };
}

module.exports = { models, profiles, releases, defaultRelease, atomicRelease, chatOptions };
