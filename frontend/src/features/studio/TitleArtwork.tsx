import { useTranslation } from 'react-i18next'
import { t } from '../../i18n'
import { useEffect, useState } from 'react'
import { studioApi } from './api'
import { Draft } from './types'
import { evaluateScalarKeyframes } from './keyframes'

export default function TitleArtwork({projectId, draft, currentTime}: {projectId:string; draft:Draft; currentTime:number}) {
  useTranslation()
  const [image,setImage]=useState('')
  const [mask,setMask]=useState('')
  const [error,setError]=useState('')
  const [retry,setRetry]=useState(0)
  const signature=JSON.stringify([draft.hook,draft.title_style,draft.title_template_version,draft.title_font_family,draft.title_typography,draft.aspect,draft.canvas_size,draft.title_scale,draft.title_scale_x,draft.title_scale_y,draft.title_y,draft.title_rotation,draft.title_accent])
  useEffect(()=>{
    const controller=new AbortController()
    const urls:string[]=[]
    setImage('');setMask('');setError('')
    const timer=setTimeout(()=>{
      Promise.all([studioApi.titlePreview(projectId,draft,controller.signal), draft.title_style==='frosted'?studioApi.titlePreview(projectId,draft,controller.signal,'backdrop'):Promise.resolve(null)]).then(([blob,backdrop])=>{
        if(controller.signal.aborted)return
        const url=URL.createObjectURL(blob);urls.push(url);setImage(url)
        if(backdrop){const maskUrl=URL.createObjectURL(backdrop);urls.push(maskUrl);setMask(maskUrl)}
      }).catch(async e=>{
        if(controller.signal.aborted)return
        let message=t("Text preview temporarily unavailable")
        try { if(e?.response?.data instanceof Blob) message=JSON.parse(await e.response.data.text()).detail || message } catch { /* Keep actionable generic error. */ }
        if(!controller.signal.aborted)setError(message)
      })
    },250)
    return ()=>{clearTimeout(timer);controller.abort();urls.forEach(url=>URL.revokeObjectURL(url))}
  },[projectId,signature,retry])
  const localTime = Math.max(0, currentTime - (draft.scenes[0]?.start ?? 0))
  const baseY = draft.title_y ?? .12
  const titleY = evaluateScalarKeyframes(draft.title_y_keyframes ?? [], localTime, baseY)
  const baseRotation = draft.title_rotation ?? 0
  const titleRotation = evaluateScalarKeyframes(draft.title_rotation_keyframes ?? [], localTime, baseRotation)
  const titleOpacity = evaluateScalarKeyframes(draft.title_opacity_keyframes ?? [], localTime, draft.title_opacity ?? 1)
  const titleX = draft.title_x ?? .5
  const animatedTitleX = evaluateScalarKeyframes(draft.title_x_keyframes ?? [], localTime, titleX)
  const transform = `translate(${(animatedTitleX - .5) * 100}%, ${(titleY - baseY) * 100}%) rotate(${titleRotation - baseRotation}deg)`
  return <>
    {mask && <div className="studio-title-backdrop" style={{
      maskImage: `url(${mask})`, WebkitMaskImage: `url(${mask})`, opacity: titleOpacity, transform,
    }} />}
    {image && <img className="studio-title-art" src={image} alt={draft.hook}
      style={{opacity: titleOpacity, mixBlendMode: draft.title_blend_mode ?? 'normal', transform}} />}
    {error && <div className="studio-title-status" role="alert">{error}<button type="button" onClick={()=>setRetry(v=>v+1)}>{t("Retry")}</button></div>}
    {!image && !error && <span className="studio-title-status">{t("Generating text preview…")}</span>}
  </>
}




