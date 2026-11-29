import {
  CameraPosition,
  RealtimeConfiguration,
  RealtimeContext,
  RealtimeModel,
  RealtimeCameraPreset,
  VideoContentMode,
  XmaxClient,
  XmaxConfiguration,
  XmaxEnvironment,
  XmaxLoggerOption,
  XmaxRealtimeDualVideoView,
} from '@xmaxai/web-sdk'

const COW_REFERENCE = 'https://cdn.xmax.ai/images/playground/charx/charx_image13.jpeg?v=32&presetVersion=20261030'
const RECORD_MS = 15_000
const SAFETY_MS = 26_000

const container = document.getElementById('video-container')!
const button = document.getElementById('start') as HTMLButtonElement
const statusEl = document.getElementById('status')!
const logEl = document.getElementById('log')!

const report: Record<string, any> = {
  reference: COW_REFERENCE,
  requestedRecordMs: RECORD_MS,
  states: [],
  timings: [],
  uplink: [],
  downlink: [],
  errors: [],
  events: [],
}
;(window as any).__xmaxReport = report
;(window as any).__xmaxDone = false

function now() {
  return Math.round(performance.now())
}

function event(name: string, data: Record<string, any> = {}) {
  const item = { atMs: now(), name, ...data }
  report.events.push(item)
  const line = `${item.atMs}ms ${name}${Object.keys(data).length ? ' ' + JSON.stringify(data) : ''}`
  logEl.textContent += line + '\n'
  logEl.scrollTop = logEl.scrollHeight
  console.log(line)
}

function setStatus(text: string) {
  statusEl.textContent = text
  event('status', { text })
}

function pickMimeType() {
  const candidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp8',
    'video/webm',
  ]
  return candidates.find(type => MediaRecorder.isTypeSupported(type)) || ''
}

async function postReport() {
  try {
    await fetch('/report', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(report),
    })
  } catch (error) {
    console.error('report upload failed', error)
  }
}

