/** 活动部件独立于外框，沿用设置导航的悬停与键盘反馈。 */
export default function GameSectionIcon({
  section,
}: {
  section: 'info' | 'saves' | 'dlc' | 'mods'
}) {
  return (
    <svg
      className="settings-nav-icon"
      width="17"
      height="17"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {section === 'info' && (
        <>
          <circle cx="12" cy="12" r="9" />
          <path data-part="stem" d="M11 12h1v4h1" />
          <circle data-part="dot" cx="12" cy="8" r="1.2" fill="currentColor" stroke="none" />
        </>
      )}
      {section === 'saves' && (
        <>
          <path d="M8 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-4-4" />
          <rect data-part="disk" x="8" y="4" width="8" height="5" rx="1" />
          <circle cx="12" cy="15" r="2" />
        </>
      )}
      {section === 'dlc' && (
        <>
          <path d="M3 18V6a2 2 0 0 1 2-2h5l3 3h6a2 2 0 0 1 2 2v9" />
          <rect data-part="flap" x="3" y="10" width="18" height="10" rx="2" />
        </>
      )}
      {section === 'mods' && (
        <>
          <rect x="3" y="7" width="7" height="14" rx="1.5" />
          <path d="M3 14h12a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H9" />
          <rect data-part="block" x="14" y="3" width="7" height="7" rx="1" />
        </>
      )}
    </svg>
  )
}
