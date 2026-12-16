import { useEffect, useState, useRef } from 'react'
import {
  Download,
  Maximize2,
  Minus,
  Plus,
  Scan,
  X,
  Copy,
  Check,
  FileBox,
} from 'lucide-react'
import { picture, size, title } from '../workflow/names'
import type { DrawingFile } from '@dsh/shared/types/workflow'
type Props = {
  file: DrawingFile
  url: (id: string, download?: boolean) => string
}
export function Viewer({ file: f, url }: Props) {
  const [zoom, scale] = useState(1),
    [pos, move] = useState([0, 0]),
    [wide, expand] = useState(false),
    [failed, fail] = useState(false),
    [copied, copy] = useState(false)
  const drag = useRef<number[] | null>(null)
  const fit = () => {
    move([0, 0])
    scale(1)
  }
  const change = (factor: number) => {
    const z = Math.min(12, Math.max(1, zoom * factor))
    if (z === 1) fit()
    else {
      scale(z)
      move(pos.map((n) => (n * z) / zoom))
    }
  }
  const src = url(f.id)
  useEffect(() => {
    function esc(e: KeyboardEvent) {
      if (e.key === 'Escape') expand(false)
    }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [])
  const text =
    ['json', 'yaml', 'yml', 'txt', 'md'].includes(f.format) &&
    f.bytes <= 2 * 1024 * 1024
  return (
    <div className={'viewer ' + (wide ? 'wide' : '')}>
      <div className="viewerHead">
        <strong title={f.slot}>{title(f.slot)}</strong>
        <small>
          {f.format.toUpperCase()} · {size(f.bytes)}
        </small>
        {!f.issue && (
          <a
            className="download"
            href={url(f.id, true)}
            download={f.name}
            title="下载成果"
          >
            <Download size={16} />
          </a>
        )}
        <button
          title={wide ? '关闭大图' : '全屏预览'}
          onClick={() => {
            expand(!wide)
            fit()
          }}
        >
          {wide ? <X /> : <Maximize2 />}
        </button>
      </div>
      {failed || f.issue ? (
        <div className="issue">
          {f.issue || '无法加载，请刷新并检查文件校验状态'}
        </div>
      ) : picture(f) ? (
        <>
          <div
            className="sheet"
            onDoubleClick={() => (zoom > 1 ? fit() : change(2))}
            onWheel={(e) => change(e.deltaY < 0 ? 1.2 : 1 / 1.2)}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId)
              drag.current = [e.clientX - pos[0], e.clientY - pos[1]]
            }}
            onPointerMove={(e) => {
              if (drag.current)
                move([e.clientX - drag.current[0], e.clientY - drag.current[1]])
            }}
            onLostPointerCapture={() => (drag.current = null)}
          >
            <img
              alt={title(f.slot)}
              draggable={false}
              onError={() => fail(true)}
              src={src}
              style={{
                transform:
                  'translate(' +
                  pos[0] +
                  'px,' +
                  pos[1] +
                  'px) scale(' +
                  zoom +
                  ')',
              }}
            />
          </div>
          <div className="tools">
            <button title="缩小" onClick={() => change(0.8)}>
              <Minus />
            </button>
            <span>{Math.round(zoom * 100)}%</span>
            <button title="放大" onClick={() => change(1.25)}>
              <Plus />
            </button>
            <button title="适应窗口" onClick={fit}>
              <Scan />
            </button>
          </div>
        </>
      ) : text || f.format === 'pdf' ? (
        <iframe sandbox={text ? '' : undefined} title={f.name} src={src} />
      ) : (
        <div className="nodata">
          <FileBox />
          请下载后使用本地应用打开
        </div>
      )}
      <div className="meta">
        <span>
          {f.name} {f.revision}
        </span>
        <button
          title="复制项目内路径"
          onClick={async () => {
            await navigator.clipboard.writeText(f.path)
            copy(true)
            setTimeout(() => copy(false), 1600)
          }}
        >
          {copied ? <Check /> : <Copy />}
        </button>
      </div>
      <small title={f.sha256}>
        SHA-256 · {f.sha256.slice(0, 16)}…{' '}
        {f.stage ? ' / ' + title(f.stage) : ''}
      </small>
    </div>
  )
}
