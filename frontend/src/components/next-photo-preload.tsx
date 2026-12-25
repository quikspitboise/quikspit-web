'use client'

import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CldImage } from 'next-cloudinary'
import type { GalleryItem } from '@/lib/gallery'

type NavigatorWithConnection = Navigator & { connection?: { saveData?: boolean } }

/**
 * Fetches the next lightbox photo once the current one has arrived, so moving
 * on does not start a download. Render it next to the current photo, with a
 * key per photo. `sizes` must match how the lightbox shows each kind.
 */
export function NextPhotoPreload({ item }: { item?: GalleryItem }) {
  const ref = useRef<HTMLDivElement>(null)
  const [currentLoaded, setCurrentLoaded] = useState(false)

  useEffect(() => {
    const container = ref.current?.parentElement
    if (!container || (navigator as NavigatorWithConnection).connection?.saveData) return

    const check = () => {
      if ([...container.querySelectorAll('img')].every((image) => image.complete)) setCurrentLoaded(true)
    }
    check()
    // `load` does not bubble, but it can be captured.
    container.addEventListener('load', check, true)
    return () => container.removeEventListener('load', check, true)
  }, [])

  const comparison = item?.beforeUrl && item.afterUrl
  const sources = comparison ? [item.beforeUrl!, item.afterUrl!] : item?.imageUrl ? [item.imageUrl] : []

  return (
    <div ref={ref} hidden>
      {/* Outside the dialog, so the dialog only contains the photo it shows. */}
      {currentLoaded && createPortal(
        <div hidden data-next-photo>
          {sources.map((src) => (
            <CldImage
              key={src}
              src={src}
              alt=""
              fill
              loading="eager"
              sizes={comparison ? '(max-width: 768px) 100vw, 90vw' : '(max-width: 1920px) 100vw, 1920px'}
              format="auto"
              quality="auto"
            />
          ))}
        </div>,
        document.body,
      )}
    </div>
  )
}
