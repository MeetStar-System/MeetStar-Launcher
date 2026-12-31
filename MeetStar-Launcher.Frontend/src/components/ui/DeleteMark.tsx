// Lucian UX/UI Prompt #436 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#436
import { useId, type Ref } from 'react'

/** 删除确认图标。纸张滑入裁剪区域后消失。 */
export default function DeleteMark({ ref }: { ref: Ref<SVGSVGElement> }) {
  const clipId = useId()
  return (
    <svg
      ref={ref}
      viewBox="0 0 32 32"
      width="28"
      height="28"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      overflow="visible"
      aria-hidden="true"
    >
      <defs>
        <clipPath id={clipId}>
          <rect x="-10" y="-30" width="52" height="40.5" />
        </clipPath>
      </defs>
      <g clipPath={`url(#${clipId})`}>
        <g data-delete-paper opacity="0">
          <path d="M12.5 -1.5h5l3 3v8h-8z" />
          <path d="M14.5 3.5h3.5M14.5 6h3.5" strokeWidth="1.2" />
        </g>
      </g>
      <g data-delete-lid style={{ transformOrigin: '6px 9.5px' }}>
        <path d="M5.5 9.5h21M12.5 9V7a1.5 1.5 0 0 1 1.5-1.5h4A1.5 1.5 0 0 1 19.5 7v2" />
      </g>
      <g data-delete-bin style={{ transformOrigin: '16px 27px' }}>
        <path d="M8 10.5l1.3 14.6a2.4 2.4 0 0 0 2.4 2.2h8.6a2.4 2.4 0 0 0 2.4-2.2L24 10.5M13.5 15v7.5M18.5 15v7.5" />
      </g>
    </svg>
  )
}
