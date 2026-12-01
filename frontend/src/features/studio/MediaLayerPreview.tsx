import { useEffect, useRef } from 'react'
import { mediaLength, type MediaAsset, type MediaLayer } from './studioMedia'

interface PreviewProps {
  layers: MediaLayer[]
  assets: MediaAsset[]
  file: (id: string) => string
  time: number
  length: number
  playing: boolean
  muted: boolean
}

export default function MediaLayerPreview({ layers, assets, file, time, length, playing, muted }: PreviewProps) {
  return <div className="studio-media-overlay" aria-hidden="true">
    {layers.map(layer => {
      const asset = assets.find(item => item.id === layer.asset_id)
      if (!asset || asset.missing || time < layer.start) return null
      const duration = mediaLength(layer, asset, length)
      const offset = time - layer.start
      if (duration < .05 || offset >= duration || (layer.role === 'sound' && layer.muted)) return null
      const url = file(asset.id)
      const className = 'studio-media-picture studio-media-picture--' + layer.role
      if (asset.kind === 'image') {
        if (layer.role !== 'sticker') return <img key={layer.id} src={url} className={className} alt="" />
        const size = (layer.sticker_size ?? .20) * 100 + '%'
        const bounce = layer.sticker_motion === 'bounce' ? 6 * Math.abs(Math.sin(2 * Math.PI * offset)) : 0
        return <img key={layer.id} src={url} alt="" style={{ position: 'absolute', left: (layer.sticker_x ?? .5) * 100 + '%', top: ((layer.sticker_y ?? .5) * 100 - bounce) + '%',
          width: size, height: size, objectFit: 'contain', transform: 'translate(-50%, -50%)' }} />
      }
      const fade = Math.min(layer.fade, duration / 2)
      const envelope = fade ? Math.min(1, offset / fade, (duration - offset) / fade) : 1
      return <TimedMedia key={layer.id} audio={asset.kind === 'audio'} src={url} className={className}
        time={offset} playing={playing} muted={muted || asset.kind === 'video'} volume={layer.gain * envelope} />
    })}
  </div>
}

function TimedMedia({ audio, src, className, time, playing, muted, volume }: {
  audio: boolean; src: string; className: string; time: number; playing: boolean; muted: boolean; volume: number
}) {
  const player = useRef<HTMLMediaElement | null>(null)
  const sync = () => {
    const element = player.current
    if (!element || !element.readyState) return
    if (Math.abs(element.currentTime - time) > (playing ? .15 : .025)) {
      element.currentTime = Math.min(time, element.duration)
    }
  }
  useEffect(() => {
    sync()
    if (player.current && audio) player.current.volume = volume
  })
  useEffect(() => {
    const element = player.current
    if (!element) return
    if (playing) void element.play().catch(() => { /* The main transport can be resumed by the user. */ })
    else element.pause()
  }, [playing, src])
  return audio
    ? <audio ref={element => { player.current = element }} src={src} muted={muted} onLoadedMetadata={sync} />
    : <video ref={element => { player.current = element }} src={src} muted playsInline className={className}
        onLoadedMetadata={sync} />
}
