/// <reference lib="webworker" />
import { pipeline } from '@huggingface/transformers'
import { whisperWordsFromOutput } from '../shared/playlist'

// Worker dedicato: Whisper gira qui, così la pagina resta reattiva e si può annullare.
let transcriberPromise: Promise<any> | null = null
let lastProgressAt = 0

type TranscribeMessage = { type: 'transcribe'; id: number; audio: Float32Array }

function postProgress(
  data: { type: 'progress'; file?: string; loaded?: number; total?: number } | { type: 'ready' },
) {
  ;(self as unknown as Worker).postMessage(data)
}

async function getTranscriber(): Promise<any> {
  if (!transcriberPromise) {
    transcriberPromise = pipeline('automatic-speech-recognition', 'Xenova/whisper-tiny', {
      // La revisione "output_attentions" serve per avere i tempi parola per parola.
      revision: 'output_attentions',
      // Nel browser il modello predefinito è quantizzato (q8): qui serve quello
      // completo, perché la versione quantizzata sbaglia molte parole cantate.
      dtype: 'fp32',
      progress_callback: (info: any) => {
        if (!info || info.status !== 'progress') return
        const now = Date.now()
        if (now - lastProgressAt < 120) return
        lastProgressAt = now
        if (typeof info.loaded === 'number' && typeof info.total === 'number' && info.total > 0) {
          postProgress({
            type: 'progress',
            file: typeof info.file === 'string' ? info.file : undefined,
            loaded: info.loaded,
            total: info.total,
          })
        }
      },
    }).catch((error: unknown) => {
      transcriberPromise = null
      throw error
    })
  }
  return transcriberPromise
}

self.addEventListener('message', (event: MessageEvent<TranscribeMessage>) => {
  const data = event.data
  if (!data || data.type !== 'transcribe' || typeof data.id !== 'number') return
  void (async () => {
    try {
      const firstLoad = !transcriberPromise
      const transcriber = await getTranscriber()
      if (firstLoad) postProgress({ type: 'ready' })
      const output = await transcriber(data.audio, {
        return_timestamps: 'word',
        language: null,
      })
      const words = whisperWordsFromOutput(output)
      ;(self as unknown as Worker).postMessage({ type: 'result', id: data.id, words })
    } catch (error) {
      ;(self as unknown as Worker).postMessage({
        type: 'result',
        id: data.id,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  })()
})
