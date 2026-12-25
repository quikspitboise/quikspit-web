import type { Metadata } from 'next'
import { ContentPage } from '@/components/content/content-page'
import { buildPageMetadata } from '@/lib/content/metadata'
import { fetchCachedBookingSettings } from '@/lib/server/booking-settings-api'
import { getPublishedPage } from '@/lib/server/content-api'
import { fetchPublicGalleryItems } from '@/lib/server/gallery-api'

/** Route exports for a page rendered from published content. */
export function contentRoute(slug: string) {
  return {
    async generateMetadata(): Promise<Metadata> {
      // Start the page's other reads now, so an uncached render waits for the
      // slowest one instead of the sum. A failure surfaces where the page awaits it.
      fetchCachedBookingSettings().catch(() => {})
      if (slug === 'gallery') fetchPublicGalleryItems().catch(() => {})
      const { content, page } = await getPublishedPage(slug)
      return buildPageMetadata(content, slug, page)
    },
    async Page() {
      const { content, page } = await getPublishedPage(slug)
      return <ContentPage content={content} page={page} slug={slug} />
    },
  }
}
