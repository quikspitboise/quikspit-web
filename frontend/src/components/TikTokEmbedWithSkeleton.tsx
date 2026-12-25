"use client";

import { SocialEmbedCard } from "./social-embed-card";
import { useProviderEmbed } from "./use-provider-embed";

/**
 * Loads the TikTok embed script only once the card is close to the
 * viewport, so the third-party JS and iframe stay off the critical path.
 */
export default function TikTokEmbedWithSkeleton() {
  const { embedRef, inView, scriptState } = useProviderEmbed('tiktok');

  return (
    <SocialEmbedCard
      platform="tiktok"
      handle="@quikspitboise"
      loading={!inView || scriptState === 'loading'}
    >
      <div ref={embedRef} className="w-full">
        {/* TikTok only processes blockquotes that already exist, so this renders before the script runs. */}
        {inView && scriptState !== 'error' && (
          <blockquote
            className="tiktok-embed"
            cite="https://www.tiktok.com/@quikspitboise"
            data-unique-id="quikspitboise"
            data-embed-type="creator"
            style={{ maxWidth: "100%", minWidth: 0, width: "100%", margin: "0 auto" }}
          >
            <section>
              <a target="_blank" rel="noopener noreferrer" href="https://www.tiktok.com/@quikspitboise?refer=creator_embed">@quikspitboise</a>
            </section>
          </blockquote>
        )}
        {inView && scriptState === 'error' && (
          <div className="flex min-h-[360px] flex-col items-center justify-center gap-3 px-6 text-center" role="status">
            <p className="text-sm text-neutral-300">TikTok is unavailable right now.</p>
            <a
              href="https://www.tiktok.com/@quikspitboise"
              target="_blank"
              rel="noopener noreferrer"
              className="text-sm text-red-400 underline underline-offset-4 hover:text-red-300"
            >
              Open TikTok
            </a>
          </div>
        )}
      </div>
    </SocialEmbedCard>
  );
}