async function start() {
  if (button.disabled) return
  button.disabled = true
  setStatus('fetching temporary key')

  const keyResponse = await fetch('/xmax-temp-key')
  if (!keyResponse.ok) throw new Error('temporary key endpoint failed')
  const { temporaryApiKey } = await keyResponse.json()

  const client = new XmaxClient(new XmaxConfiguration({
    apiKey: temporaryApiKey,
    environment: XmaxEnvironment.global,
    loggerOptions: XmaxLoggerOption.none,
  }))

  const realtime = client.createRealtimeManager(new RealtimeConfiguration({
    model: RealtimeModel.x2_1,
    isAdaptiveQualityEnabled: true,
  }))

  const videoView = new XmaxRealtimeDualVideoView({
    videoContentMode: VideoContentMode.fit,
  })
  videoView.attach(container)

  let recorder: MediaRecorder | undefined
  let chunks: Blob[] = []
  let finishing = false
  let recorderStopped: Promise<void> | undefined
  const startedAt = now()

  const finish = async (reason: string) => {
    if (finishing) return
    finishing = true
    event('finish-begin', { reason })
    setStatus('stopping and closing session')

    try {
      if (recorder && recorder.state !== 'inactive') {
        recorderStopped = new Promise(resolve => {
          recorder!.addEventListener('stop', () => resolve(), { once: true })
        })
        recorder.stop()
        await Promise.race([
          recorderStopped,
          new Promise(resolve => setTimeout(resolve, 1500)),
        ])
      }
    } catch (error) {
      report.errors.push({ stage: 'recorder-stop', message: String(error) })
    }

    try {
      await realtime.close()
      event('realtime-closed')
    } catch (error) {
      report.errors.push({ stage: 'close', message: String(error) })
    }

    try {
      if (chunks.length) {
        const blob = new Blob(chunks, { type: recorder?.mimeType || 'video/webm' })
        report.recordingBlobBytes = blob.size
        const upload = await fetch('/upload?filename=xmax-api-cow.webm', {
          method: 'POST',
          headers: { 'content-type': blob.type || 'video/webm' },
          body: blob,
        })
        report.upload = await upload.json()
        event('recording-uploaded', report.upload)
      } else {
        event('no-recording-chunks')
      }
    } catch (error) {
      report.errors.push({ stage: 'upload', message: String(error) })
    }

    report.finishedAtMs = now()
    report.totalHarnessMs = report.finishedAtMs - startedAt
    setStatus('done')
    ;(window as any).__xmaxDone = true
    await postReport()
  }

  const safetyTimer = window.setTimeout(() => {
    report.errors.push({ stage: 'safety', message: `safety timer fired after ${SAFETY_MS}ms` })
    void finish('safety-timeout')
  }, SAFETY_MS)

  await realtime.setStateListener(state => {
    report.states.push({ atMs: now(), state: state.connectionState, sessionID: state.sessionID, taskID: state.taskID, reasonKind: state.reason?.kind })
    event('state', { state: state.connectionState, reason: state.reason?.kind })
  })

  await realtime.setTimingListener(timing => {
    report.timings.push({ atMs: now(), ...timing })
    event('timing', timing as any)
  })

  await realtime.setUplinkVideoStatisticsListener(stats => {
    if (!stats) return
    report.uplink.push({ atMs: now(), ...stats })
  })

  await realtime.setDownlinkVideoStatisticsListener(stats => {
    if (!stats) return
    report.downlink.push({ atMs: now(), ...stats })
    event('downlink', {
      width: stats.width,
      height: stats.height,
      decode: stats.decodeFrameRate,
      render: stats.renderFrameRate,
      loss: stats.packetLossPercent,
      e2e: stats.endToEndDelayMs,
    })
  })

  realtime.setRemoteMediaTracksListener(tracks => {
    event('remote-tracks', { hasVideo: Boolean(tracks?.videoTrack), hasAudio: Boolean(tracks?.audioTrack), bindingID: tracks?.bindingID })
    if (!tracks?.videoTrack || recorder || finishing) return

    try {
      const mediaStream = new MediaStream()
      mediaStream.addTrack(tracks.videoTrack)
      if (tracks.audioTrack) mediaStream.addTrack(tracks.audioTrack)
      const mimeType = pickMimeType()
      recorder = new MediaRecorder(mediaStream, {
        mimeType,
        videoBitsPerSecond: 8_000_000,
      })
      chunks = []
      recorder.addEventListener('dataavailable', event => {
        if (event.data.size) chunks.push(event.data)
      })
      recorder.start(500)
      report.recorder = {
        mimeType: recorder.mimeType,
        videoBitsPerSecond: 8_000_000,
        startedAtMs: now(),
      }
      event('recorder-started', { mimeType: recorder.mimeType })
      window.setTimeout(() => void finish('record-duration-complete'), RECORD_MS)
    } catch (error) {
      report.errors.push({ stage: 'recorder-start', message: String(error) })
      void finish('recorder-start-failed')
    }
  })

  setStatus('opening camera')
  const localStream = await realtime.createLocalCameraStream({
    preset: RealtimeCameraPreset.resolution1920x1080,
    position: CameraPosition.front,
    useMicrophone: false,
  })
  videoView.localTrack = localStream.videoTrack
  event('camera-stream-created')

  setStatus('starting generation')
  const remoteStream = await realtime.startGeneration({
    localStream,
    context: new RealtimeContext({
      prompt: 'Replace the person in the video with the character in the reference image',
      referencePath: COW_REFERENCE,
    }),
    faceRestoration: false,
  })
  videoView.remoteTrack = remoteStream.videoTrack
  event('generation-call-returned')
}

button.addEventListener('click', () => {
  start().catch(async error => {
    report.errors.push({ stage: 'start', message: error instanceof Error ? error.message : String(error) })
    event('fatal-error', { message: report.errors.at(-1).message })
    ;(window as any).__xmaxDone = true
    await postReport()
  })
})
