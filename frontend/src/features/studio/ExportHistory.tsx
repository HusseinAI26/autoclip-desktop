import { useTranslation } from 'react-i18next'
import { getLocale } from '../../i18n'
import StudioDownloadLink from './StudioDownloadLink'
import { Link } from 'react-router-dom'
import { RenderJob } from './types'
import { Btn, Dialog, ProgressLine } from '../../ui'
export default function ExportHistory({ projectId, jobs, open, onClose, cancelling, onCancel, actionError }: { projectId: string; jobs: RenderJob[]; open: boolean; onClose: () => void; cancelling?: boolean; actionError?: string; onCancel?: (jobId: string) => void }) {
  const { t } = useTranslation()
  return <Dialog open={open} onClose={onClose} title={t("Export history")} description={t("Each export keeps its video and draft version.")}>
    {actionError && <p className="studio-error" role="alert">{actionError}</p>}
    {!jobs.length && <p className="studio-muted">{t("No exports yet. Select a draft to export.")}</p>}
    {jobs.map(job => <div key={job.job_id} className="studio-history-row"><b>{job.title}</b><span className="studio-muted">V{job.revision} · {new Date(job.created_at).toLocaleString(getLocale())}</span>
      <code className="studio-muted">{job.job_id}</code>
      {job.status === 'queued' && !job.variant_links?.length && onCancel && <Btn size="sm" disabled={cancelling} onClick={() => onCancel(job.job_id)}>{t('Cancel queued export')}</Btn>}
      {job.status === 'cancelled' ? <span role="status">{t('Export cancelled')}</span> : job.status === 'completed' ? <><StudioDownloadLink className="ac-btn" projectId={projectId} jobId={job.job_id}/><Link className="studio-link" to={`/project/${projectId}/publish/studio-${job.job_id}`}>{t("Publish this version")}</Link>{
        job.result?.stock_footage?.status === 'applied' && job.result.stock_footage.source &&
        <a className="studio-link" href={job.result.stock_footage.source} target="_blank" rel="noreferrer">
          {t('Stock footage by {{credit}}', { credit: job.result.stock_footage.credit || 'Pexels' })}
        </a>
      }{job.result?.warnings?.map(w => <p className="studio-muted" key={w}>{t(w)}</p>)}</> : job.status === 'failed' ? <p className="studio-error">{t(job.error || '')}</p> : <><ProgressLine percent={job.percent} /><span className="studio-muted">{t(job.status === 'queued' ? "Queued" : "Rendering")} · {job.percent}%</span></>}
    </div>)}
  </Dialog>
}
