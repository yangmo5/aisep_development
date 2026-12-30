import React from 'react'

function renderInlineEmphasis(text) {
  return String(text || '').split(/(\*\*[^*]+\*\*)/gu).map((seg, i) => {
    if (seg.startsWith('**') && seg.endsWith('**') && seg.length > 4) {
      return <strong key={i}>{seg.slice(2, -2)}</strong>
    }
    return seg
  })
}

function formatJsonDiffPayload(raw) {
  const parts = String(raw || '').split(/\s+→\s+/u)
  const formatOne = (chunk) => {
    const trimmed = chunk.trim()
    if (!/^[{\[]/.test(trimmed)) return trimmed
    try { return JSON.stringify(JSON.parse(trimmed), null, 2) } catch { return trimmed }
  }
  return parts.length > 1 ? parts.map(formatOne).join('\n→\n') : formatOne(raw)
}

function renderReplyBulletItem(rawLine, key) {
  const cleaned = rawLine.replace(/^[-•*]\s+/u, '')
  const match = /^([^:：\n]{2,80})[:：]\s*((?:(?:无|none)\s*→\s*)?[{\[][\s\S]{60,})$/iu.exec(cleaned)
  if (!match) return <li key={key}>{renderInlineEmphasis(cleaned)}</li>
  const [, head, payload] = match
  const isZh = /[\p{Script=Han}]/u.test(head)
  return <li key={key}><span>{renderInlineEmphasis(head)}</span><details className="k-reply-json">
    <summary>{isZh ? '查看变更细节' : 'View change details'}</summary>
    <pre>{formatJsonDiffPayload(payload)}</pre>
  </details></li>
}

export function ReplyProse({ text, className = 'reply' }) {
  const blocks = String(text || '').trim().split(/\r?\n\s*\r?\n/u).filter(Boolean)
  if (!blocks.length) return null
  return <div className={className}>{blocks.map((block, idx) => {
    const lines = block.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean)
    const bulletLines = lines.filter((line) => /^[-•*]\s+/u.test(line))
    if (bulletLines.length === lines.length && bulletLines.length > 0) {
      return <ul key={idx}>{lines.map((line, li) => renderReplyBulletItem(line, li))}</ul>
    }
    const firstBullet = lines.findIndex((line) => /^[-•*]\s+/u.test(line))
    if (firstBullet > 0 && lines.slice(firstBullet).every((line) => /^[-•*]\s+/u.test(line))) {
      return <React.Fragment key={idx}>
        <p>{renderInlineEmphasis(lines.slice(0, firstBullet).join(' '))}</p>
        <ul>{lines.slice(firstBullet).map((line, li) => renderReplyBulletItem(line, li))}</ul>
      </React.Fragment>
    }
    return <p key={idx}>{renderInlineEmphasis(lines.join('\n'))}</p>
  })}</div>
}
