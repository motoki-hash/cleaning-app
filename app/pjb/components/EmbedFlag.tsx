'use client'

import { useEffect } from 'react'

// 全体会議の横パネルなど、別の画面の中に枠（iframe）で埋め込まれたとき（?embed=1）は、
// 左メニューや上のバーを出さず、本体の画面だけを出す
export default function EmbedFlag() {
  useEffect(() => {
    try {
      if (window.parent !== window && new URLSearchParams(window.location.search).get('embed') === '1') {
        document.documentElement.classList.add('pjb-embed')
      }
    } catch { /* 無視 */ }
  }, [])
  return (
    <style>{`
      html.pjb-embed .pjb-chrome { display: none !important; }
      html.pjb-embed .pjb-main { padding-left: 0 !important; }
    `}</style>
  )
}
